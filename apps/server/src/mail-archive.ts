import { createHash } from 'node:crypto';
import { ImapFlow } from 'imapflow';
import { createTransport } from 'nodemailer';
import { z } from 'zod';
import type { MeetingDelta, MailMeetingPage, MailMailboxState } from '@gonglun/core';
import { DomainError } from './db.js';
import { checkArchiveIndex, meetingAuthority } from './meeting-integrity.js';
import { maxPacketBytes, packetSchema, type MailPacket } from './mail-protocol.js';

export type MailAccount = { email: string; password: string };
export type ArchiveRoom = { id: string; title: string; mirrorBatches?: ReadonlySet<string> };
type Letter = { recipients: string[]; subject: string; text: string; packet?: MailPacket };
export type InboxBatch = { letters: { cursor: string; from: string; packet: MailPacket }[]; cursor: string };
export interface MailArchive {
  verify(account: MailAccount): Promise<void>;
  receive(account: MailAccount, cursor?: string): Promise<InboxBatch>;
  initialize(account: MailAccount, room: ArchiveRoom): Promise<void>;
  read(
    account: MailAccount,
    room: ArchiveRoom,
    cursor?: string,
    limit?: number,
    previous?: MailMailboxState,
  ): Promise<MailMeetingPage>;
  append(account: MailAccount, room: ArchiveRoom, delta: MeetingDelta): Promise<void>;
  mirror?(account: MailAccount, room: ArchiveRoom, delta: MeetingDelta): Promise<string>;
  quote(account: MailAccount, room: ArchiveRoom, id: string): Promise<string>;
  deliver(account: MailAccount, letter: Letter): Promise<void>;
}

// Connection destinations are selected by the server. A submitted email address
// can never turn the HTTP service into a general outbound socket proxy.
const domains = ['qq.com', '163.com', '126.com', 'gmail.com'] as const;
const customServer = z
  .object({
    imap: z.string().min(1),
    smtp: z.string().min(1),
    imapPort: z.number().int().min(1).max(65535).default(993),
    smtpPort: z.number().int().min(1).max(65535).default(465),
  })
  .strict();
function customServers(): Record<string, z.infer<typeof customServer>> {
  if (!process.env.MAIL_MEETING_SERVERS?.trim()) return {};
  try {
    return z.record(z.string(),customServer).parse(JSON.parse(process.env.MAIL_MEETING_SERVERS));
  } catch {
    throw new DomainError('站点的自定义邮箱服务器配置无效。', 503);
  }
}
export const archiveDomains = () => [...new Set([...domains, ...Object.keys(customServers())])];
function connection(account: MailAccount, protocol: 'imap' | 'smtp') {
  const domain = account.email.split('@')[1];
  const custom = customServers();
  const server = Object.hasOwn(custom, domain) ? custom[domain] : undefined;
  if (!server && !domains.some((allowed) => allowed === domain))
    throw new DomainError('本站尚未配置该归档邮箱的服务商。');
  return {
    host: server?.[protocol] ?? protocol + '.' + domain,
    port: protocol === 'imap' ? (server?.imapPort ?? 993) : (server?.smtpPort ?? 465),
    secure: true,
    auth: { user: account.email, pass: account.password },
    connectionTimeout: 12_000,
    socketTimeout: 25_000,
  };
}
const smtp = (account: MailAccount) =>
  createTransport({
    ...connection(account, 'smtp'),
    greetingTimeout: 12_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
export const mailBaseHash = (id: string) =>
  createHash('sha256')
    .update(JSON.stringify([id, []]))
    .digest('hex');
const folder = (room: ArchiveRoom) => 'Gonglun-' + room.id;
const archiveError = () =>
  new DomainError('未能读写归档邮箱，请检查邮箱服务、客户端授权码和剩余容量后重试。', 502);
const invalidRecord = () => new DomainError('邮箱中的会议记录不完整或格式有误，请核对归档文件夹。', 502);

export async function archiveLetter(email: string, room: ArchiveRoom, key: Buffer, delta?: MeetingDelta) {
  const value = delta
    ? await meetingAuthority('mail:' + email, key).seal(delta)
    : {
        format: 'gonglun-mail-start',
        version: 1,
        meetingId: room.id,
        title: room.title,
        baseHash: mailBaseHash(room.id),
      };
  const body = Buffer.from(JSON.stringify(value))
    .toString('base64')
    .match(/.{1,76}/g)!
    .join('\r\n');
  const digest = createHash('sha256').update(JSON.stringify(value)).digest('hex');
  return Buffer.from(
    [
      'From: ' + email,
      'Date: ' + new Date().toUTCString(),
      'Message-ID: <' + digest + '@archive.gonglun.invalid>',
      'Subject: Gonglun ' + (delta ? 'discussion entry' : 'meeting start'),
      'MIME-Version: 1.0',
      'Content-Type: application/json; charset=utf-8',
      'Content-Transfer-Encoding: base64',
      'X-Gonglun-Meeting: ' + room.id,
      'X-Gonglun-Record: ' + (delta ? 'delta' : 'start'),
      ...[...(delta?.entries ?? []), ...(delta?.modified ?? [])].map(
        (entry) => 'X-Gonglun-Entry: ' + entry.id,
      ),
      '',
      body,
      '',
    ].join('\r\n'),
  );
}

function archivePayload(source?: Buffer): unknown {
  if (!source || source.length > maxArchiveLetterBytes) return;
  const raw = source.toString('utf8');
  const split = /\r?\n\r?\n/.exec(raw);
  if (!split) return;
  try {
    const payload = Buffer.from(raw.slice(split.index + split[0].length), 'base64').toString('utf8');
    return JSON.parse(payload);
  } catch {
    /* Report a damaged archive without leaking message bodies. */
  }
}
const maxArchiveLetterBytes = 768 * 1024;
const archiveSource = { source: { maxLength: maxArchiveLetterBytes + 1 } };
function letterId(source?: Buffer) {
  return (
    source &&
    /^Message-ID: <([0-9a-f]{64})@archive\.gonglun\.invalid>\r?$/im.exec(
      source.toString('utf8').split(/\r?\n\r?\n/, 1)[0],
    )?.[1]
  );
}
async function checkStart(client: ImapFlow, room: ArchiveRoom) {
  const ids = await client.search(
    { header: { 'X-Gonglun-Meeting': room.id, 'X-Gonglun-Record': 'start' } },
    { uid: true },
  );
  if (ids && ids.length) {
    for (const row of await client.fetchAll(ids, archiveSource, { uid: true })) {
      const saved = archivePayload(row.source) as Record<string, unknown> | undefined;
      if (
        saved?.format === 'gonglun-mail-start' &&
        saved.version === 1 &&
        saved.meetingId === room.id &&
        saved.title === room.title &&
        saved.baseHash === mailBaseHash(room.id)
      )
        return;
    }
  }
  throw new DomainError('无法识别这场讨论，请核对归档邮箱中的讨论起始邮件。', 409);
}

export async function decodeArchiveDelta(
  source: Buffer | undefined,
  room: ArchiveRoom,
  email: string,
  key: Buffer,
) {
  const checked = await meetingAuthority('mail:' + email, key).inspect(archivePayload(source), {
    meetingId: room.id,
    baseHash: mailBaseHash(room.id),
  });
  if (!checked.entries.length) return checked;
  const headers = source!.toString('utf8').split(/\r?\n\r?\n/, 1)[0].replace(/\r?\n[ \t]+/g, ' ');
  const indexed = new Set(Array.from(headers.matchAll(/^X-Gonglun-Entry:[ \t]*([^\r\n]+)$/gim), match => match[1].trim()));
  return checkArchiveIndex(checked, indexed);
}

async function withImap<T>(account: MailAccount, work: (client: ImapFlow) => Promise<T>) {
  const client = new ImapFlow({
    ...connection(account, 'imap'),
    logger: false,
    disableAutoIdle: true,
    clientInfo: { name: 'Gonglun', version: '2' },
  });
  client.on('error', () => {
    /* Pending commands reject on disconnect. */
  });
  try {
    await client.connect();
    return await work(client);
  } catch (cause) {
    if (cause instanceof DomainError) throw cause;
    throw archiveError();
  } finally {
    await client.logout().catch(() => client.close());
  }
}

async function findEntry(client: ImapFlow, room: ArchiveRoom, id: string, email: string, key: Buffer) {
  const hits = await client.search({ header: { 'X-Gonglun-Entry': id } }, { uid: true });
  if (!hits || !hits.length) return;
  const records = await client.fetchAll(hits, archiveSource, { uid: true });
  const batches = await Promise.all(
    records.map((record) => decodeArchiveDelta(record.source, room, email, key)),
  );
  if (batches.some((batch) => batch.modified?.some((e) => e.id === id)))
    throw new DomainError('发言已被修改。', 409);
  const matches = batches.flatMap((batch) => batch.entries).filter((e) => e.id === id);
  if (matches.some((e) => JSON.stringify(e) !== JSON.stringify(matches[0]))) throw invalidRecord();
  return matches[0];
}

async function verifySmtp(account: MailAccount) {
  try {
    await smtp(account).verify();
  } catch {
    throw new DomainError('无法连接发信服务，请确认已开启 SMTP 并填写邮箱客户端授权码。', 502);
  }
}
export function createMailArchive(key?: Buffer): MailArchive {
  function archiveKey() {
    if (!key) throw new DomainError('邮箱讨论尚未启用。', 503);
    return key;
  }
  return {
    async verify(account) {
      await verifySmtp(account);
      await withImap(account, (client) => client.mailboxOpen('INBOX', { readOnly: true }));
    },
    async receive(account, cursor) {
      return withImap(account, async (client) => {
        const box = await client.mailboxOpen('INBOX', { readOnly: true });
        const epoch = String(box.uidValidity),
          end = box.uidNext - 1;
        const [savedEpoch, position] = cursor?.split(':') ?? [];
        const after = savedEpoch === epoch && Number(position) <= end ? Number(position) : 0;
        const ids =
          after < end
            ? (
                (await client.search(
                  {
                    uid: after + 1 + ':' + end,
                    header: { 'X-Gonglun-Transport': 'exchange-v1' },
                  },
                  { uid: true },
                )) || []
              ).sort((a, b) => a - b)
            : [];
        const page = ids.slice(0, 12);
        const records = page.length
          ? await client.fetchAll(page, { envelope: true, bodyStructure: true, size: true }, { uid: true })
          : [];
        const letters: InboxBatch['letters'] = [];
        for (const record of records.sort((a, b) => a.uid - b.uid)) {
          const senders = record.envelope?.from;
          const part = record.bodyStructure?.childNodes?.find(
            (node) =>
              node.type.toLowerCase() === 'application/json' &&
              node.dispositionParameters?.filename === 'gonglun-mail.json',
          );
          if (
            senders?.length !== 1 ||
            !senders[0].address ||
            !part?.part ||
            (part.size ?? 0) > maxPacketBytes * 1.5
          )
            continue;
          const { content } = await client.download(String(record.uid), part.part, {
            uid: true,
            maxBytes: maxPacketBytes + 1,
          });
          if (!content) continue;
          const chunks: Buffer[] = [];
          for await (const chunk of content) chunks.push(Buffer.from(chunk));
          const bytes = Buffer.concat(chunks);
          if (bytes.length > maxPacketBytes) continue;
          let packet: MailPacket;
          try {
            packet = packetSchema.parse(JSON.parse(bytes.toString('utf8')));
          } catch {
            continue;
          }
          letters.push({ cursor: epoch + ':' + record.uid, from: senders[0].address.toLowerCase(), packet });
        }
        return { letters, cursor: epoch + ':' + (ids.length > page.length ? page[page.length - 1] : end) };
      });
    },
    async initialize(account, room) {
      await verifySmtp(account);
      await withImap(account, async (client) => {
        const path = folder(room);
        try {
          await client.mailboxOpen(path);
        } catch {
          try {
            await client.mailboxCreate(path);
          } catch {
            /* Another device may have created the same folder. */
          }
          await client.mailboxOpen(path);
        }
        if (client.mailbox && client.mailbox.exists) {
          await checkStart(client, room);
          return;
        }
        if (!(await client.append(path, await archiveLetter(account.email, room, archiveKey()), ['\\Seen'])))
          throw archiveError();
      });
    },
    async read(account, room, cursor, limit = 24, previous) {
      return withImap(account, async (client) => {
        const box = await client.mailboxOpen(folder(room), { readOnly: true });
        const validity = String(box.uidValidity);
        const mailbox = { validity, next: box.uidNext, count: box.exists };
        // IMAP edits replace a message. A pure append advances the count and UIDNEXT
        // equally. An expunge or new UID epoch invalidates the member's prior snapshot.
        const reset =
          !!previous &&
          (previous.validity !== validity || mailbox.next - previous.next !== mailbox.count - previous.count);
        if (reset || !cursor) await checkStart(client, room);
        const [epoch, position] = cursor?.split(':') ?? [];
        const end = box.uidNext - 1;
        const after = !reset && epoch === validity && Number(position) <= end ? Number(position) : 0;
        const upper = Math.min(end, after + 256);
        const ids =
          upper > after
            ? (
                (await client.search(
                  {
                    uid: after + 1 + ':' + upper,
                    header: { 'X-Gonglun-Record': 'delta', 'X-Gonglun-Meeting': room.id },
                  },
                  { uid: true },
                )) || []
              ).sort((a, b) => a - b)
            : [];
        const page = ids.slice(0, limit);
        const records = page.length ? await client.fetchAll(page, archiveSource, { uid: true }) : [];
        const through = ids.length > page.length ? page[page.length - 1] : upper;
        const selected = records.filter(
          (row) => !room.mirrorBatches || room.mirrorBatches.has(letterId(row.source) ?? ''),
        );
        const deltas = await Promise.all(
          selected
            .sort((a, b) => a.uid - b.uid)
            .map((row) => decodeArchiveDelta(row.source, room, account.email, archiveKey())),
        );
        return {
          mailbox,
          ...(reset && { reset }),
          deltas: deltas.filter((d) => d.entries.length || d.modified?.length),
          more: through < end,
          cursor: validity + ':' + through,
        };
      });
    },
    async append(account, room, delta) {
      await withImap(account, async (client) => {
        const path = folder(room);
        await client.mailboxOpen(path);
        await checkStart(client, room);
        const entries = new Map(delta.entries.map((entry) => [entry.id, entry]));
        let existing = 0;
        const references = new Set<string>();
        for (const entry of entries.values()) {
          const prior = await findEntry(client, room, entry.id, account.email, archiveKey());
          if (prior) {
            if (JSON.stringify(prior) !== JSON.stringify(entry))
              throw new DomainError('发言编号已用于另一条记录。', 409);
            existing++;
          }
          if (entry.type === 'reply') for (const id of [entry.source, ...entry.targets]) references.add(id);
        }
        if (existing === entries.size) return;
        if (existing) throw new DomainError('本次提交与已存发言部分重叠，请先同步讨论。', 409);
        for (const id of references) {
          const target = entries.get(id) ?? (await findEntry(client, room, id, account.email, archiveKey()));
          if (target?.type !== 'text') throw new DomainError('被回复的发言尚未归档，请同步后重试。', 409);
        }
        if (
          !(await client.append(path, await archiveLetter(account.email, room, archiveKey(), delta), [
            '\\Seen',
          ]))
        )
          throw archiveError();
      });
    },
    async mirror(account, room, delta) {
      const letter = await archiveLetter(account.email, room, archiveKey(), delta);
      const id = letterId(letter)!;
      await withImap(account, async (client) => {
        const path = folder(room);
        await client.mailboxOpen(path);
        const existing = await client.search(
          { header: { 'Message-ID': '<' + id + '@archive.gonglun.invalid>' } },
          { uid: true },
        );
        if (!existing || !existing.length) {
          if (!(await client.append(path, letter, ['\\Seen']))) throw archiveError();
        }
      });
      return id;
    },
    async quote(account, room, id) {
      return withImap(account, async (client) => {
        await client.mailboxOpen(folder(room), { readOnly: true });
        await checkStart(client, room);
        const entry = await findEntry(client, room, id, account.email, archiveKey());
        if (entry?.type !== 'text') throw new DomainError('找不到要随邀请发送的发言。', 404);
        return entry.text;
      });
    },
    async deliver(account, letter) {
      try {
        const result = await smtp(account).sendMail({
          from: account.email,
          bcc: letter.recipients,
          subject: letter.subject,
          text: letter.text,
          ...(letter.packet && {
            headers: { 'X-Gonglun-Transport': 'exchange-v1' },
            attachments: [
              {
                filename: 'gonglun-mail.json',
                contentType: 'application/json',
                content: Buffer.from(JSON.stringify(letter.packet)),
              },
            ],
          }),
        });
        if (result.rejected.length) throw new DomainError('部分收件地址被拒绝，请核对后重新邀请。', 502);
      } catch (cause) {
        if (cause instanceof DomainError) throw cause;
        throw new DomainError('邮件发送未确认，请检查发信服务后重试。', 502);
      }
    },
  };
}

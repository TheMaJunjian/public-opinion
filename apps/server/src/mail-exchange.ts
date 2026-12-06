import { createHash, randomUUID } from 'node:crypto';
import type {
  MailDeliveryStatus,
  MailInboxItem,
  MailMeetingAccess,
  MailMeetingIdentity,
  MailMailboxState,
  MeetingDelta,
} from '@gonglun/core';
import { DomainError, type Store } from './db.js';
import { mailBaseHash, type MailAccount, type MailArchive } from './mail-archive.js';
import { openCredential, sealCredential, type MailConfig } from './mail-meeting-access.js';
import {
  authentic,
  makePacket,
  memberToken,
  readBody,
  type MailAddressing,
  type MailBody,
  type MailPacket,
} from './mail-protocol.js';

interface Peer {
  email: string;
  meeting_id: string;
  title: string;
  owner_email: string;
  secret: string;
  name: string | null;
  speaker_id: string | null;
  cursor: string | null;
  last_sync: number;
}
type Outgoing = Extract<MailBody, { kind: 'join' | 'pull' | 'post' }>;
const addressing = (p: Peer): MailAddressing => ({
  meetingId: p.meeting_id,
  member: p.email,
  owner: p.owner_email,
});
const active = "state IN ('queued','sent')";
const forbidden = () => new DomainError('请使用受邀邮箱加入这场讨论。', 403);
const waitForHistory = 5 * 60_000;

// The IMAP bookmark also records which locally mirrored batches belong to the latest
// complete organizer snapshot. An interrupted scan leaves the prior snapshot readable.
type MirrorCursor = {
  after: string | null;
  batches: string[];
  scanning?: string[];
  mailbox?: MailMailboxState;
};
function mirrorCursor(p: Peer): MirrorCursor {
  if (p.cursor?.startsWith('{')) return JSON.parse(p.cursor) as MirrorCursor;
  return { after: null, batches: [] };
}

export function validateMailPost(delta: MeetingDelta, author: MailMeetingIdentity) {
  if (
    delta.meetingId !== author.meetingId ||
    delta.baseHash !== author.baseHash ||
    delta.entries.some((e) => e.speakerId !== author.speakerId || e.speaker !== author.speaker)
  )
    throw new DomainError('发言身份或会议不匹配，请重新进入讨论。', 403);
  if (delta.entries.length > 100 || Buffer.byteLength(JSON.stringify(delta)) > 256 * 1024)
    throw new DomainError('单次发言过大，请分次发表。', 413);
}
export const lockMailRoom = <T>(store: Store, id: string, work: () => Promise<T>) =>
  store.sessionTransaction(async () => {
    await store.db.prepare("SELECT pg_advisory_xact_lock(hashtext('gonglun-mail'),hashtext($1))").get(id);
    return work();
  });
export async function admitMailMember(store: Store, id: string, email: string, name: string) {
  const member = await store.db
    .prepare('SELECT email,speaker_id,name FROM mail_meeting_members WHERE meeting_id=$1 AND email=$2')
    .get(id, email);
  if (!member) throw forbidden();
  if (!member.name) {
    if (
      await store.db
        .prepare('SELECT 1 FROM mail_meeting_members WHERE meeting_id=$1 AND name=$2')
        .get(id, name)
    )
      throw new DomainError('本场讨论已有这个显示名，请换一个。', 409);
    await store.db
      .prepare('UPDATE mail_meeting_members SET name=$3 WHERE meeting_id=$1 AND email=$2')
      .run(id, email, name);
    member.name = name;
  }
  return { email, name: String(member.name), speaker_id: String(member.speaker_id) };
}
function peerIdentity(p: Peer): MailMeetingIdentity {
  if (!p.name || !p.speaker_id) throw forbidden();
  return {
    meetingId: p.meeting_id,
    title: p.title,
    baseHash: mailBaseHash(p.meeting_id),
    speaker: p.name,
    speakerId: 'local:user:' + p.speaker_id,
    owner: false,
    viaEmail: true,
  };
}

export class MailExchange {
  constructor(
    private store: Store,
    private config: MailConfig,
    private archive: MailArchive,
  ) {}
  private get db() {
    return this.store.db;
  }
  async account(email: string) {
    const row = await this.db
      .prepare('SELECT credential FROM mail_archive_accounts WHERE email=$1')
      .get(email);
    if (!row) throw new DomainError('请先连接自己的邮箱。', 401);
    return openCredential(email, row.credential, this.config);
  }
  peer(email: string | undefined, room: string) {
    if (email)
      return this.db
        .prepare('SELECT * FROM mail_peer_rooms WHERE email=$1 AND meeting_id=$2')
        .get<Peer>(email, room);
  }
  private token(p: Peer) {
    return openCredential(p.email, p.secret, this.config).password;
  }
  async invite(account: MailAccount, room: { id: string; title: string }, email: string, quote: string) {
    const member = await this.db
      .prepare('SELECT speaker_id FROM mail_meeting_members WHERE meeting_id=$1 AND email=$2')
      .get(room.id, email);
    if (!member) throw forbidden();
    const address = { owner: account.email, member: email, meetingId: room.id };
    const packet = makePacket(address, {
      kind: 'invite',
      title: room.title,
      token: memberToken(this.config, address, member.speaker_id, 'invite'),
    });
    await this.archive.deliver(account, {
      recipients: [email],
      subject: '邀请加入公论讨论 · ' + room.title,
      packet,
      text: [
        room.title,
        quote,
        '在你自己的公论打开「邮箱存储 → 我的邮箱邀请」，连接收到本邮件的邮箱，选择讨论并加入。加入后可查看全部历史发言。',
      ]
        .filter(Boolean)
        .join('\n\n'),
    });
  }
  async list(email: string): Promise<MailInboxItem[]> {
    return this.db
      .prepare(
        `SELECT id,title,owner_email AS owner,'member' AS state FROM mail_meetings WHERE owner_email=$1
      UNION ALL SELECT meeting_id AS id,title,owner_email AS owner,CASE WHEN name IS NOT NULL THEN 'member'
      WHEN EXISTS(SELECT 1 FROM mail_peer_requests q WHERE q.email=p.email AND q.meeting_id=p.meeting_id AND kind='join' AND ${active})
      THEN 'waiting' ELSE 'invited' END AS state FROM mail_peer_rooms p WHERE email=$1 ORDER BY title,id`,
      )
      .all<MailInboxItem>(email);
  }
  async status(p: Peer): Promise<MailDeliveryStatus> {
    const row = await this.db
      .prepare(
        `SELECT count(*) FILTER(WHERE kind='post' AND state='queued')::int AS queued,
      count(*) FILTER(WHERE kind='post' AND state='sent')::int AS sent,
      coalesce(bool_or(kind IN ('join','pull') AND ${active}),false) AS pending,
      coalesce(bool_or(kind='join' AND state='sent'),false) AS join_sent,
      (array_agg(error ORDER BY created_at DESC) FILTER (WHERE error IS NOT NULL))[1] AS error
      FROM mail_peer_requests WHERE email=$1 AND meeting_id=$2`,
      )
      .get(p.email, p.meeting_id);
    const posts = await this.db
      .prepare(
        `SELECT id,body,state,error FROM mail_peer_requests WHERE email=$1 AND meeting_id=$2
      AND kind='post' AND state<>'confirmed' ORDER BY created_at DESC LIMIT 24`,
      )
      .all(p.email, p.meeting_id);
    return {
      queued: row!.queued,
      sent: row!.sent,
      syncPending: row!.pending,
      joinSent: row!.join_sent,
      lastSync: p.last_sync,
      ...(row!.error && { error: row!.error }),
      posts: posts.map((q) => {
        const text =
          (JSON.parse(q.body).delta as MeetingDelta).entries
            .filter((e) => e.type === 'text')
            .map((e) => e.text)
            .join('\n\n') || '回复关系';
        return {
          id: q.id,
          state: q.state,
          error: q.error ?? undefined,
          text: q.state === 'failed' ? text : text.slice(0, 1000),
        };
      }),
    };
  }
  async access(p: Peer): Promise<MailMeetingAccess> {
    if (p.name) return { state: 'member', identity: peerIdentity(p) };
    const status = await this.status(p);
    if (status.syncPending) return { state: 'waiting', title: p.title, status };
    return { state: 'invited', viaEmail: true, title: p.title, email: p.email, error: status.error };
  }
  private async enqueue(p: Peer, body: Outgoing, id: string = randomUUID()) {
    const content = JSON.stringify(body),
      digest = createHash('sha256').update(content).digest('hex');
    await this.db
      .prepare(
        `INSERT INTO mail_peer_requests(email,meeting_id,id,kind,body,digest,created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
      )
      .run(p.email, p.meeting_id, id, body.kind, content, digest, Date.now());
    if (body.kind === 'post') {
      const saved = await this.db
        .prepare(
          'SELECT digest,state,error FROM mail_peer_requests WHERE email=$1 AND meeting_id=$2 AND id=$3',
        )
        .get(p.email, p.meeting_id, id);
      if (saved?.digest !== digest) throw new DomainError('发言编号已用于另一条记录。', 409);
      if (saved.state === 'failed') throw new DomainError(saved.error, 409);
      return saved.state;
    }
  }
  async join(p: Peer, name: string) {
    if (p.name) return;
    await this.archive.initialize(await this.account(p.email), { id: p.meeting_id, title: p.title });
    await this.store.sessionTransaction(async () => {
      await this.db
        .prepare(
          "DELETE FROM mail_peer_requests WHERE email=$1 AND meeting_id=$2 AND kind='join' AND state='failed'",
        )
        .run(p.email, p.meeting_id);
      await this.enqueue(p, { kind: 'join', name });
    });
    this.wake(p.email);
  }
  async post(p: Peer, delta: MeetingDelta) {
    validateMailPost(delta, peerIdentity(p));
    const state = await this.enqueue(p, { kind: 'post', delta }, delta.entries[0].id.slice('local:'.length));
    if (state === 'queued') this.wake(p.email);
    return { delta, queued: state !== 'confirmed' };
  }
  async requestHistory(p: Peer, force = false) {
    peerIdentity(p);
    if (force || Date.now() - p.last_sync >= waitForHistory) {
      const state = mirrorCursor(p);
      await this.enqueue(p, {
        kind: 'pull',
        after: this.archive.mirror ? (force ? null : state.after) : p.cursor,
        mailbox: state.mailbox,
      });
    }
  }
  async records(p: Peer, cursor?: string) {
    peerIdentity(p);
    const page = await this.archive.read(
      await this.account(p.email),
      {
        id: p.meeting_id,
        title: p.title,
        ...(this.archive.mirror && { mirrorBatches: new Set(mirrorCursor(p).batches) }),
      },
      cursor,
    );
    return {
      ...page,
      ...(this.archive.mirror && {
        mirrorRevision: createHash('sha256')
          .update(JSON.stringify(mirrorCursor(p).batches))
          .digest('hex'),
      }),
      delivery: await this.status(p),
    };
  }

  private async handleRequest(account: MailAccount, packet: MailPacket, body: Outgoing) {
    const room = await this.db
      .prepare(
        `SELECT m.id,m.title,u.speaker_id,u.name FROM mail_meetings m JOIN mail_meeting_members u
      ON u.meeting_id=m.id WHERE m.id=$1 AND m.owner_email=$2 AND u.email=$3`,
      )
      .get(packet.meetingId, account.email, packet.member);
    if (!room) return;
    const key = memberToken(this.config, packet, room.speaker_id, body.kind === 'join' ? 'invite' : 'member');
    if (!authentic(packet, key)) return;
    const archiveRoom = { id: packet.meetingId, title: String(room.title) };
    let response: MailBody;
    try {
      if (body.kind === 'join') {
        const admitted = await lockMailRoom(this.store, room.id, () =>
          admitMailMember(this.store, room.id, packet.member, body.name),
        );
        response = {
          kind: 'joined',
          name: admitted.name,
          speakerId: admitted.speaker_id,
          token: memberToken(this.config, packet, room.speaker_id, 'member'),
        };
      } else if (!room.name) throw forbidden();
      else if (body.kind === 'post') {
        validateMailPost(body.delta, {
          meetingId: room.id,
          title: room.title,
          baseHash: mailBaseHash(room.id),
          speakerId: 'local:user:' + room.speaker_id,
          speaker: room.name,
          owner: false,
        });
        await lockMailRoom(this.store, room.id, () => this.archive.append(account, archiveRoom, body.delta));
        response = { kind: 'posted', integrity: 1 };
      } else {
        const page = await this.archive.read(account, archiveRoom, body.after ?? undefined, 4, body.mailbox);
        response = {
          kind: 'history',
          integrity: 1,
          mailbox: page.mailbox,
          ...(page.reset && { reset: true }),
          after: body.after,
          cursor: page.cursor,
          more: page.more,
          deltas: page.deltas,
        };
      }
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      response = error.status >= 500 ? { kind: 'retry' } : { kind: 'rejected', message: error.message };
    }
    try {
      await this.send(account, packet, response, key, packet.id, packet.member);
    } catch (error) {
      // The sender retains the request until a signed reply arrives. An undeliverable
      // reply for one member must not block other members' requests in this inbox.
      if (!(error instanceof DomainError) || error.status !== 502) throw error;
    }
  }
  private async handleReply(account: MailAccount, packet: MailPacket, p: Peer, body: MailBody) {
    if (!authentic(packet, this.token(p))) return;
    const q = await this.db
      .prepare(
        `SELECT kind,body FROM mail_peer_requests WHERE email=$1 AND meeting_id=$2 AND id=$3 AND ${active} FOR UPDATE`,
      )
      .get(p.email, p.meeting_id, packet.id);
    if (!q) return;
    const args = [p.email, p.meeting_id, packet.id];
    if (body.kind === 'retry') {
      await this.db
        .prepare(
          'UPDATE mail_peer_requests SET retry_at=$4,error=$5 WHERE email=$1 AND meeting_id=$2 AND id=$3',
        )
        .run(...args, Date.now() + 120_000, '归档端暂时无法读写邮件，公论会自动重试。');
      return;
    }
    if (body.kind === 'rejected') {
      await this.db
        .prepare(
          "UPDATE mail_peer_requests SET state='failed',error=$4 WHERE email=$1 AND meeting_id=$2 AND id=$3",
        )
        .run(...args, body.message);
      return;
    }
    const state = mirrorCursor(p);
    const room = { id: p.meeting_id, title: p.title };
    const bookmark = () => (this.archive.mirror ? state.after : p.cursor);
    if (body.kind === 'joined' && q.kind === 'join') {
      await this.db
        .prepare(
          'UPDATE mail_peer_rooms SET name=$3,speaker_id=$4,secret=$5 WHERE email=$1 AND meeting_id=$2',
        )
        .run(
          p.email,
          p.meeting_id,
          body.name,
          body.speakerId,
          sealCredential({ email: p.email, password: body.token }, this.config),
        );
    } else if (body.kind === 'history' && q.kind === 'pull') {
      if (JSON.parse(q.body).after !== body.after) return;
      if (body.after !== bookmark() && !(this.archive.mirror && body.after === null)) {
        // An HTTP reader may have requested a page just as another reply advanced the cursor.
        await this.db
          .prepare('DELETE FROM mail_peer_requests WHERE email=$1 AND meeting_id=$2 AND id=$3')
          .run(...args);
        await this.enqueue(p, { kind: 'pull', after: bookmark(), mailbox: state.mailbox });
        return;
      }
      if (body.deltas.some((d) => d.meetingId !== p.meeting_id || d.baseHash !== mailBaseHash(p.meeting_id)))
        return;
      if (
        this.archive.mirror &&
        (body.reset || !body.after || body.after.split(':')[0] !== body.cursor.split(':')[0])
      )
        state.scanning = [];
      for (const delta of body.deltas) {
        if (!this.archive.mirror) {
          await this.archive.append(account, room, delta);
          continue;
        }
        const id = await this.archive.mirror(account, room, delta);
        const batches = state.scanning ?? state.batches;
        if (!batches.includes(id)) batches.push(id);
      }
      if (state.scanning && !body.more) {
        state.batches = [...new Set(state.scanning)];
        delete state.scanning;
      }
      state.after = body.cursor;
      state.mailbox = body.mailbox;
      p.cursor = this.archive.mirror ? JSON.stringify(state) : body.cursor;
      await this.db
        .prepare('UPDATE mail_peer_rooms SET cursor=$3,last_sync=$4 WHERE email=$1 AND meeting_id=$2')
        .run(p.email, p.meeting_id, p.cursor, Date.now());
    } else if (body.kind === 'posted' && q.kind === 'post') {
      const submission = JSON.parse(q.body) as Extract<Outgoing, { kind: 'post' }>;
      if (this.archive.mirror) {
        const id = await this.archive.mirror(account, room, submission.delta);
        if (!state.batches.includes(id)) state.batches.push(id);
        await this.db
          .prepare('UPDATE mail_peer_rooms SET cursor=$3 WHERE email=$1 AND meeting_id=$2')
          .run(p.email, p.meeting_id, JSON.stringify(state));
      } else await this.archive.append(account, room, submission.delta);
    } else return;
    if (q.kind === 'post') {
      await this.db
        .prepare(
          "UPDATE mail_peer_requests SET state='confirmed',body=NULL,error=NULL WHERE email=$1 AND meeting_id=$2 AND id=$3",
        )
        .run(...args);
    } else
      await this.db
        .prepare('DELETE FROM mail_peer_requests WHERE email=$1 AND meeting_id=$2 AND id=$3')
        .run(...args);
    if (body.kind !== 'history' || body.more)
      await this.enqueue(p, { kind: 'pull', after: bookmark(), mailbox: state.mailbox });
  }
  private async accept(account: MailAccount, from: string, packet: MailPacket) {
    const body = readBody(packet.content);
    if (!body || packet.owner === packet.member) return;
    if (body.kind === 'join' || body.kind === 'post' || body.kind === 'pull') {
      if (account.email === packet.owner && from === packet.member)
        await this.handleRequest(account, packet, body);
      return;
    }
    if (account.email !== packet.member || from !== packet.owner) return;
    if (body.kind === 'invite') {
      await this.db
        .prepare(
          `INSERT INTO mail_peer_rooms(email,meeting_id,owner_email,title,secret)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        )
        .run(
          account.email,
          packet.meetingId,
          packet.owner,
          body.title,
          sealCredential({ email: account.email, password: body.token }, this.config),
        );
      return;
    }
    const p = await this.peer(account.email, packet.meetingId);
    if (p && p.owner_email === packet.owner) {
      try {
        await this.store.sessionTransaction(() => this.handleReply(account, packet, p, body));
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        await this.db
          .prepare(
            `UPDATE mail_peer_requests SET retry_at=$4,error=$5 WHERE email=$1 AND meeting_id=$2 AND id=$3 AND ${active}`,
          )
          .run(
            p.email,
            p.meeting_id,
            packet.id,
            Date.now() + 120_000,
            '暂时无法保存归档回信，公论会自动重试。',
          );
      }
    }
  }
  private send(
    account: MailAccount,
    address: MailAddressing,
    body: MailBody,
    token: string,
    id: string,
    to: string,
  ) {
    const packet = makePacket(
      { meetingId: address.meetingId, owner: address.owner, member: address.member },
      body,
      token,
      id,
    );
    return this.archive.deliver(account, {
      recipients: [to],
      subject: '公论讨论 · 邮箱同步',
      text: '请在公论中查看本场讨论的更新。',
      packet,
    });
  }
  private async flush(account: MailAccount) {
    const jobs = await this.db
      .prepare(
        `SELECT meeting_id,id,body FROM mail_peer_requests WHERE email=$1 AND ${active}
      AND retry_at<=$2 ORDER BY created_at,id LIMIT 16`,
      )
      .all(account.email, Date.now());
    for (const job of jobs) {
      const p = await this.peer(account.email, job.meeting_id);
      if (!p) continue;
      try {
        await this.send(account, addressing(p), JSON.parse(job.body), this.token(p), job.id, p.owner_email);
        await this.db
          .prepare(
            `UPDATE mail_peer_requests SET state='sent',retry_at=$4,error=NULL WHERE email=$1 AND meeting_id=$2 AND id=$3 AND ${active}`,
          )
          .run(p.email, p.meeting_id, job.id, Date.now() + 6 * 60 * 60_000);
      } catch {
        await this.db
          .prepare(
            `UPDATE mail_peer_requests SET retry_at=$4,error=$5 WHERE email=$1 AND meeting_id=$2 AND id=$3 AND ${active}`,
          )
          .run(p.email, p.meeting_id, job.id, Date.now() + 60_000, '连接发信服务失败，公论会自动重试。');
      }
    }
  }
  private running = new Map<string, Promise<void>>();
  // Each poll also checks out a connection for its advisory lock. Leave pool capacity for HTTP and transactions.
  private workers: Promise<void>[] = [Promise.resolve(), Promise.resolve()];
  private nextWorker = 0;
  private enabled = false;
  private wake(email: string) {
    if (this.enabled && !this.stopped) void this.sync(email).catch(() => {});
  }
  sync(email: string) {
    const prior = this.running.get(email);
    if (prior) return prior;
    const worker = this.nextWorker++ % this.workers.length;
    const operation = this.workers[worker]
      .then(() =>
        this.db.withSessionLock('gonglun-mail-inbox:' + this.db.schema, email, async () => {
          const account = await this.account(email);
          await this.flush(account);
          const saved = await this.db
            .prepare('SELECT inbox_cursor FROM mail_archive_accounts WHERE email=$1')
            .get(email);
          const batch = await this.archive.receive(account, saved?.inbox_cursor ?? undefined);
          for (const letter of batch.letters) {
            await this.store.sessionTransaction(async () => {
              await this.accept(account, letter.from, letter.packet);
              await this.db
                .prepare('UPDATE mail_archive_accounts SET inbox_cursor=$2 WHERE email=$1')
                .run(email, letter.cursor);
            });
          }
          if (saved?.inbox_cursor !== batch.cursor)
            await this.db
              .prepare('UPDATE mail_archive_accounts SET inbox_cursor=$2 WHERE email=$1')
              .run(email, batch.cursor);
          await this.flush(account);
        }),
      )
      .finally(() => this.running.delete(email));
    this.workers[worker] = operation.catch(() => {});
    this.running.set(email, operation);
    return operation;
  }
  private stopped = false;
  private sweep?: Promise<void>;
  start() {
    this.enabled = true;
    const poll = () => {
      if (this.stopped || this.sweep) return;
      this.sweep = (async () => {
        const rows = await this.db.prepare('SELECT email FROM mail_archive_accounts ORDER BY email').all();
        for (const row of rows) {
          if (this.stopped) break;
          await this.sync(row.email).catch(() => {}); // Leave the IMAP checkpoint for the next poll.
        }
      })()
        .catch(() => {})
        .finally(() => {
          this.sweep = undefined;
        });
    };
    const timer = setInterval(poll, 30_000);
    poll();
    timer.unref();
    return async () => {
      this.stopped = true;
      clearInterval(timer);
      await Promise.allSettled([this.sweep, ...this.running.values()]);
    };
  }
}

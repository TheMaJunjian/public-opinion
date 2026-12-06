import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { MailMeetingAccess, MailMeetingIdentity } from '@gonglun/core';
import { DomainError, type Store } from './db.js';
import {
  archiveDomains,
  createMailArchive,
  mailBaseHash,
  type MailAccount,
  type MailArchive,
} from './mail-archive.js';
import { meetingDeltaSchema, meetingEntryId, meetingUuid } from './meeting-delta.js';
import { MailExchange, admitMailMember, lockMailRoom, validateMailPost } from './mail-exchange.js';
import { mailCursor, mailTitle } from './mail-protocol.js';
import {
  codeHash,
  displayName,
  emailAddress,
  endMailSession,
  establishMailSession,
  mailMeetingConfig,
  openCredential,
  sealCredential,
  verifiedEmail,
  type MailConfig,
} from './mail-meeting-access.js';

type Room = { id: string; title: string; owner_email: string; credential: string };
type Member = { email: string; name: string | null; speaker_id: string };
const accountInput = z.object({ email: emailAddress, password: z.string().min(1).max(512) }).strict();
const forbidden = () =>
  new DomainError('请使用受邀邮箱验证身份并加入讨论。', 403, 'MAIL_MEMBERSHIP_REQUIRED');
const create = z
  .object({
    id: meetingUuid,
    title: mailTitle,
    name: displayName,
    account: accountInput.optional(),
  })
  .strict();
const recipients = z.array(emailAddress).min(1).max(50);

export function createMailMeetingRouter(
  store: Store,
  config = mailMeetingConfig(process.env),
  archive: MailArchive = createMailArchive(config?.key),
  exchange = config && new MailExchange(store, config, archive),
) {
  const router = Router();
  const route =
    (run: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response, next: (error?: unknown) => void) => {
      void run(req, res)
        .then((value) => res.json(value))
        .catch(next);
    };
  router.use((req, _res, next) => {
    if (req.method !== 'GET' && req.get('x-gonglun-mail') !== '1')
      return next(new DomainError('会议请求无效。', 403));
    next();
  });
  router.post(
    '/logout',
    route(async (req, res) => {
      await endMailSession(store, req, res);
      return {};
    }),
  );
  router.get(
    '/account',
    route(async (req) => {
      const email = config && (await verifiedEmail(store, req));
      const connected =
        !!email &&
        !!(await store.db.prepare('SELECT 1 FROM mail_archive_accounts WHERE email=$1').get(email));
      return { enabled: !!config, email, connected, domains: archiveDomains() };
    }),
  );
  if (!config || !exchange) {
    router.use((_req, _res, next) =>
      next(new DomainError('本站尚未启用邮箱存储，请配置邮箱存储密钥。', 503)),
    );
    return router;
  }
  const settings: MailConfig = config;
  async function connected(req: Request) {
    const email = await verifiedEmail(store, req);
    if (!email) throw new DomainError('请先连接自己的邮箱。', 401);
    await exchange!.account(email);
    return email;
  }
  router.post(
    '/account/connect',
    route(async (req, res) => {
      const account = accountInput.parse(req.body);
      await archive.verify(account);
      await store.db
        .prepare(
          'INSERT INTO mail_archive_accounts(email,credential) VALUES($1,$2) ON CONFLICT(email) DO UPDATE SET credential=excluded.credential',
        )
        .run(account.email, sealCredential(account, settings));
      await establishMailSession(store, req, res, account.email, 'account');
      return { email: account.email };
    }),
  );
  router.get(
    '/inbox',
    route(async (req) => exchange.list(await connected(req))),
  );
  router.post(
    '/inbox/refresh',
    route(async (req) => {
      const email = await connected(req);
      await exchange.sync(email);
      return exchange.list(email);
    }),
  );
  async function roomFor(req: Request): Promise<Room> {
    const id = meetingUuid.parse(req.params.id);
    const row = await store.db
      .prepare(
        `SELECT m.*,a.credential FROM mail_meetings m
      JOIN mail_archive_accounts a ON a.email=m.owner_email WHERE m.id=$1`,
      )
      .get<Room>(id);
    if (!row) throw new DomainError('找不到这场邮箱讨论，请核对邀请链接。', 404);
    return row;
  }
  const accountFor = (room: Room) => openCredential(room.owner_email, room.credential, settings);
  const memberFor = (room: Room, email: string) =>
    store.db
      .prepare('SELECT email,name,speaker_id FROM mail_meeting_members WHERE meeting_id=$1 AND email=$2')
      .get<Member>(room.id, email);
  function identity(room: Room, member: Member): MailMeetingIdentity {
    if (!member.name) throw forbidden();
    return {
      meetingId: room.id,
      baseHash: mailBaseHash(room.id),
      title: room.title,
      owner: member.email === room.owner_email,
      speaker: member.name,
      speakerId: 'local:user:' + member.speaker_id,
    };
  }
  async function authorized(req: Request, owner = false) {
    const email = await verifiedEmail(store, req, req.params.id);
    if (!email) throw forbidden();
    const room = await roomFor(req),
      member = await memberFor(room, email);
    if (!member?.name || (owner && email !== room.owner_email)) throw forbidden();
    return { room, member, account: accountFor(room) };
  }
  const locked = <T>(id: string, work: () => Promise<T>) => lockMailRoom(store, id, work);
  router.post(
    '/meetings',
    route(async (req, res) => {
      const input = create.parse(req.body);
      const current = await verifiedEmail(store, req);
      let account: MailAccount;
      if (input.account) account = input.account;
      else {
        const saved =
          current &&
          (await store.db
            .prepare('SELECT credential FROM mail_archive_accounts WHERE email=$1')
            .get(current));
        if (!current || !saved) throw new DomainError('请先连接归档邮箱。', 401);
        account = openCredential(current, saved.credential, settings);
      }
      await locked(input.id, async () => {
        const existing = await store.db
          .prepare('SELECT owner_email,title FROM mail_meetings WHERE id=$1')
          .get(input.id);
        if (existing && (existing.owner_email !== account.email || existing.title !== input.title))
          throw new DomainError('会议编号已被使用。', 409);
        await archive.initialize(account, input);
        await store.db
          .prepare(
            'INSERT INTO mail_archive_accounts(email,credential) VALUES ($1,$2) ON CONFLICT(email) DO UPDATE SET credential=excluded.credential',
          )
          .run(account.email, sealCredential(account, settings));
        await store.db
          .prepare('INSERT INTO mail_meetings VALUES ($1,$2,$3) ON CONFLICT DO NOTHING')
          .run(input.id, input.title, account.email);
        await store.db
          .prepare(
            'INSERT INTO mail_meeting_members(meeting_id,email,speaker_id,name) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          )
          .run(input.id, account.email, randomUUID(), input.name);
      });
      await establishMailSession(store, req, res, account.email, 'account');
      return { id: input.id };
    }),
  );
  router.get(
    '/:id/access',
    route(async (req): Promise<MailMeetingAccess> => {
      const account = await verifiedEmail(store, req);
      const peer = await exchange.peer(account, meetingUuid.parse(req.params.id));
      if (peer) return exchange.access(peer);
      const room = await roomFor(req);
      const email = account ?? await verifiedEmail(store, req, room.id);
      const member = email && (await memberFor(room, email));
      if (!email || !member) return { state: 'verify' };
      if (member.name) return { state: 'member', identity: identity(room, member) };
      const previous = await store.db
        .prepare(
          `SELECT name FROM mail_meeting_members u JOIN mail_meetings m ON m.id=u.meeting_id
           WHERE u.email=$1 AND m.owner_email=$2 AND name IS NOT NULL ORDER BY meeting_id LIMIT 1`,
        )
        .get(email, room.owner_email);
      return { state: 'invited', email, title: room.title, suggestedName: previous?.name };
    }),
  );
  router.post(
    '/:id/code',
    route(async (req) => {
      const { email } = z.object({ email: emailAddress }).strict().parse(req.body);
      const room = await roomFor(req),
        now = Date.now(),
        code = String(randomInt(1_000_000)).padStart(6, '0');
      const digest = codeHash(settings, room.id, email, code);
      const saved = await store.db
        .prepare(
          `UPDATE mail_meeting_members SET code_hash=$3,code_until=$4,code_sent=$5,attempts=0
      WHERE meeting_id=$1 AND email=$2 AND (code_sent IS NULL OR code_sent<=$6)`,
        )
        .run(room.id, email, digest, now + 600_000, now, now - 60_000);
      if (saved.rowCount) {
        try {
          await archive.deliver(accountFor(room), {
            recipients: [email],
            subject: '公论入会验证码',
            text: '验证码为 ' + code + '，10 分钟内有效。',
          });
        } catch (error) {
          await store.db
            .prepare(
              'UPDATE mail_meeting_members SET code_hash=NULL,code_sent=NULL WHERE meeting_id=$1 AND email=$2 AND code_hash=$3',
            )
            .run(room.id, email, digest);
          throw error;
        }
      }
      return {};
    }),
  );
  router.post(
    '/:id/verify',
    route(async (req, res) => {
      const { email, code } = z
        .object({ email: emailAddress, code: z.string().regex(/^\d{6}$/) })
        .strict()
        .parse(req.body);
      const room = await roomFor(req),
        digest = codeHash(settings, room.id, email, code);
      const verified = await store.sessionTransaction(async () => {
        const row = await store.db
          .prepare(
            `UPDATE mail_meeting_members SET attempts=attempts+1
        WHERE meeting_id=$1 AND email=$2 AND code_hash IS NOT NULL AND code_until>$3 AND attempts<5 RETURNING code_hash`,
          )
          .get(room.id, email, Date.now());
        if (!row || !timingSafeEqual(Buffer.from(row.code_hash), Buffer.from(digest))) return false;
        await store.db
          .prepare('UPDATE mail_meeting_members SET code_hash=NULL WHERE meeting_id=$1 AND email=$2')
          .run(room.id, email);
        return true;
      });
      if (!verified) throw new DomainError('验证码无效或已过期，请重新获取。', 403);
      await establishMailSession(store, req, res, email, room.id);
      return {};
    }),
  );
  router.post(
    '/:id/join',
    route(async (req) => {
      const { name } = z.object({ name: displayName }).strict().parse(req.body);
      const account = await verifiedEmail(store, req);
      const id = meetingUuid.parse(req.params.id);
      const peer = await exchange.peer(account, id);
      if (peer) {
        await exchange.join(peer, name);
        return exchange.access(peer);
      }
      const email = account ?? await verifiedEmail(store, req, id);
      if (!email) throw forbidden();
      const room = await roomFor(req);
      return locked(room.id, async () => identity(room, await admitMailMember(store, room.id, email, name)));
    }),
  );
  router.get(
    '/:id/records',
    route(async (req) => {
      const cursor = mailCursor.optional().parse(req.query.cursor);
      const peer = await exchange.peer(await verifiedEmail(store, req), meetingUuid.parse(req.params.id));
      if (peer) return { ...await exchange.records(peer, cursor), integrity: 1 };
      const { room, account } = await authorized(req);
      return { ...await archive.read(account, room, cursor), integrity: 1 };
    }),
  );
  router.post(
    '/:id/records',
    route(async (req, res) => {
      const delta = meetingDeltaSchema.parse(req.body);
      const peer = await exchange.peer(await verifiedEmail(store, req), meetingUuid.parse(req.params.id));
      if (peer) {
        const result = await exchange.post(peer, delta);
        if (result.queued) res.status(202);
        return { ...result, integrity: 1 };
      }
      const { room, member, account } = await authorized(req);
      validateMailPost(delta, identity(room, member));
      await locked(room.id, () => archive.append(account, room, delta));
      return { delta, integrity: 1 };
    }),
  );
  router.post(
    '/:id/sync',
    route(async (req) => {
      const { automatic } = z.object({ automatic: z.boolean().optional() }).strict().parse(req.body);
      const email = await verifiedEmail(store, req);
      if (!email) {
        await authorized(req, true);
        return {};
      }
      const peer = await exchange.peer(email, meetingUuid.parse(req.params.id));
      if (peer) await exchange.requestHistory(peer, !automatic);
      else await authorized(req, true);
      if (!automatic) await exchange.sync(email);
      return {};
    }),
  );
  router.post(
    '/:id/invite',
    route(async (req) => {
      const { room, account } = await authorized(req, true);
      const input = z.object({ recipients, entryId: meetingEntryId.optional() }).strict().parse(req.body);
      const emails = [...new Set(input.recipients)];
      if (emails.includes(account.email))
        throw new DomainError('请填写其他成员的邮箱，也可以用自己的另一个邮箱测试入会。');
      const quote = input.entryId ? await archive.quote(account, room, input.entryId) : '';
      await store.sessionTransaction(async () => {
        for (const email of emails)
          await store.db
            .prepare(
              'INSERT INTO mail_meeting_members(meeting_id,email,speaker_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
            )
            .run(room.id, email, randomUUID());
      });
      const remaining: string[] = [];
      let failure: unknown;
      for (const email of emails) {
        try {
          await exchange.invite(account, room, email, quote);
        } catch (error) {
          failure = error;
          remaining.push(email);
        }
      }
      if (remaining.length === emails.length) throw failure;
      return { count: emails.length - remaining.length, ...(remaining.length && { remaining }) };
    }),
  );
  return router;
}

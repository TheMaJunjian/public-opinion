import { randomBytes, randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { afterEach, expect, it } from 'vitest';
import type { MeetingDelta } from '@gonglun/core';
import { DomainError } from './db.js';
import { type InboxBatch, type MailArchive } from './mail-archive.js';
import { mailMeetingConfig } from './mail-meeting-access.js';
import { createMailMeetingRouter } from './mail-meeting-routes.js';
import { cleanupTestDatabases, createTestStore } from './test-database.js';

afterEach(cleanupTestDatabases);

it('exchanges invitations, history and replies between independent installations across archive downtime and restart', async () => {
  const inboxes = new Map<string, InboxBatch['letters']>(),
    folders = new Map<string, MeetingDelta[]>();
  const archives: MailArchive = {
    verify: async () => {},
    initialize: async (a, r) => {
      const key = a.email + r.id;
      if (!folders.has(key)) folders.set(key, []);
    },
    append: async (a, r, d) => {
      const folder = folders.get(a.email + r.id)!;
      if (!folder.some((saved) => saved.entries[0].id === d.entries[0].id)) folder.push(d);
    },
    read: async (a, r, c, limit = 24) => {
      const folder = folders.get(a.email + r.id)!;
      const off = c ? Number(c.split(':')[1]) : 0,
        records = folder.slice(off, off + limit);
      return {
        cursor: '1:' + (off + records.length),
        more: off + records.length < folder.length,
        deltas: records,
      };
    },
    quote: async () => '',
    deliver: async (a, m) => {
      expect(m.recipients).toHaveLength(1);
      const to = m.recipients[0],
        box = inboxes.get(to) ?? [];
      box.push({ cursor: '1:' + (box.length + 1), from: a.email, packet: m.packet! });
      inboxes.set(to, box);
    },
    receive: async (a, c) => {
      const box = inboxes.get(a.email) ?? [];
      return { letters: box.slice(c ? Number(c.split(':')[1]) : 0), cursor: '1:' + box.length };
    },
  };
  async function installation() {
    const store = await createTestStore();
    const config = mailMeetingConfig({ MAIL_MEETING_KEY: randomBytes(32).toString('hex') })!;
    function start() {
      const app = express();
      app.use(express.json());
      app.use('/api/mail', createMailMeetingRouter(store, config, archives));
      app.use((e: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) =>
        res.status(e instanceof DomainError ? e.status : 400).json({ error: e.message }),
      );
      return request.agent(app);
    }
    return { store, start, agent: start() };
  }
  const host = await installation(),
    guest = await installation();
  const owner = 'owner@qq.com',
    member = 'guest@163.com',
    third = 'third@126.com',
    id = randomUUID(),
    base = '/api/mail/' + id;
  const post = (agent: typeof host.agent, path: string, body: object = {}) =>
    agent.post(path).set('X-Gonglun-Mail', '1').send(body);
  const refresh = (agent: typeof host.agent) => post(agent, '/api/mail/inbox/refresh').expect(200);
  const connect = (agent: typeof host.agent, email: string) =>
    post(agent, '/api/mail/account/connect', { email, password: 'fixture' }).expect(200);
  await post(host.agent, '/api/mail/meetings', {
    id,
    title: '收件箱讨论',
    name: '发起人',
    account: { email: owner, password: 'fixture' },
  }).expect(200);
  const origin = (await host.agent.get(base + '/access')).body.identity;
  const speech = (who: typeof origin, text: string) => ({
    id: 'local:' + randomUUID(),
    type: 'text' as const,
    text,
    speakerId: who.speakerId,
    speaker: who.speaker,
    at: new Date().toISOString(),
  });
  const delta = (entries: MeetingDelta['entries']): MeetingDelta => ({
    format: 'gonglun-meeting-delta',
    version: 1,
    meetingId: id,
    baseHash: origin.baseHash,
    entries,
  });
  for (let i = 0; i < 6; i++)
    await post(host.agent, base + '/records', delta([speech(origin, '旧发言 ' + i)])).expect(200);
  await post(host.agent, base + '/invite', { recipients: [member, third] }).expect(200);
  // A forwarded invitation in a different personal inbox is not offered for admission.
  inboxes.set('forward@qq.com', [inboxes.get(member)![0]]);
  const outsider = guest.start();
  await connect(outsider, 'forward@qq.com');
  expect((await refresh(outsider)).body).toEqual([]);
  await connect(guest.agent, member);
  expect((await refresh(guest.agent)).body).toEqual([{ id, title: '收件箱讨论', owner, state: 'invited' }]);
  await guest.agent.get(base + '/records').expect(403);
  await post(guest.agent, base + '/join', { name: '发起人' }).expect(200);
  await refresh(guest.agent); await refresh(host.agent); await refresh(guest.agent);
  expect((await guest.agent.get(base + '/access')).body).toMatchObject({state:'invited',error:expect.stringContaining('显示名')});
  await post(guest.agent, base + '/join', { name: '新成员' }).expect(200);
  await refresh(guest.agent);
  expect((await guest.agent.get(base + '/access')).body.state).toBe('waiting');
  expect(inboxes.get(owner)).toHaveLength(2);
  // The local process can restart while there is no response from the host.
  guest.agent = guest.start();
  await connect(guest.agent, member);
  expect((await refresh(guest.agent)).body[0].state).toBe('waiting');
  await refresh(host.agent);
  await refresh(guest.agent);
  const who = (await guest.agent.get(base + '/access')).body.identity;
  expect(who).toMatchObject({ speaker: '新成员', viaEmail: true, owner: false });
  await refresh(host.agent);
  await refresh(guest.agent);
  await refresh(host.agent);
  await refresh(guest.agent);
  const history = (await guest.agent.get(base + '/records').expect(200)).body;
  expect(history.deltas).toHaveLength(6);
  expect(history.delivery.syncPending).toBe(false);
  const reply = { ...speech(who, '跨设备回复'), speakerTitle: '观星人' },
    relation = {
      id: 'local:' + randomUUID(),
      type: 'reply' as const,
      source: reply.id,
      targets: [history.deltas[0].entries[0].id],
      speaker: who.speaker,
      speakerId: who.speakerId,
      speakerTitle: reply.speakerTitle,
      at: reply.at,
    };
  const message = delta([reply, relation]);
  await post(guest.agent, base + '/records', message).expect(202);
  await post(guest.agent, base + '/records', message).expect(202);
  expect((await guest.agent.get(base + '/records')).body.delivery.queued).toBe(1);
  await refresh(guest.agent);
  expect((await guest.agent.get(base + '/records')).body.delivery.sent).toBe(1);
  expect((await host.agent.get(base + '/records')).body.deltas).toHaveLength(6);
  // Missing/changed signatures and duplicate SMTP deliveries cannot create additional archive records.
  const box = inboxes.get(owner)!,
    last = box.at(-1)!;
  box.push({
    ...last,
    cursor: '1:' + (box.length + 1),
    packet: { ...last.packet, content: last.packet.content.replaceAll(reply.id,'local:'+randomUUID()).replace('跨设备回复', '改过的内容') },
  });
  box.push({ ...last, cursor: '1:' + (box.length + 1) });
  await refresh(host.agent);
  await refresh(guest.agent);
  await refresh(host.agent);
  await refresh(guest.agent);
  await post(guest.agent, base + '/records', message).expect(200);
  const updates = (await guest.agent.get(base + '/records?cursor=' + history.cursor)).body;
  expect(updates.deltas).toEqual([message]);
  expect(updates.delivery).toMatchObject({ queued: 0, sent: 0, syncPending: false });
  expect(inboxes.get(third)).toHaveLength(1);
  expect((await host.agent.get(base + '/records')).body.deltas).toHaveLength(7);
  const latest=delta([speech(origin,'成员稍后打开时看到的更新')]);
  await post(host.agent,base+'/records',latest).expect(200);
  const beforePull=inboxes.get(owner)!.length;
  await post(guest.agent,base+'/sync').expect(200);
  await post(guest.agent,base+'/sync').expect(200);
  expect(inboxes.get(owner)).toHaveLength(beforePull+1);
  expect((await guest.agent.get(base+'/records')).body.delivery.syncPending).toBe(true);
  await refresh(host.agent); await refresh(guest.agent);
  expect((await guest.agent.get(base+'/records?cursor='+updates.cursor)).body.deltas).toEqual([latest]);
  expect(inboxes.get(third)).toHaveLength(1);
  expect(await guest.store.db.prepare('SELECT 1 FROM mail_meetings WHERE id=$1').get(id)).toBeUndefined();
  expect(await guest.store.db.prepare("SELECT body FROM mail_peer_requests WHERE kind='post'").get()).toEqual(
    { body: null },
  );
});

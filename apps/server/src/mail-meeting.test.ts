import { randomBytes, randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import type { MeetingDelta, MailMeetingIdentity } from '@gonglun/core';
import { DomainError } from './db.js';
import { archiveLetter, decodeArchiveDelta, mailBaseHash, type MailArchive } from './mail-archive.js';
import { createMailMeetingRouter } from './mail-meeting-routes.js';
import { cleanupTestDatabases, createTestStore } from './test-database.js';

afterEach(cleanupTestDatabases);

it('archives before invitation, grants full history only to verified members, and sends ordinary replies only to the archive', async () => {
  const store = await createTestStore();
  const rooms = new Map<string, MeetingDelta[]>(),
    deliver = vi.fn<MailArchive['deliver']>(async () => {});
  const archive: MailArchive = {
    verify: async () => {},
    receive: async () => ({ letters: [], cursor: '1:0' }),
    initialize: async (_account, room) => {
      if (!rooms.has(room.id)) rooms.set(room.id, []);
    },
    append: async (_account, room, delta) => {
      const records = rooms.get(room.id)!;
      if (!records.some((record) => record.entries[0].id === delta.entries[0].id)) records.push(delta);
    },
    read: async (_account, room, cursor) => {
      const records = rooms.get(room.id)!;
      return {
        deltas: records.slice(cursor ? Number(cursor.split(':')[1]) : 0),
        cursor: '1:' + records.length,
        more: false,
      };
    },
    quote: async (_account, room, id) => {
      const entry = rooms
        .get(room.id)
        ?.flatMap((delta) => delta.entries)
        .find((e) => e.id === id);
      if (entry?.type !== 'text') throw new DomainError('没有选定发言', 404);
      return entry.text;
    },
    deliver,
  };
  const app = express();
  app.use(express.json());
  app.use('/api/mail', createMailMeetingRouter(store, { key: randomBytes(32) }, archive));
  app.use((error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error instanceof DomainError ? error.status : 400).json({ error: error.message });
  });
  const owner = request.agent(app),
    guest = request.agent(app),
    stranger = request.agent(app);
  const id = randomUUID(),
    path = '/api/mail/' + id;
  const post = (agent: typeof owner, url: string, data: unknown) =>
    agent
      .post(url)
      .set('X-Gonglun-Mail', '1')
      .send(data as object);
  const account = { email: 'owner@qq.com', password: 'test-client-secret' };
  await post(owner, '/api/mail/meetings', { id, title: '评审会', name: '主持人', account }).expect(200);
  expect(
    (await store.db.prepare('SELECT credential FROM mail_archive_accounts').get())?.credential,
  ).not.toContain(account.password);
  const organizer: MailMeetingIdentity = (await owner.get(path + '/access').expect(200)).body.identity;
  const speech = (who: MailMeetingIdentity, text: string) => ({
    type: 'text' as const,
    text,
    id: 'local:' + randomUUID(),
    speaker: who.speaker,
    speakerId: who.speakerId,
    at: new Date().toISOString(),
  });
  const delta = (entries: MeetingDelta['entries']) => ({
    format: 'gonglun-meeting-delta',
    version: 1,
    meetingId: id,
    baseHash: mailBaseHash(id),
    entries,
  });
  const first = speech(organizer, '第一天的发言\n包括引号「」和 🙂');
  await post(owner, path + '/records', delta([first])).expect(200);
  await post(owner, path + '/records', delta([first])).expect(200);
  expect(deliver).not.toHaveBeenCalled();
  const invite = { recipients: ['member@163.com', 'other@126.com'], entryId: first.id };
  deliver.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new DomainError('发送失败', 502));
  expect((await post(owner, path + '/invite', invite).expect(200)).body).toEqual({
    count: 1,
    remaining: [invite.recipients[1]],
  });
  await post(owner, path + '/invite', { ...invite, recipients: [invite.recipients[1]] }).expect(200);
  expect(rooms.get(id)).toHaveLength(1);
  const invitations = [deliver.mock.calls[0], deliver.mock.calls[2]].map(([, letter]) => letter);
  expect(invitations.map((letter) => letter.recipients)).toEqual(invite.recipients.map((email) => [email]));
  for (const letter of invitations) {
    expect(letter.text).toContain(first.text);
    expect(letter.text).not.toMatch(/https?:\/\//);
    expect(letter.packet).toMatchObject({ meetingId: id, member: letter.recipients[0] });
  }
  await stranger.get(path + '/records').expect(403);
  const sent = deliver.mock.calls.length;
  await post(stranger, path + '/code', { email: 'forwarded@example.com' }).expect(200);
  expect(deliver).toHaveBeenCalledTimes(sent);
  await post(guest, path + '/code', { email: invite.recipients[0] }).expect(200);
  const code = deliver.mock.lastCall![1].text.match(/\d{6}/)![0];
  await post(guest, path + '/code', { email: invite.recipients[0] }).expect(200);
  expect(deliver).toHaveBeenCalledTimes(sent + 1);
  await post(guest, path + '/verify', { email: invite.recipients[0], code }).expect(200);
  await post(stranger, path + '/verify', { email: invite.recipients[0], code }).expect(403);
  const mailbox = request.agent(app);
  await post(mailbox, '/api/mail/account/connect', { email: invite.recipients[0], password: 'fixture' }).expect(200);
  expect((await mailbox.get('/api/mail/account')).body.connected).toBe(true);
  expect((await guest.get('/api/mail/account')).body.connected).toBe(false);
  await guest.get('/api/mail/inbox').expect(401);
  await post(guest, '/api/mail/meetings', { id: randomUUID(), title: '新讨论', name: '新成员' }).expect(401);
  expect((await guest.get(path + '/access')).body.state).toBe('invited');
  await guest.get(path + '/records').expect(403);
  const who: MailMeetingIdentity = (await post(guest, path + '/join', { name: '新成员' }).expect(200)).body;
  const history = (await guest.get(path + '/records').expect(200)).body;
  expect(history.deltas[0].entries).toEqual([first]);
  await post(guest, path + '/invite', invite).expect(403);
  await post(guest, path + '/records', delta([first])).expect(403);
  const reply = speech(who, '同意'),
    edge = {
      id: 'local:' + randomUUID(),
      type: 'reply' as const,
      source: reply.id,
      targets: [first.id],
      at: reply.at,
      speaker: who.speaker,
      speakerId: who.speakerId,
    };
  await post(guest, path + '/records', delta([reply, edge])).expect(200);
  const updates = (await owner.get(path + '/records?cursor=' + history.cursor).expect(200)).body;
  expect(updates.deltas).toEqual([delta([reply, edge])]);
  expect(deliver).toHaveBeenCalledTimes(sent + 1);
  const another = randomUUID();
  await post(owner, '/api/mail/meetings', { id: another, title: '另一场会议', name: '主持人' }).expect(200);
  await guest.get('/api/mail/' + another + '/records').expect(403);
  await post(owner, '/api/mail/' + another + '/invite', { recipients: [invite.recipients[0]] }).expect(200);
  expect((await guest.get('/api/mail/' + another + '/access')).body.state).toBe('verify');
  await post(guest, '/api/mail/' + another + '/join', { name: '新成员' }).expect(403);
  await post(guest, '/api/mail/' + another + '/code', { email: invite.recipients[0] }).expect(200);
  const nextCode = deliver.mock.lastCall![1].text.match(/\d{6}/)![0];
  await post(guest, '/api/mail/' + another + '/verify', { email: invite.recipients[0], code: nextCode }).expect(200);
  expect((await guest.get('/api/mail/' + another + '/access')).body).toMatchObject({
    state: 'invited',
    suggestedName: '新成员',
  });
  await post(guest, '/api/mail/logout', {}).expect(200);
  await guest.get(path + '/records').expect(403);
});

it('round-trips signed MIME with Unicode and rejects signatures for a different room or authority', async () => {
  const id = randomUUID(),
    room = { id, title: '归档' },
    ref = () => 'local:' + randomUUID();
  const common = { speakerId: 'local:user:' + randomUUID(), speaker: '发言人', at: new Date().toISOString() };
  const delta: MeetingDelta = {
    format: 'gonglun-meeting-delta',
    version: 1,
    meetingId: id,
    baseHash: mailBaseHash(id),
    entries: [
      { ...common, type: 'text', id: ref(), text: '第一行\n"第二行"🙂' },
      { ...common, type: 'reply', id: ref(), source: ref(), targets: [ref(), ref()] },
    ],
  };
  const email = 'owner@example.com', key = randomBytes(32);
  const raw = await archiveLetter(email, room, key, delta);
  expect(await decodeArchiveDelta(raw, room, email, key)).toEqual(delta);
  expect((await decodeArchiveDelta(raw, { ...room, id: randomUUID() }, email, key)).entries).toEqual([]);
  expect((await decodeArchiveDelta(raw, room, email, randomBytes(32))).entries).toEqual([]);
  expect(raw.toString()).not.toMatch(/^(To|Cc|Bcc):/m);
});

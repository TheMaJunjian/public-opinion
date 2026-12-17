import { afterEach, expect, it } from 'vitest';
import request from 'supertest';
import { invitationTask, type InvitationTasksPage } from '@gonglun/core';
import { cleanupTestDatabases, createTestApp } from './test-database.js';
import { register } from './test-discussion-user.js';

afterEach(cleanupTestDatabases);

const tasks = '/invitation-tasks';
const page = async (member: Awaited<ReturnType<typeof register>>, cursor?: string) =>
  (await member.get(tasks + (cursor ? '?cursor=' + cursor : '')).expect('Cache-Control', /private, no-store/).expect(200))
    .body as InvitationTasksPage;

it('orders only my available decisions by their real deadlines, including personal shares and supplements', async () => {
  const app = await createTestApp({ moderation: true });
  const a = await register(app, 'reader'), b = await register(app, 'writer'), c = await register(app, 'other');
  await request(app).get('/api/ui' + tasks).expect(401);
  await a.get(tasks + '?viewer=' + b.id).expect(400);
  const invite = async (recipient: string, text: string, amount = 0) =>
    (await b.invite(await b.write(text), recipient, amount).expect(201)).body.id as string;
  const open = await invite(a.id, '还没决定要不要回应。');
  const promised = await invite(a.id, '已经许诺回答。');
  await a.act('INVITE_ACCEPT', promised).expect(201);
  const check = await invite(c.id, '有多个出资人。', 8);
  await a.act('INVITE_SUPPORT', check, { amount: 5 }).expect(201);
  await c.act('INVITE_ANSWER', check, {}, await c.write('按约提供意见。')).expect(201);
  const dispute = await invite(a.id, '提出异议后可以补答。', 3);
  await a.act('INVITE_ANSWER', dispute, {}, await a.write('等方案确定后再回复。')).expect(201);
  await b.act('INVITE_DISPUTE', dispute, { content: '没有说明实际情况。' }).expect(201);
  const free = (await a.invite(await a.write('我没有实际出资。'), c.id).expect(201)).body.id;
  await b.act('INVITE_SUPPORT', free, { amount: 2 }).expect(201);
  await c.act('INVITE_ANSWER', free, {}, await c.write('已说明。')).expect(201);

  const sequence = await app.store.latestSequence(), account = await a.account();
  const list = await page(a);
  expect(list.items.map(row => [row.id, invitationTask(row, a.id)?.action])).toEqual([
    [dispute, 'supplement'], [check, 'check'], [promised, 'respond'], [open, 'decide'],
  ]);
  expect(invitationTask(list.items[0]!, a.id)?.deadline).toBe(list.items[0]!.reviewStartsAt);
  expect(list.items[1]?.myContribution).toBe(5);
  expect((await page(c)).items).toEqual([]);
  expect(await a.account()).toEqual(account);
  expect(await app.store.latestSequence()).toBe(sequence);
  await a.act('INVITE_CONFIRM', check).expect(201);
  expect((await page(b)).items.map(row => row.id)).toEqual([check, free]);
  await a.act('INVITE_ANSWER', dispute, {}, await a.write('补充了具体情况。')).expect(201);
  await a.act('INVITE_DECLINE', open).expect(201);
  expect((await page(a)).items.map(row => row.id)).toEqual([promised]);
  // A delayed settlement worker does not make an expired action available.
  await app.store.db.prepare('UPDATE response_invitations SET "dueAt"=$1 WHERE id=$2').run(new Date(0).toISOString(), promised);
  expect((await page(a)).items).toEqual([]);
  await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run((await b.detail(free)).question.reference.messageId);
  expect((await page(b)).items.map(row => row.id)).toEqual([check]);
}, 30000);

it('retains equal deadlines across pagination even when the boundary has since been settled', async () => {
  const app = await createTestApp();
  const reader = await register(app, 'reader');
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) {
    const asker = await register(app, 'asker' + i);
    for (let j = 0; j < 3; j++) ids.push((await asker.invite(await asker.write('邀请 ' + j), reader.id).expect(201)).body.id);
  }
  await app.store.db.prepare('UPDATE response_invitations SET "dueAt"=$1').run(new Date(Date.now() + 3600000).toISOString());
  const first = await page(reader);
  expect(first.items).toHaveLength(10);
  expect(first.nextCursor).toBeTypeOf('string');
  const boundary = first.items.at(-1)!.id;
  await reader.act('INVITE_DECLINE', boundary).expect(201);
  const other = await register(app, 'stranger');
  await other.get(tasks + '?cursor=' + first.nextCursor).expect(409);
  await reader.get(tasks + '?cursor=1').expect(400);
  const last = await page(reader, first.nextCursor);
  expect(last.nextCursor).toBeUndefined();
  expect([...first.items, ...last.items].map(row => row.id).sort()).toEqual(ids.sort());
}, 30000);

import { randomUUID } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import {
  defaultContactPolicy, invitationLimits, invitationTask, replayArchive, rewardShares, rewardTotals, type InvitationTasksPage,
} from '@gonglun/core';
import { register } from './test-discussion-user.js';
import { cleanupTestDatabases, createTestApp } from './test-database.js';
import { processDue } from './messages.js';
import { invitationById } from './invitation-model.js';
import { loadRewards } from './invitation-rewards.js';

afterEach(cleanupTestDatabases);
type Member = Awaited<ReturnType<typeof register>>;
type App = Awaited<ReturnType<typeof createTestApp>>;
const whole = (messageId: string) => ({ messageId, revision: 1 });
const fragment = (messageId: string, index: number) => ({
  ...whole(messageId), partId: 'body', range: { start: index * 3, end: index * 3 + 3 },
});
function request(a: Member, b: Member, id: string, amount: number, count = 3, termsVersion: number = invitationLimits.itemVersion) {
  return a.post('/relations', { relationType: 'INVITE_RESPONSE', targetRefs: [{ reference: whole(id) }],
    questionRefs: Array.from({ length: count }, (_, index) => fragment(id, index)), recommendation: 1,
    payload: { inviteeId: b.id, amount, policy: defaultContactPolicy, requirement: 'answer', termsVersion } });
}
const ask = async (a: Member, b: Member, amount = 30) =>
  (await request(a, b, await a.write('几号？几点？哪里？'), amount).expect(201)).body.id as string;
function reply(b: Member, id: string, sourceMessageId: string, itemNumbers: number[]) {
  return b.post('/relations', { relationType: 'INVITE_ANSWER', targetRefs: [{ reference: whole(id) }], sourceMessageId,
    payload: { itemNumbers }, answerRefs: itemNumbers.map((_, index) => fragment(sourceMessageId, index)), recommendation: 1 });
}
const tasks = async (member: Member) => ((await member.get('/invitation-tasks').expect(200)).body as InvitationTasksPage).items;
const past = new Date(0).toISOString();
async function expire(app: App, id: string, numbers?: number[]) {
  await app.store.transaction(async () => {
    if (numbers) await app.store.db.prepare(`UPDATE invitation_reward_items SET "dueAt"=$1
      WHERE "invitationId"=$2 AND number=ANY($3::smallint[])`).run(past, id, numbers);
    await app.store.db.prepare('UPDATE response_invitations SET "dueAt"=$1 WHERE id=$2').run(past, id);
  });
  await Promise.all([processDue(app.store), processDue(app.store)]);
}

it('pays two confirmed questions now, keeps the third locked until its original deadline and never releases twice', async () => {
  const app = await createTestApp();
  const a = await register(app, '出资人'), b = await register(app, '受邀人');
  const id = await ask(a, b);
  const initial = (await invitationById(app.store, id)).dueAt;
  const first = await b.write('周五。九点。');
  await reply(b, id, first, [1, 2]).expect(201);
  const balance = await b.account();
  await a.act('INVITE_CONFIRM', id).expect(400);
  await a.act('INVITE_CONFIRM', id, { itemNumbers: [1, 3] }).expect(409);
  await a.act('INVITE_CONFIRM', id, { itemNumbers: [2, 2] }).expect(400);
  const requestId = randomUUID();
  const confirm = () => a.act('INVITE_CONFIRM', id, { itemNumbers: [2, 1] }, undefined, requestId).expect(201);
  const receipt = await confirm();
  expect((await confirm()).body.id).toBe(receipt.body.id);
  const locked = () => app.store.db.prepare(`SELECT sum(l."lockedDelta")::bigint AS amount FROM ledger l
    JOIN invitation_events e ON e.id=l."messageId" WHERE e."invitationId"=$1 AND l."userId"=$2
    AND l.reason LIKE '邀答报酬%'`).get(id, a.id);
  expect(await locked()).toEqual({ amount: 10 });
  expect((await b.account()).available).toBe(balance.available + 20);
  const row = await invitationById(app.store, id);
  expect(row).toMatchObject({ dueAt: initial, amount: 30, state: 'answered', settlement: 'locked', outcome: null });
  const rewards = await loadRewards(app.store, row);
  expect(rewards.map(i => i.settlement)).toEqual(['paid','paid','locked']);
  expect(rewards[0]!.closeId).toBe(rewards[1]!.closeId);
  expect((await app.store.message(rewards[0]!.closeId!)).parts[1]).toMatchObject({
    value: { itemNumbers: [1, 2], amount: 20, outcome: 'confirmed', recipient: b.id },
  });
  await a.act('INVITE_CONFIRM', id, { itemNumbers: [1] }).expect(409);
  await b.act('INVITE_RETURN', id, { itemNumbers: [1, 3] }).expect(409);
  await a.act('INVITE_DISPUTE', id, { itemNumbers: [2], content: '不得重新锁定。' }).expect(409);
  const before = await a.account();
  await expire(app, id, [3]);
  expect(await a.account()).toMatchObject({ locked: before.locked - 10, available: before.available + 10 });
  expect(await locked()).toEqual({ amount: 0 });
  expect((await b.account()).available).toBe(balance.available + 20);
  expect(await invitationById(app.store, id)).toMatchObject({ settlement: 'mixed', dueAt: null, outcome: 'itemized' });
  expect(await processDue(app.store)).toBeNull();
  const labels = await app.store.db.prepare(`SELECT body->>'action' AS action,(body->>'invitationItemNumber')::int AS number
    FROM notifications WHERE "userId"=$1
    AND category='financial' AND body->>'invitationId'=$2 ORDER BY "changeSequence"`).all(b.id, id);
  expect(labels).toEqual([{ action: '第 1、2 问报酬已支付 20 点', number: null },
    { action: '第 3 问报酬已退回 10 点', number: 3 }]);
});

it('keeps contributor shares stable and requires consensus only from that question’s funders', async () => {
  const app = await createTestApp();
  const a = await register(app, '发起人'), b = await register(app, '接收人'), c = await register(app, '出资人');
  const d = await register(app, '不出资支持者');
  const id = await ask(a, b, 5);
  await c.act('INVITE_SUPPORT', id, { amount: 1 }).expect(409);
  await c.act('INVITE_SUPPORT', id, { amount: 1, expectedAmount: 6 }).expect(409);
  await c.act('INVITE_SUPPORT', id, { amount: 1, expectedAmount: 5 }).expect(201);
  await d.act('INVITE_SUPPORT', id, { amount: 0 }).expect(201);
  expect((await a.detail(id)).rewards!.map(r => r.myShare)).toEqual([2, 2, 1]);
  expect((await c.detail(id)).rewards!.map(r => r.myShare)).toEqual([undefined, undefined, 1]);
  expect((await c.detail(id)).rewards!.map(r => r.amount)).toEqual([2, 2, 2]);
  const answer = await b.write('周日。九点。大厅。');
  await reply(b, id, answer, [1, 2, 3]).expect(201);
  await c.act('INVITE_CONFIRM', id, { itemNumbers: [1, 3] }).expect(403);
  await d.act('INVITE_DISPUTE', id, { itemNumbers: [1], content: '没有出资。' }).expect(403);
  await a.act('INVITE_CONFIRM', id, { itemNumbers: [1, 3] }).expect(201);
  const view = await a.detail(id);
  expect(view.rewards).toMatchObject([
    { number: 1, settlement: 'paid', myShare: 2, confirmed: true, contributors: 1, confirmations: 1 },
    { number: 2, settlement: 'pending', myShare: 2, confirmed: false },
    { number: 3, settlement: 'pending', myShare: 1, confirmed: true, contributors: 2, confirmations: 1 },
  ]);
  expect(rewardTotals(view.rewards!)).toEqual({ paid: 2, locked: 4, refunded: 0 });
  expect(rewardTotals(view.rewards!, true)).toEqual({ paid: 2, locked: 3, refunded: 0 });
  expect(view.events!.slice(-2)).toMatchObject([
    { action: 'invite-confirm', itemNumbers: [1, 3] },
    { action: 'invite-close', itemNumbers: [1], amount: 2, outcome: 'confirmed' },
  ]);
  await a.act('INVITE_DISPUTE', id, { itemNumbers: [3], content: '已确认。' }).expect(409);
  await a.act('INVITE_CONFIRM', id, { itemNumbers: [2] }).expect(201);
  expect(await tasks(a)).toHaveLength(0);
  expect(await tasks(c)).toHaveLength(1);
  const before = await a.account(), other = await c.account();
  await b.act('INVITE_RETURN', id, { itemNumbers: [3] }).expect(201);
  expect(await a.account()).toMatchObject({ available: before.available + 1, locked: before.locked - 1 });
  expect(await c.account()).toMatchObject({ available: other.available + 1, locked: other.locked - 1 });
  expect(await tasks(c)).toHaveLength(0);
  expect((await a.detail(id)).settlement).toBe('mixed');
});

it('supports separate follow-up publications and tasks while another answer is disputed', async () => {
  const app = await createTestApp();
  const a = await register(app, '提问人'), b = await register(app, '答复人');
  const id = await ask(a, b, 10);
  await b.act('INVITE_ACCEPT', id).expect(201);
  const promised = (await b.detail(id)).dueAt;
  const first = await b.write('周五。大厅。');
  await b.act('INVITE_ANSWER', id, {}, first).expect(400);
  await reply(b, id, first, [1, 3]).expect(201);
  const early = await a.detail(id);
  expect(early.rewards!.map(i => i.amount)).toEqual([4, 3, 3]);
  expect(early.rewards![1]).toMatchObject({ settlement: 'locked', dueAt: promised });
  expect(invitationTask((await tasks(b))[0]!, b.id)).toEqual({ action: 'complete', deadline: promised });
  await a.act('INVITE_DISPUTE', id, { content: '大厅在哪里？', itemNumbers: [3] }).expect(201);
  const dispute = await a.detail(id);
  expect(dispute).toMatchObject({ settlement: 'disputed', itemProgress: { total: 3, matched: 2 } });
  expect(dispute.rewards![2]).toMatchObject({ settlement: 'disputed', objection: { reason: '大厅在哪里？', itemNumbers: [3] } });
  expect(invitationTask((await tasks(a))[0]!, a.id)).toEqual({ action: 'check', deadline: early.rewards![0]!.dueAt });
  expect(invitationTask((await tasks(b))[0]!, b.id)).toEqual({ action: 'supplement', deadline: dispute.rewards![2]!.reviewStartsAt });
  const extra = await b.write('一楼。');
  await reply(b, id, extra, [3]).expect(201);
  await reply(b, id, extra, [3]).expect(409);
  expect(invitationTask((await tasks(b))[0]!, b.id)?.action).toBe('complete');
  await a.act('INVITE_CONFIRM', id, { itemNumbers: [1] }).expect(201);
  expect(await tasks(a)).toHaveLength(0);
  const last = await b.write('七点。');
  await reply(b, id, last, [2]).expect(201);
  expect(await tasks(b)).toHaveLength(0);
  const result = await a.detail(id);
  expect(result).toMatchObject({ answer: { text: '周五。大厅。' }, itemProgress: { matched: 3, total: 3 } });
  expect(result.items).toMatchObject([{ answer: { messageId: first } }, { answer: { messageId: last } },
    { answer: { messageId: first }, supplement: { messageId: extra } }]);
  expect(result.deliveries!.map(d => d.text).sort()).toEqual(['七点。','一楼。'].sort());
  expect(invitationTask((await tasks(a))[0]!, a.id)).toEqual({ action: 'check', deadline: result.rewards![1]!.dueAt });
  await expire(app, id, [2]);
  expect(rewardTotals((await a.detail(id)).rewards!)).toEqual({ paid: 7, locked: 3, refunded: 0 });
  await expire(app, id, [3]);
  expect((await b.detail(id)).rewards!.map(i => i.outcome)).toEqual(['confirmed', 'unopposed', 'no-majority']);
});

it('counts independent majorities per question, preserving results when a shared vote is later hidden', async () => {
  const app = await createTestApp({ moderation: true });
  const a = await register(app, '发问人'), b = await register(app, '作答人'), c = await register(app, '支持者');
  const x = await register(app, '裁决甲'), y = await register(app, '裁决乙'), z = await register(app, '裁决丙');
  const id = await ask(a, b), late = await register(app, '新注册');
  await c.act('INVITE_SUPPORT', id, { amount: 0 }).expect(201);
  await reply(b, id, await b.write('月末。中午。小区。'), [1, 2, 3]).expect(201);
  const dispute = (itemNumbers: number[], content: string) => a.act('INVITE_DISPUTE', id, { itemNumbers, content });
  await dispute([1, 2], '需要具体日期和时间。').expect(201);
  await dispute([2, 3], '第 2 问已在异议中。').expect(409);
  await dispute([3], '请说明地点。').expect(201);
  const vote = (member: Member, itemNumbers: number[], choice: 'pay' | 'refund') =>
    member.act('INVITE_REVIEW', id, { itemNumbers, vote: choice, content: '对照提问与回答作出判断。' });
  await vote(x, [1], 'refund').expect(403);
  const start = (numbers: number[]) => app.store.db.prepare(`UPDATE invitation_reward_items SET "reviewStartsAt"=$1
    WHERE "invitationId"=$2 AND number=ANY($3::smallint[])`).run(past, id, numbers);
  await start([1, 2]);
  await vote(x, [1, 3], 'refund').expect(403);
  await reply(b, id, await b.write('周日。'), [1]).expect(409);
  expect((await x.detail(id)).rewards!.map(r => r.canReview)).toEqual([true, true, false]);
  await start([3]);
  for (const member of [a, b, c, late]) await vote(member, [2], 'pay').expect(403);
  const shared = (await vote(x, [1, 2, 3], 'pay').expect(201)).body.id;
  await vote(x, [2], 'refund').expect(403);
  await vote(y, [2, 3], 'refund').expect(201);
  await vote(y, [1], 'pay').expect(201);
  await vote(z, [1, 2], 'refund').expect(201);
  await vote(z, [3], 'pay').expect(201);
  const page = (await y.get('/invitations/' + id + '?before=1').expect(200)).body.invitations[0];
  expect(page.events).toEqual([]);
  expect(page.rewards).toMatchObject([
    { myVote: 'pay', canReview: false, votes: { pay: 2, refund: 1 }, objection: { reason: '需要具体日期和时间。' } },
    { myVote: 'refund', votes: { pay: 1, refund: 2 }, objection: { reason: '需要具体日期和时间。' } },
    { myVote: 'refund', votes: { pay: 2, refund: 1 }, objection: { reason: '请说明地点。' } },
  ]);
  const income = (await b.account()).available, before = await a.account();
  await expire(app, id, [1, 2]);
  expect((await a.detail(id)).rewards!.map(r => r.outcome)).toEqual(['review-pay', 'review-refund', undefined]);
  expect((await b.account()).available).toBe(income + 10);
  expect(await a.account()).toMatchObject({ available: before.available + 10, locked: before.locked - 20 });
  await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(shared);
  expect((await x.detail(id)).rewards!.map(r => r.myVoteCounted)).toEqual([true, true, false]);
  await expire(app, id, [3]);
  expect((await x.detail(id)).rewards!.map(r => r.myVoteCounted)).toEqual([true, true, false]);
  const final = await a.detail(id);
  expect(final).toMatchObject({ settlement: 'mixed', outcome: 'itemized', dueAt: null });
  expect(final.rewards).toMatchObject([
    { outcome: 'review-pay', votes: { pay: 2, refund: 1 } },
    { outcome: 'review-refund', votes: { pay: 1, refund: 2 } },
    { outcome: 'no-majority', votes: { pay: 1, refund: 1 } },
  ]);
  expect((await b.account()).available).toBe(income + 10);
  expect(await a.account()).toMatchObject({ available: before.available + 20, locked: before.locked - 30 });
  expect((await a.list('disputes')).invitations).toHaveLength(0);
  const changes = (await app.store.db.prepare('SELECT body FROM changes ORDER BY sequence').all()).map(r => JSON.parse(r.body));
  const replay = replayArchive({ format: 'gonglun-2', changes });
  for (const member of [a, b, x, y, z]) expect(replay.accounts.get(member.id)).toEqual(await member.account());
});

it('refunds only the unavailable answer and protects the other public passages and deadlines', async () => {
  const app = await createTestApp({ moderation: true });
  const a = await register(app, '问者'), b = await register(app, '答者');
  const id = await ask(a, b);
  const first = await b.write('周一。'), second = await b.write('九点。三楼。');
  await reply(b, id, first, [1]).expect(201);
  await reply(b, id, second, [2, 3]).expect(201);
  await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(first);
  const view = await a.detail(id);
  expect(view.rewards![0]!.unavailable).toBe(true);
  expect(view.items![0]!.answer).toBeUndefined();
  expect(view.items![1]!.answer?.messageId).toBe(second);
  expect(JSON.stringify(view)).not.toContain('周一');
  await a.act('INVITE_CONFIRM', id, { itemNumbers: [1, 2] }).expect(409);
  await a.act('INVITE_CONFIRM', id, { itemNumbers: [3] }).expect(201);
  await expire(app, id, [1, 2]);
  expect((await b.detail(id)).rewards!.map(i => i.outcome)).toEqual(['restricted', 'unopposed', 'confirmed']);
});

it('pins the new terms, funds each item before delivery, and handles pre-answer endings without a partial debit', async () => {
  const app = await createTestApp();
  const a = await register(app, '邀请人'), b = await register(app, '被邀请人'), c = await register(app, '共筹者');
  const q = await a.write('几号？几点？哪里？');
  await request(a, b, q, 1, 1).expect(400);
  await request(a, b, q, 1, 3, 99).expect(400);
  const id = (await request(a, b, q, 1).expect(201)).body.id;
  expect((await b.list('received')).invitations).toHaveLength(0);
  await c.act('INVITE_SUPPORT', id, { expectedAmount: 1, amount: 2 }).expect(201);
  expect((await b.list('received')).invitations[0]).toMatchObject({ state: 'open', amount: 3 });
  const first = await a.account(), second = await c.account();
  await b.act('INVITE_DECLINE', id).expect(201);
  expect(await a.account()).toMatchObject({ available: first.available + 1, locked: first.locked - 1 });
  expect(await c.account()).toMatchObject({ available: second.available + 2, locked: second.locked - 2 });
  expect((await a.detail(id)).rewards!.map(i => i.outcome)).toEqual(['declined', 'declined', 'declined']);
  const unfilled = await ask(a, b, 2);
  await expire(app, unfilled);
  expect(await b.detail(unfilled)).toMatchObject({ settlement: 'refunded', outcome: 'unfunded' });
  const late = await ask(a, b, 10);
  await b.act('INVITE_ACCEPT', late).expect(201);
  await expire(app, late);
  expect(await b.detail(late)).toMatchObject({ settlement: 'refunded', outcome: 'overdue' });
});

it('conserves integer shares across all groupings and pool offsets', () => {
  for (let count = 2; count <= invitationLimits.items; count++) {
    for (const a of [0, 1, 7, 19, 54, 999999]) for (const b of [0, 1, 3, 11, 101]) {
      const first = rewardShares(a, count), second = rewardShares(b, count, a);
      expect(first.map((n, i) => n + second[i]!)).toEqual(rewardShares(a + b, count));
      expect(second.reduce((sum, n) => sum + n, 0)).toBe(b);
      expect(Math.max(...second) - Math.min(...second)).toBeLessThanOrEqual(1);
    }
  }
});

it('makes concurrent confirmations and a refund atomic with a signed financial receipt per released portion', async () => {
  const app = await createTestApp();
  const a = await register(app, '甲方'), b = await register(app, '乙方'), c = await register(app, '第二出资人');
  const id = await ask(a, b, 12);
  await c.act('INVITE_SUPPORT', id, { amount: 3, expectedAmount: 12 }).expect(201);
  const source = await b.write('周日。上午。三楼。');
  await reply(b, id, source, [1, 2, 3]).expect(201);
  const confirmations = await Promise.all([
    a.act('INVITE_CONFIRM', id, { itemNumbers: [1, 2] }),
    c.act('INVITE_CONFIRM', id, { itemNumbers: [1, 2] }),
    a.act('INVITE_CONFIRM', id, { itemNumbers: [1, 2] }),
  ]);
  expect(confirmations.map(r => r.status).sort()).toEqual([201, 201, 409]);
  await a.act('INVITE_CONFIRM', id, { itemNumbers: [3] }).expect(201);
  const raced = await Promise.all([
    b.act('INVITE_RETURN', id, { itemNumbers: [3] }),
    c.act('INVITE_CONFIRM', id, { itemNumbers: [3] }),
  ]);
  expect(raced.map(r => r.status).sort()).toEqual([201, 409]);
  const end = await a.detail(id);
  expect(end.dueAt).toBeNull();
  expect(end.rewards!.slice(0, 2).map(i => i.settlement)).toEqual(['paid', 'paid']);
  expect(end.rewards![2]!.settlement).toBe(raced[0]!.status === 201 ? 'refunded' : 'paid');
  expect(end.events!.filter(e => e.action === 'invite-close').map(e => e.amount)).toEqual([10, 5]);
  const totals = await app.store.db.prepare(`SELECT SUM(l."lockedDelta")::bigint AS locked,
      SUM(l.amount+l."lockedDelta")::bigint AS net FROM ledger l JOIN invitation_events e ON e.id=l."messageId"
      WHERE e."invitationId"=$1 AND l.reason LIKE '邀答报酬%'`).get(id);
  expect(totals).toEqual({ locked: 0, net: 0 });
});

it('enforces each deadline even if the scheduler has not yet processed an overdue sibling', async () => {
  const app = await createTestApp();
  const a = await register(app, '邀请方'), b = await register(app, '回答方');
  const id = await ask(a, b);
  await reply(b, id, await b.write('周日。'), [1]).expect(201);
  await app.store.transaction(async () => {
    await app.store.db.prepare(`UPDATE invitation_reward_items SET "dueAt"=$1
      WHERE "invitationId"=$2 AND number=1`).run(past, id);
    await app.store.db.prepare('UPDATE response_invitations SET "dueAt"=$1 WHERE id=$2').run(past, id);
  });
  await a.act('INVITE_DISPUTE', id, { content: '第一问已过期。', itemNumbers: [1] }).expect(409);
  expect(invitationTask((await tasks(b))[0]!, b.id)?.action).toBe('complete');
  await reply(b, id, await b.write('七点。'), [2]).expect(201);
  await processDue(app.store);
  const view = await a.detail(id);
  expect(view.rewards!.map(i => i.settlement)).toEqual(['paid','pending','locked']);
  expect((await tasks(a)).map(i => i.id)).toEqual([id]);
  expect((await a.get('/contacts/' + b.id + '/activity?section=pending').expect(200)).body.items).toHaveLength(1);
  await b.act('INVITE_RETURN', id, { itemNumbers: [2, 3] }).expect(201);
  expect((await a.get('/contacts/' + b.id + '/activity?section=pending').expect(200)).body.items).toHaveLength(0);
});

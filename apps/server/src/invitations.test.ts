import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  bindRoles, defaultContactPolicy, depositRetentionLabel, invitationLimits, PARTICIPATION_AGREEMENT_VERSION, replayArchive,
} from '@gonglun/core';
import { register } from './test-discussion-user.js';
import { createTestApp, cleanupTestDatabases } from './test-database.js';
import { processDue, send } from './messages.js';
import { createAccount } from './auth.js';
import { invitationById } from './invitation-model.js';

type App = Awaited<ReturnType<typeof createTestApp>>;
async function expire(app: App, id: string) {
  await app.store.db.prepare('UPDATE response_invitations SET "dueAt"=$1 WHERE id=$2').run(new Date(0).toISOString(), id);
  await Promise.all([processDue(app.store), processDue(app.store)]);
}

afterEach(cleanupTestDatabases);

describe('public contact activity', () => {
  it('compares only the latest explicit statements on the same visible whole version, scoped to the session', async () => {
    const app = await createTestApp({ moderation: true });
    const a = await register(app, 'reader'), b = await register(app, 'writer'), c = await register(app, 'third');
    const vote = async (who: typeof a, target: string, agree: boolean, quote?: string) =>
      (await who.post('/relations', { relationType: agree ? 'AGREE' : 'DISAGREE', wager: 2,
        targetRefs: [quote ? { kind: 'text-fragment', messageId: target, text: quote } :
          { kind: 'message', messageId: target }] }).expect(201)).body.id as string;
    const x = await c.write('大家对这件事有什么看法？'), y = await c.write('另一条发言。'), z = await c.write('只引用片段。');
    const myX = await vote(a, x, true);
    await vote(b, x, true);
    const reason = await b.write('改变意见的依据。');
    const theirX = (await b.post('/relations', { relationType: 'DISAGREE', wager: 2, sourceMessageId: reason,
      targetRefs: [{ kind: 'message', messageId: x }] }).expect(201)).body.id;
    await vote(b, y, true);
    await vote(a, z, false);
    await vote(b, z, true, '片段');
    await b.write('发表正文所含的最低投入不等于一次独立表态。');
    const path = '/contacts/' + b.id;
    const activity = path + '/activity?section=';
    const anon = (url: string) => request(app).get('/api/ui' + url);
    expect((await anon(path + '/identity').expect(200)).body).toEqual({ id: b.id, username: 'writer' });
    await anon('/contacts/system/identity').expect(404);
    for (const section of ['dialogue', 'comparison', 'between', 'pending']) await anon(activity + section).expect(401);
    await b.get(activity + 'comparison').expect(400);
    await a.get(activity + 'comparison&viewer=' + c.id).expect(400);
    expect((await anon(activity + 'stances').expect(200)).body).toMatchObject({ kind: 'positions', items: [
      { message: { id: y }, person: { side: 'pro' } }, { message: { id: x }, person: { sourceId: theirX, side: 'con' } },
    ] });
    const paired = () => a.get(activity + 'comparison').expect(200);
    expect((await paired()).body.items).toMatchObject([{ message: { id: x }, person: { sourceId: theirX, side: 'con' },
      mine: { sourceId: myX, side: 'pro' } }]);
    expect((await c.get(activity + 'comparison').expect(200)).body.items).toEqual([]);
    await vote(a, y, true);
    expect((await paired()).body.items[0]).toMatchObject({ message: { id: y }, person: { side: 'pro' }, mine: { side: 'pro' } });
    await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(reason);
    expect((await paired()).body.items).toMatchObject([{ message: { id: y } }]);
    expect((await b.get(activity + 'stances').expect(200)).body.items).toMatchObject([{ message: { id: y } }]);
    await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(y);
    expect((await paired()).body.items).toEqual([]);
  });
  it('reuses public replies both ways, skips unrelated authors and hidden content, and pages without duplicating records', async () => {
    const app = await createTestApp({ moderation: true });
    const a = await register(app, 'visitor'), b = await register(app, 'speaker'), c = await register(app, 'other');
    const question = await a.write('为什么封路？');
    const reply = await b.write('计划维修。');
    await b.act('REPLY', question, {}, reply).expect(201);
    const next = await a.write('请问维修几天？');
    await a.act('REPLY', reply, {}, next).expect(201);
    await c.act('REPLY', reply, {}, await c.write('路过')).expect(201);
    const card = '/contacts/' + b.id;
    const history = card + '/activity?section=dialogue';
    const first = (await request(app).get('/api/ui' + card).expect(200)).body.messages[0];
    expect(first).toMatchObject({ id: reply, inReplyTo: { message: { id: question } }, updates: [{ author: { id: c.id } }, { id: next }] });
    expect((await a.get(history).expect(200)).body.items).toMatchObject([
      { message: { id: next }, inReplyTo: { message: { id: reply } } },
      { message: { id: reply }, inReplyTo: { message: { id: question } } },
    ]);
    for (let i = 0; i < 9; i++) await b.act('REPLY', next, {}, await b.write('第' + i + '次补充')).expect(201);
    const page = (await a.get(history).expect(200)).body;
    expect(page.items).toHaveLength(10);
    await a.act('REPLY', reply, {}, await a.write('后来补充。')).expect(201);
    const earlier = (await a.get(history + '&cursor=' + page.nextCursor).expect(200)).body;
    expect(earlier.items).toMatchObject([{ message: { id: reply } }]);
    expect(earlier.nextCursor).toBeUndefined();
    await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(reply);
    expect((await a.get(history).expect(200)).text).not.toContain('计划维修');
    expect((await b.get('/contacts/' + a.id).expect(200)).text).not.toContain('计划维修');
  }, 20_000);
  it('pages simultaneous publications and stances without exposing or reusing a hidden boundary', async () => {
    const app = await createTestApp({ moderation: true });
    const a = await register(app, 'reader'), b = await register(app, 'author');
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      const messageId = await b.write('公共提案 ' + i);
      ids.push(messageId);
      await a.post('/relations', { relationType: 'AGREE', wager: 2,
        targetRefs: [{ kind: 'message', messageId }] }).expect(201);
    }
    // A single Mutation can publish multiple records with a shared journal sequence.
    await app.store.db.prepare('UPDATE feed_entries SET sequence=42 WHERE "authorId"=$1').run(b.id);
    await app.store.db.prepare('UPDATE display_stances SET sequence=43 WHERE "authorId"=$1').run(a.id);
    const card = '/contacts/' + b.id, positions = '/contacts/' + a.id + '/activity?section=stances';
    const first = (await a.get(card).expect(200)).body;
    expect(first.messages).toHaveLength(10);
    expect(first.nextCursor).toBeTypeOf('string');
    await a.get(card + '?cursor=0').expect(400);
    await b.get(card + '?cursor=' + first.nextCursor).expect(409);
    await a.get(card + '/activity?section=stances&cursor=' + first.nextCursor).expect(409);
    await a.get('/contacts/' + a.id + '?cursor=' + first.nextCursor).expect(409);
    const last = (await a.get(card + '?cursor=' + first.nextCursor).expect(200)).body;
    expect(last.nextCursor).toBeUndefined();
    expect([...first.messages, ...last.messages].map(r => r.id).sort()).toEqual([...ids].sort());
    expect((await a.get(card + '?cursor=42').expect(200)).body.messages).toEqual([]);
    const one = (await b.get(positions).expect(200)).body;
    expect(one.items).toHaveLength(10);
    const two = (await b.get(positions + '&cursor=' + one.nextCursor).expect(200)).body;
    expect([...one.items, ...two.items].map(r => r.message.id).sort()).toEqual([...ids].sort());
    expect(two.nextCursor).toBeUndefined();
    const hidden = last.messages[0].id as string;
    await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(hidden);
    const filtered = (await a.get(card).expect(200)).body;
    expect(filtered.messages).toHaveLength(10);
    expect(Buffer.from(filtered.nextCursor, 'base64url').toString()).not.toContain(hidden);
    const remaining = (await a.get(card + '?cursor=' + filtered.nextCursor).expect(200)).body;
    expect(remaining.messages.map((r: { id: string }) => r.id)).toEqual([last.messages[1].id]);
  }, 30_000);
  it('keeps incoming requests separate from the recipient’s decisions and retains joint contributions', async () => {
    const app = await createTestApp({ moderation: true });
    const a = await register(app, 'inviter'), b = await register(app, 'responder'), c = await register(app, 'contributor');
    const q = await c.write('作者和发起人不同');
    const id = (await a.invite(q, b.id, 3).expect(201)).body.id;
    const rows = async (who: typeof a, person: string, section: string) =>
      (await who.get('/contacts/' + person + '/activity?section=' + section).expect(200)).body.items;
    expect(await rows(a, b.id, 'responses')).toEqual([]);
    expect(await rows(c, a.id, 'asked')).toMatchObject([{ id, question: { author: { id: c.id } } }]);
    expect(await rows(c, b.id, 'between')).toEqual([]);
    expect(await rows(a, b.id, 'pending')).toMatchObject([{ id, state: 'open' }]);
    await c.act('INVITE_SUPPORT', id, { amount: 2 }).expect(201);
    await b.act('INVITE_ACCEPT', id).expect(201);
    expect(await rows(a, b.id, 'responses')).toMatchObject([{ id, state: 'promised', myContribution: 3 }]);
    expect(await rows(c, b.id, 'between')).toMatchObject([{ id, myContribution: 2 }]);
    expect(await rows(b, c.id, 'pending')).toMatchObject([{ id }]);
    await expire(app, id);
    expect(await rows(a, b.id, 'pending')).toEqual([]);
    expect(await rows(c, b.id, 'responses')).toMatchObject([{ id, state: 'overdue' }]);
    await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(q);
    expect(await rows(c, b.id, 'responses')).toEqual([]);
    expect(await rows(a, b.id, 'between')).toEqual([]);
  });
});

describe('public response invitations', () => {
  it('respects a pause and limits repeat invitations to the same person, even when offered extra points', async () => {
    const app = await createTestApp();
    const a = await register(app, 'asker'), b = await register(app, 'recipient');
    const q = await a.write('第一次邀请');
    const suspended = (await b.post('/contacts/policy', { ...defaultContactPolicy, accepting: false }).expect(200)).body;
    const before = await a.account();
    await a.invite(q, a.id, 100).expect(400);
    await a.invite(q, b.id, 100, suspended).expect(403);
    expect(await a.account()).toEqual(before);
    const active = (await b.post('/contacts/policy', { ...suspended, accepting: true }).expect(200)).body;
    await a.invite(q, b.id, 0, active).expect(201);
    for (const n of [2, 3]) await a.invite(await a.write('第' + n + '次邀请'), b.id, 0, active).expect(201);
    const fourth = await a.write('另一条公开问题');
    const baseline = await a.account();
    await a.invite(fourth, b.id, 100, active).expect(429);
    expect(await a.account()).toEqual(baseline);
    expect((await b.list('received')).invitations).toHaveLength(3);
  });
  it('delivers once with 100 followers pooling points and returns each stake to its owner on decline', async () => {
    const app = await createTestApp();
    const { store } = app;
    const author = await register(app, 'author'), asker = await register(app, 'asker'), expert = await register(app, 'expert');
    const q = await author.write('可以补充一份检测材料吗？');
    const policy = (await expert.post('/contacts/policy', { ...defaultContactPolicy, minimum: 75 }).expect(200)).body;
    const readers = [];
    for (let n = 0; n < 100; n++) {
      // Use the normal registration transaction, without creating 100 password hashes.
      const { authentication } = await store.transaction(() => createAccount(store, {
        name: 'reader-' + n, acceptedAgreementVersion: PARTICIPATION_AGREEMENT_VERSION,
      }, '!test-only'));
      const user = authentication.session.user;
      await send(store, user, { requestId: randomUUID(), recommendation: 1, parts: [
        { id: 'r', type: 'relation', relation: 'follow', reason: 'YES', roles: bindRoles({ target: [{ messageId: q, revision: 1 }] }) },
      ] });
      readers.push(user);
    }
    const { body: { id } } = await asker.invite(q, expert.id, 0, policy).expect(201);
    const baseline = await Promise.all(readers.map(user => store.account(user.id)));
    // One group crosses the minimum and later groups add support after delivery.
    for (let start = 0; start < readers.length; start += 10) {
      await Promise.all(readers.slice(start, start + 10).map(async (user, index) => {
        const command = { requestId: randomUUID(), recommendation: 1, parts: [
          { id: 'r', type: 'relation', relation: 'invite-support', roles: bindRoles({ target: [{ messageId: id, revision: 1 }] }) },
          { id: 'd', type: 'data', value: { amount: index + 1 } },
        ] };
        const accepted = await send(store, user, command);
        if (!index) expect((await send(store, user, command)).message.id).toBe(accepted.message.id);
      }));
    }
    expect(await asker.detail(id)).toMatchObject({ state: 'open', supporters: 100, amount: 550 });
    const notifications = await store.db.prepare(`SELECT "userId" FROM notifications WHERE "targetId"=$1 AND kind LIKE 'invite-%'`).all(q);
    expect(notifications).toEqual([{ userId: expert.id }]);
    await expert.act('INVITE_DECLINE', id).expect(201);
    const result = await asker.detail(id);
    expect(result).toMatchObject({ state: 'declined', settlement: 'refunded', amount: 550 });
    expect(result.events).toHaveLength(24);
    expect(result.events?.at(-1)?.action).toBe('invite-close');
    let page = result;
    let events = result.events!;
    while (page.eventCursor) {
      const more = await asker.get('/invitations/' + id + '?before=' + page.eventCursor).expect(200);
      page = more.body.invitations[0];
      events = [...page.events!, ...events];
    }
    expect(events[0]?.action).toBe('invite-response');
    expect(events).toHaveLength(103);
    expect(new Set(events.map(event => event.id)).size).toBe(103);
    const accounts = await Promise.all(readers.map(user => store.account(user.id)));
    // The ordinary two-point message charge remains. Every 1–10 point pledge is returned.
    accounts.forEach((account, i) => {
      expect(account.available).toBe(baseline[i]!.available - 2);
      expect(account.locked).toBe(baseline[i]!.locked + 1);
    });
  }, 120_000);
  it('counts only public review reasons and preserves the settled tally after later moderation changes', async () => {
    const app = await createTestApp({ moderation: true });
    const a = await register(app, 'asker'), b = await register(app, 'expert');
    const judges = [await register(app, 'left'), await register(app, 'middle'), await register(app, 'right')];
    const q = await a.write('报告能否提供？');
    const id = (await a.invite(q, b.id, 50).expect(201)).body.id;
    await b.act('INVITE_ANSWER', id, {}, await b.write('不能提供。')).expect(201);
    await a.act('INVITE_DISPUTE', id, { content: '希望说明原因。' }).expect(201);
    await app.store.db.prepare('UPDATE response_invitations SET "reviewStartsAt"=$1 WHERE id=$2').run(new Date(0).toISOString(), id);
    const votes: string[] = [];
    for (const judge of judges) votes.push((await judge.act('INVITE_REVIEW', id,
      { content: '已直接回答了能否提供的问题。', vote: 'pay' }).expect(201)).body.id);
    const before = await b.account();
    expect((await a.detail(id)).votes).toEqual({ pay: 3, refund: 0 });
    const hide = (vote: string) => app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(vote);
    await hide(votes[0]!);
    const progress = await judges[0]!.detail(id);
    expect(progress).toMatchObject({ votes: { pay: 2, refund: 0 }, myVote: 'pay', canReview: false });
    expect(progress.events?.find(e => e.id === votes[0])).toMatchObject({ counted: false, reason: null });
    await expire(app, id);
    await hide(votes[1]!);
    const final = await a.detail(id);
    expect(final).toMatchObject({ settlement: 'refunded', outcome: 'no-majority', votes: { pay: 2, refund: 0 } });
    expect(final.events?.find(e => e.id === votes[1])).toMatchObject({ restricted: true, reason: null });
    const ownRecord = await judges[1]!.detail(id);
    expect(ownRecord.events?.find(e => e.id === votes[1])).toMatchObject({ counted: true, reason: null });
    expect(await b.account()).toEqual(before);
  });
  it('keeps an exact quote after edits, and makes the later version independently invitable', async () => {
    const app = await createTestApp();
    const a = await register(app, 'author'), b = await register(app, 'other');
    const q = await a.write('这批杯子是 316 材质吗？');
    const reference = { messageId: q, revision: 1, partId: 'body', range: { start: 6, end: 9 } };
    const id = (await a.post('/relations', { relationType: 'INVITE_RESPONSE', targetRefs: [{ reference }], recommendation: 1,
      payload: { inviteeId: b.id, amount: 5, policy: defaultContactPolicy, requirement: 'answer', termsVersion: 1 },
    }).expect(201)).body.id;
    expect((await b.detail(id)).question.text).toBe('316');
    const raw = (target: string, value: unknown) => a.agent.post('/api/messages').set('x-csrf-token', a.csrf).send({
      requestId: randomUUID(), recommendation: 1, parts: [
        { id: 'r', type: 'relation', relation: 'amend', roles: bindRoles({ target: [{ messageId: target, revision: 1 }] }) },
        { id: 'd', type: 'data', value: { expectedRevision: 1, parts: value } },
      ],
    });
    const modified = [{ id: 'body', type: 'text', text: '更正后的问题' }];
    const forged = (await raw(id, modified).expect(201)).body.message;
    await a.act('AUTHORIZE', forged.id).expect(409);
    const proposal = (await raw(q, modified).expect(201)).body.message;
    await a.act('AUTHORIZE', proposal.id).expect(201);
    expect((await b.detail(id)).question).toMatchObject({ reference, currentRevision: 2, text: '316' });
    await b.act('INVITE_ANSWER', id, {}, await b.write('该片段内的材料为 316。')).expect(201);
    await a.post('/relations', { relationType: 'INVITE_RESPONSE', targetRefs: [{ reference: { messageId: q, revision: 2 } }], recommendation: 1,
      payload: { inviteeId: b.id, amount: 0, policy: defaultContactPolicy, requirement: 'evidence', termsVersion: 1 },
    }).expect(201);
    expect((await b.get('/invitations?box=question&questionId=' + q)).body.invitations).toHaveLength(2);
    // The archive keeps both versions, but an old answer cannot satisfy the new question.
    expect((await b.get('/invitation-counts?id=' + q).expect(200)).body.counts[q]).toEqual({ total: 1, answered: 0 });
    expect((await b.get('/discussion?id=' + q).expect(200)).body.message.invitations).toEqual({ total: 1, answered: 0 });
  });
  it('redacts a rejected response even on a direct link and never pays for a hidden delivery', async () => {
    const app = await createTestApp({ moderation: true });
    const a = await register(app, 'author'), b = await register(app, 'other');
    const q = await a.write('请解释这笔费用。'), answer = await b.write('这是一段不应再公开的回答。');
    const before = await a.account();
    const id = (await a.invite(q, b.id, 100).expect(201)).body.id;
    expect((await a.account()).available).toBe(before.available - 102);
    await b.act('INVITE_ANSWER', id, {}, answer).expect(201);
    const beforeSettlement = await b.account();
    await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(answer);
    for (const agent of [request(app), a.agent, b.agent]) {
      const response = await agent.get('/api/ui/invitations/' + id).expect(200);
      expect(response.text).not.toContain('这是一段不应再公开的回答');
    }
    expect(JSON.stringify((await a.get('/contacts/' + b.id)).body)).not.toContain('不应再公开');
    // A confirmation from a stale page must not charge the sponsor or end the objection period.
    const sponsor = await a.account(), sequence = await app.store.latestSequence();
    await a.act('INVITE_CONFIRM', id).expect(409);
    expect(await a.account()).toEqual(sponsor);
    expect(await app.store.latestSequence()).toBe(sequence);
    expect(await a.detail(id)).toMatchObject({ settlement: 'pending', confirmed: false });
    await expire(app, id);
    expect(await a.detail(id)).toMatchObject({ settlement: 'refunded', outcome: 'restricted' });
    await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(q);
    const hidden = await request(app).get('/api/ui/invitations/' + id).expect(200);
    expect(hidden.body.invitations[0]).toMatchObject({ id, restricted: true });
    expect(hidden.text).not.toContain('请解释这笔费用');
    expect((await a.account()).available).toBe(before.available - 2);
    expect(await b.account()).toEqual(beforeSettlement);
  });
  it('distinguishes silence, declining, automatic payment and an inconclusive dispute', async () => {
    const app = await createTestApp();
    const a = await register(app, 'author'), b = await register(app, 'other');
    const invite = async (index: number) => (await a.invite(await a.write('问题' + index), b.id, 15).expect(201)).body.id;
    const first = await invite(1);
    await expire(app, first);
    expect(await a.detail(first)).toMatchObject({ state: 'expired', settlement: 'refunded' });
    const second = await invite(2);
    await b.act('INVITE_DECLINE', second).expect(201);
    expect(await a.detail(second)).toMatchObject({ state: 'declined', settlement: 'refunded' });
    const third = await invite(3);
    await b.act('INVITE_ANSWER', third, {}, await b.write('我的回答')).expect(201);
    await expire(app, third);
    expect(await a.detail(third)).toMatchObject({ state: 'answered', settlement: 'paid', outcome: 'unopposed' });
    await a.invite(await a.write('第四个问题'), b.id).expect(429);
    const c = await register(app, 'another');
    const id = (await c.invite(await c.write('另一个问题'), b.id, 5).expect(201)).body.id;
    await b.act('INVITE_ANSWER', id, {}, await b.write('请稍候。')).expect(201);
    await c.act('INVITE_DISPUTE', id, { content: '没有答复。' }).expect(201);
    await expire(app, id);
    expect(await c.detail(id)).toMatchObject({ state: 'answered', settlement: 'refunded', outcome: 'no-majority' });
  });
  it('freezes funds for one supplement and an independent, reasoned vote with no extra weight for money', async () => {
    const app = await createTestApp();
    const a = await register(app, 'asker'), b = await register(app, 'expert'), c = await register(app, 'sponsor');
    const jury = [await register(app, 'judge-a'), await register(app, 'judge-b'), await register(app, 'judge-c')];
    const q = await a.write('请说明公开费用。');
    const id = (await a.invite(q, b.id, 50).expect(201)).body.id;
    await c.act('INVITE_SUPPORT', id, { amount: 5 }).expect(201);
    await b.act('INVITE_ANSWER', id, {}, await b.write('请放心。')).expect(201);
    await c.act('INVITE_DISPUTE', id, { content: '漏答了费用。' }).expect(201);
    const vote = (judge: typeof a, choice = 'pay') =>
      judge.act('INVITE_REVIEW', id, { content: '对照了承诺和补答。', vote: choice });
    await vote(jury[0]!).expect(403);
    await a.act('INVITE_CONFIRM', id).expect(409);
    await b.act('INVITE_ANSWER', id, {}, await b.write('补充：发言费用见明细。')).expect(201);
    await b.act('INVITE_ANSWER', id, {}, await b.write('又一次补答。')).expect(409);
    const before = await b.account();
    await app.store.db.prepare('UPDATE response_invitations SET "reviewStartsAt"=$1 WHERE id=$2').run(new Date(0).toISOString(), id);
    const newcomer = await register(app, 'newcomer');
    // Account timestamps can come from a different clock than the signed invitation.
    await app.store.db.prepare('UPDATE users SET "createdAt"=$1 WHERE id=$2').run('2000-01-01T00:00:00Z', newcomer.id);
    await app.store.db.prepare('UPDATE users SET "createdAt"=$1 WHERE id=$2').run('2099-01-01T00:00:00Z', jury[0]!.id);
    for (const person of [a, b, c, newcomer]) await vote(person).expect(403);
    expect(await jury[0]!.detail(id)).toMatchObject({ canReview: true, objection: { reason: '漏答了费用。', actor: { id: c.id } } });
    const oldPage = (await a.get('/invitations/' + id + '?before=1').expect(200)).body.invitations[0];
    expect(oldPage).toMatchObject({ events: [], objection: { reason: '漏答了费用。' } });
    await vote(jury[0]!).expect(201);
    await vote(jury[0]!).expect(403);
    await vote(jury[1]!, 'refund').expect(201);
    await vote(jury[2]!).expect(201);
    expect((await b.account()).available).toBe(before.available);
    expect(await c.detail(id)).toMatchObject({ settlement: 'disputed', supplement: { text: '补充：发言费用见明细。' }, votes: { pay: 2, refund: 1 } });
    await expire(app, id);
    expect(await c.detail(id)).toMatchObject({ settlement: 'paid', outcome: 'review-pay' });
    expect((await b.account()).available).toBe(before.available + 55);
    const changes = (await app.store.db.prepare('SELECT body FROM changes ORDER BY sequence').all()).map(r => JSON.parse(r.body));
    const replay = replayArchive({ format: 'gonglun-2', changes });
    for (const participant of [a, b, c, ...jury]) expect(replay.accounts.get(participant.id)).toEqual(await participant.account());
  });
  it('returns a legitimate contact deposit by default and requires an explicit request to retain it', async () => {
    const app = await createTestApp();
    const a = await register(app, 'writer'), b = await register(app, 'expert');
    const policy = (await b.post('/contacts/policy', { ...defaultContactPolicy, pricing: 'deposit', minimum: 30, waiver: 'interview' })).body;
    const q = await a.write('面试邀请，能否参加？');
    await a.invite(q, b.id, 31, policy).expect(400);
    const id = (await a.invite(q, b.id, 30, policy).expect(201)).body.id;
    await b.post('/contacts/policy', { ...policy, minimum: 40 }).expect(200);
    const before = await a.account(), answer = await b.write('可以，谢谢。');
    await b.act('INVITE_ANSWER', id, {}, answer).expect(201);
    expect(await a.detail(id)).toMatchObject({ state: 'answered', settlement: 'refunded', outcome: 'returned', policy });
    expect((await a.account()).available).toBe(before.available + 30);
    const q2 = await a.write('还有一件事');
    const next = (await b.get('/contacts/' + b.id)).body.person.policy;
    const second = (await a.invite(q2, b.id, 40, next).expect(201)).body.id;
    await b.act('INVITE_ANSWER', second, { retain: true }, await b.write('没有说明理由。')).expect(409);
    await b.act('INVITE_ANSWER', second, { retain: true }, await b.write('谢绝。' + depositRetentionLabel + '这是广告，与面试无关。')).expect(201);
    expect(await a.detail(second)).toMatchObject({ settlement: 'pending' });
    await a.act('INVITE_DISPUTE', second, { content: '确实是面试，请复核。' }).expect(201);
    await b.act('INVITE_RETURN', second).expect(201);
    expect(await a.detail(second)).toMatchObject({ settlement: 'refunded', outcome: 'returned' });
  });
  it('requires all paying sponsors to confirm early settlement and pays the invited author exactly once', async () => {
    const app = await createTestApp();
    const a = await register(app, 'writer'), b = await register(app, 'expert'), c = await register(app, 'sponsor');
    const q = await a.write('请介绍一个案例。');
    const id = (await a.invite(q, b.id, 40).expect(201)).body.id;
    await c.act('INVITE_SUPPORT', id, { amount: 10 }).expect(201);
    await b.act('INVITE_ANSWER', id, {}, await b.write('这是具体案例。')).expect(201);
    const before = await b.account();
    await a.act('INVITE_CONFIRM', id).expect(201);
    expect((await b.account()).available).toBe(before.available);
    await a.act('INVITE_DISPUTE', id, { content: '我改主意了。' }).expect(409);
    await c.act('INVITE_CONFIRM', id).expect(201);
    await c.act('INVITE_CONFIRM', id).expect(409);
    expect(await a.detail(id)).toMatchObject({ settlement: 'paid', outcome: 'confirmed' });
    expect((await b.account()).available).toBe(before.available + 50);
  });
  it('delivers one private notification at the threshold and keeps the public record after dismissing it', async () => {
    const app = await createTestApp();
    const a = await register(app, 'writer'), b = await register(app, 'asker'), c = await register(app, 'expert');
    const follower = await register(app, 'follower'), other = await register(app, 'other');
    const policy = (await c.post('/contacts/policy', { ...defaultContactPolicy, minimum: 100 }).expect(200)).body;
    const search = await b.get('/contacts?q=expert').expect(200);
    expect(search.body.people).toEqual([{ id: c.id, username: 'expert', policy, blocked: false }]);
    const q = await a.write('何时可以复查？');
    await follower.act('ATTENTION', q, { subType: 'YES' }).expect(201);
    const id = (await b.invite(q, c.id, 40, policy).expect(201)).body.id;
    expect((await c.list('received')).invitations).toHaveLength(0);
    expect((await c.get('/notifications?category=direct')).body.items).toHaveLength(0);
    await a.act('INVITE_SUPPORT', id, { amount: 60 }).expect(201);
    await other.act('INVITE_SUPPORT', id, { amount: 0 }).expect(201);
    const notices = (await c.get('/notifications?category=direct').expect(200)).body;
    expect(notices.items).toMatchObject([{ invitationId: id, targetId: q, category: 'direct', targetExcerpt: '何时可以复查？' }]);
    expect((await follower.get('/notifications?category=following')).body.items).toHaveLength(0);
    expect((await a.get('/notifications?category=direct')).body.items).toHaveLength(0);
    expect((await b.list('sent')).invitations[0]).toMatchObject({ id, amount: 100, supporters: 2, myContribution: 40 });
    expect((await other.list('supported')).invitations[0]).toMatchObject({ id, myContribution: 0 });
    expect((await b.get('/invitation-counts?id=' + q)).body.counts[q]).toEqual({ total: 1, answered: 0 });
    await c.post('/notifications/delete', { through: notices.through, ids: [notices.items[0].id] }).expect(200);
    expect((await c.list('received')).invitations[0]).toMatchObject({ inviter: { id: b.id }, invitee: { id: c.id },
      question: { author: { id: a.id }, text: '何时可以复查？' } });
    await c.act('INVITE_ACCEPT', id).expect(201);
    expect((await c.list('promised')).invitations[0]?.id).toBe(id);
    expect((await b.detail(id)).events?.map(event => event.action)).toEqual(['invite-response', 'invite-support', 'invite-support', 'invite-accept']);
    expect((await request(app).get('/api/ui/invitations?box=sent')).status).toBe(401);
    expect((await request(app).get('/api/ui/invitations/' + id)).body.invitations[0].myContribution).toBeUndefined();
  });
  it('does not accept stale pricing, charge failed batches, expose a block, or let money bypass one', async () => {
    const app = await createTestApp();
    const person = await register(app, 'owner'), sender = await register(app, 'sender'), supporter = await register(app, 'supporter');
    const q = await sender.write('这是公开质疑');
    const policy = (await person.post('/contacts/policy', { ...defaultContactPolicy, minimum: 10 }).expect(200)).body;
    const before = await sender.account();
    await sender.invite(q, person.id, 5).expect(409);
    const id = (await sender.invite(q, person.id, 5, policy).expect(201)).body.id;
    await person.post('/contacts/block', { userId: sender.id, blocked: true }).expect(200);
    await supporter.act('INVITE_SUPPORT', id, { amount: 5 }).expect(403);
    expect((await sender.get('/contacts/' + person.id)).body.person.blocked).toBe(false);
    expect((await person.get('/contacts/' + sender.id)).body.person.blocked).toBe(true);
    const beforeBatch = await sender.account(), q2 = randomUUID();
    await sender.post('/commands', { requestId: randomUUID(), commands: [
      { id: q2, method: 'POST', path: '/messages', body: { content: '另外一个问题', recommendation: 1 } },
      { id: randomUUID(), method: 'POST', path: '/relations', body: { relationType: 'INVITE_RESPONSE', recommendation: 1,
        targetRefs: [{ reference: { messageId: q2, revision: 1 } }], payload: { inviteeId: person.id, policy, amount: 20, requirement: 'answer', termsVersion: 1 } } },
    ] }).expect(403);
    expect(await sender.account()).toEqual(beforeBatch);
    await expect(app.store.message(q2)).rejects.toMatchObject({ status: 404 });
    await expire(app, id);
    expect(await sender.detail(id)).toMatchObject({ state: 'unfunded', settlement: 'refunded', amount: 5 });
    expect((await sender.account()).available).toBe(before.available - 2);
    const criticism = await sender.write('这条普通回复仍然可以发出。');
    await sender.act('REPLY', q, {}, criticism).expect(201);
  });
  it('keeps independent author, requester and invitees, with a real public reply only from the invited person', async () => {
    const app = await createTestApp();
    const writer = await register(app, 'writer'), asker = await register(app, 'asker');
    const a = await register(app, 'expert-a'), b = await register(app, 'expert-b');
    const q = await writer.write('能否提供检测报告？');
    const one = (await asker.invite(q, a.id).expect(201)).body.id;
    const two = (await asker.invite(q, b.id).expect(201)).body.id;
    await writer.invite(q, b.id).expect(409);
    await writer.act('INVITE_ACCEPT', one).expect(403);
    await a.act('INVITE_DECLINE', one).expect(201);
    await b.act('INVITE_ACCEPT', two).expect(201);
    await b.act('INVITE_DECLINE', two).expect(409);
    const stranger = await writer.write('路人也可以回答。');
    await writer.act('REPLY', q, {}, stranger).expect(201);
    await writer.act('INVITE_ANSWER', two, {}, stranger).expect(403);
    await b.act('INVITE_ANSWER', two, {}, stranger).expect(403);
    expect((await invitationById(app.store, two)).state).toBe('promised');
    const answer = await b.write('不能，目前没有本批次的报告。');
    await b.act('INVITE_ANSWER', two, {}, answer).expect(201);
    expect(await invitationById(app.store, one)).toMatchObject({ state: 'declined', inviterId: asker.id });
    expect(await invitationById(app.store, two)).toMatchObject({ state: 'answered', inviteeId: b.id, dueAt: null, answer: { messageId: answer, revision: 1 } });
    const link = await app.store.db.prepare('SELECT 1 FROM refs a JOIN refs b USING("sourceId") WHERE a."targetId"=$1 AND b."targetId"=$2').get(q, answer);
    expect(link).toBeDefined();
    const reader = (await request(app).get('/api/ui/discussion?id=' + q).expect(200)).body;
    expect(reader.responses.find((r: { id: string }) => r.id === answer).invitation).toEqual({ id: two, action: 'answer' });
    expect(reader.responses.find((r: { id: string }) => r.id === stranger).invitation).toBeUndefined();
    const delivery = (await request(app).get('/api/ui/discussion?id=' + answer).expect(200)).body;
    expect(delivery.inReplyTo.invitation).toEqual({ id: two, action: 'answer' });
    await b.act('INVITE_ANSWER', two, {}, answer).expect(409);
  });
  it('locks each contribution once and refunds the original amounts on a missed commitment', async () => {
    const app = await createTestApp();
    const a = await register(app, 'asker'), b = await register(app, 'answerer'), c = await register(app, 'sponsor');
    const q = await a.write('请说明依据。');
    const id = (await a.invite(q, b.id, 85).expect(201)).body.id;
    const requestId = randomUUID();
    for (let i = 0; i < 2; i++) await c.act('INVITE_SUPPORT', id, { amount: 22 }, undefined, requestId).expect(201);
    await c.act('INVITE_SUPPORT', id, { amount: 22 }).expect(409);
    await b.act('INVITE_ACCEPT', id).expect(201);
    const beforeA = await a.account(), beforeC = await c.account();
    expect(await invitationById(app.store, id)).toMatchObject({ amount: 107, state: 'promised', settlement: 'locked' });
    await expire(app, id);
    expect(await invitationById(app.store, id)).toMatchObject({ state: 'overdue', settlement: 'refunded' });
    expect(await a.account()).toMatchObject({ available: beforeA.available + 85, locked: beforeA.locked - 85 });
    expect(await c.account()).toMatchObject({ available: beforeC.available + 22, locked: beforeC.locked - 22 });
    expect(await processDue(app.store)).toBeNull();
  });
});

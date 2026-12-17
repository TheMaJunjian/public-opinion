import { afterEach, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createAccount } from './auth.js';
import { executeCommand } from './ui-commands.js';
import { bindRoles, defaultContactPolicy, invitationLimits, PARTICIPATION_AGREEMENT_VERSION, type DiscussionPerson } from '@gonglun/core';
import { cleanupTestDatabases, createTestApp } from './test-database.js';
import { register } from './test-discussion-user.js';

afterEach(cleanupTestDatabases);

type Member = Awaited<ReturnType<typeof register>>;
const path = (id: string, section = 'all') => '/discussion-people?id=' + id + '&revision=1&section=' + section;
const vote = async (who: Member, id: string, pro: boolean, sourceMessageId?: string, quote?: string) =>
  (await who.post('/relations', { relationType: pro ? 'AGREE' : 'DISAGREE', wager: 2, sourceMessageId,
    targetRefs: [quote ? { kind: 'text-fragment', messageId: id, text: quote } : { kind: 'message', messageId: id }],
  }).expect(201)).body.id as string;

it('joins a person’s own response with their latest explicit whole stance, independently of the reply window', async () => {
  const app = await createTestApp({ moderation: true });
  const a = await register(app, 'author'), b = await register(app, 'speaker'), c = await register(app, 'reader');
  const q = await a.write('图书馆是否延长开放时间？');
  const guest = (section = 'all') => request(app).get('/api/ui' + path(q, section));
  const who = async (section = 'all') => (await guest(section).expect('Cache-Control', /no-store/).expect(200)).body.items as DiscussionPerson[];
  const old = await b.write('支持延长。');
  const oldAction = await vote(b, q, true, old);
  const changed = await b.write('预算不够，改变了看法。');
  const action = await vote(b, q, false, changed);
  await vote(c, q, true, undefined, '图书馆');
  await c.act('ATTENTION', q, { subType: 'YES' }).expect(201);
  // A third party linking two other people's messages is not a speaker.
  await c.act('REPLY', q, {}, old).expect(201);
  // A later re-index of an old relation changes its journal sequence, not its first publication.
  await app.store.db.prepare('UPDATE messages SET sequence=sequence+10000 WHERE id=$1').run(oldAction);
  const sequence = await app.store.latestSequence(), balance = await b.account();
  expect(await who()).toMatchObject([
    { person: { id: b.id }, author: false, stance: { sourceId: action, side: 'con' }, response: { id: changed, relation: 'disagree' } },
    { person: { id: a.id }, author: true },
  ]);
  expect((await who())[1]?.stance).toBeUndefined();
  expect(await who('pro')).toEqual([]);
  expect((await who('con')).map(i => i.person.id)).toEqual([b.id]);
  expect(await who('responded')).toHaveLength(1);
  const history = () => guest('history&person=' + b.id).expect(200);
  expect((await history()).body).toMatchObject({ kind: 'history', person: { id: b.id }, items: [
    { current: true, side: 'con', points: 2, sourceId: action, reason: { id: changed, relationId: action } },
    { current: false, side: 'pro', points: 2, sourceId: oldAction, reason: { id: old, relationId: oldAction } },
  ] });
  expect((await guest('history&person=' + c.id).expect(200)).body.items).toEqual([]);
  await guest('history&person=system').expect(404);
  await guest('replies&person=system').expect(404);
  expect((await guest('replies&person=' + c.id).expect(200)).body).toEqual({
    kind: 'replies', person: { id: c.id, username: 'reader' }, items: [],
  });
  const replies = () => guest('replies&person=' + b.id).expect(200);
  expect((await replies()).body.items).toMatchObject([{ id: changed }, { id: old }]);
  await guest('mine').expect(401);
  await guest('replies').expect(400);
  await guest('all&person=' + b.id).expect(400);
  await guest('mine&viewer=' + c.id).expect(400);
  await b.get(path(q, 'mine') + '&person=' + c.id).expect(400);
  expect((await b.get(path(q, 'mine')).expect(200)).body).toMatchObject({ stance: { sourceId: action, side: 'con' }, items: [] });
  expect((await c.get(path(q, 'mine')).expect(200)).body).toEqual({ kind: 'mine', muted: false, items: [] });
  expect(await app.store.latestSequence()).toBe(sequence);
  expect(await b.account()).toEqual(balance);
  // The public reply can fall back. The latest opinion cannot.
  await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(changed);
  const visible = await who();
  expect(visible[0]?.response?.id).toBe(old);
  expect(visible[0]?.stance).toBeUndefined();
  expect(await who('pro')).toEqual([]);
  expect(await who('con')).toEqual([]);
  expect((await replies()).body.items).toMatchObject([{ id: old }]);
  expect((await history()).body.items).toMatchObject([{ sourceId: oldAction, current: false }]);
  expect((await history()).text).not.toContain(changed);
  expect((await b.get(path(q, 'mine')).expect(200)).text).not.toContain(action);
  expect((await b.get(path(q)).expect(200)).text).not.toContain(changed);
  await a.get(path(q).replace('revision=1', 'revision=2')).expect(409);
  await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(q);
  await guest().expect(404);
  await a.get(path(q, 'mine')).expect(404);
});

it('preserves my decision on the text I judged without transplanting it or showing a restricted old edition', async () => {
  const app = await createTestApp({ moderation: true });
  const writer = await register(app, 'writer'), voter = await register(app, 'reader');
  const original = '周日延时开放到八点。';
  const q = await writer.write(original);
  await vote(voter, q, false);
  const action = await vote(voter, q, true);
  await voter.post('/notifications/mute', { targetId: q, muted: true }).expect(200);
  const proposal = (await writer.agent.post('/api/messages').set('x-csrf-token', writer.csrf).send({
    requestId: randomUUID(), recommendation: 1, parts: [
      { id: 'r', type: 'relation', relation: 'amend', roles: bindRoles({ target: [{ messageId: q, revision: 1 }] }) },
      { id: 'd', type: 'data', value: { expectedRevision: 1, parts: [{ id: 'body', type: 'text', text: '改为周六延时开放。' }] } },
    ],
  }).expect(201)).body.message;
  await app.store.db.prepare(`UPDATE moderation_cases SET status='approved' WHERE "messageId"=$1`).run(proposal.id);
  const approved = await writer.act('AUTHORIZE', proposal.id);
  expect(approved.status, approved.body.error).toBe(201);
  await voter.get(path(q, 'mine')).expect(409);
  const next = (section = 'all') => path(q, section).replace('revision=1', 'revision=2');
  const personal = async (user: Member) => (await user.get(next('mine')).expect(200)).body;
  const before = await voter.account();
  expect(await personal(voter)).toMatchObject({ muted: true,
    earlier: { revision: 1, sourceId: action, content: original, side: 'pro' } });
  expect(await personal(voter)).not.toHaveProperty('stance');
  expect(await personal(writer)).not.toHaveProperty('earlier');
  expect((await voter.get(next()).expect(200)).text).not.toContain(original);
  expect((await request(app).get('/api/ui' + next('pro')).expect(200)).body.items).toEqual([]);
  expect(await voter.account()).toEqual(before);
  const current = await vote(voter, q, false);
  expect(await personal(voter)).toMatchObject({ stance: { sourceId: current, side: 'con' },
    earlier: { revision: 1, sourceId: action, side: 'pro' } });
  await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1 AND revision=1`).run(q);
  const safe = await voter.get(next('mine'));
  expect(safe.status).toBe(200);
  expect(safe.body).toMatchObject({ stance: { sourceId: current, side: 'con' } });
  expect(safe.body).not.toHaveProperty('earlier');
  expect(safe.text).not.toContain(original);
  expect(safe.text).not.toContain(action);
});

it('keeps muting private and free while invitations, deadlines and financial notifications remain effective', async () => {
  const app = await createTestApp();
  const author = await register(app, 'author'), asker = await register(app, 'asker');
  const q = await author.write('请确认开放时间。');
  const mute = (muted: boolean) => author.post('/notifications/mute', { targetId: q, muted }).expect(200);
  const mine = async (person: Member) => (await person.get(path(q, 'mine')).expect('Cache-Control', /no-store/).expect(200)).body;
  const account = await author.account(), sequence = await app.store.latestSequence();
  await mute(true);
  expect(await mine(author)).toMatchObject({ muted: true });
  expect(await mine(asker)).toMatchObject({ muted: false });
  expect((await request(app).get('/api/ui' + path(q)).expect(200)).text).not.toContain('"muted"');
  expect(await author.account()).toEqual(account);
  expect(await app.store.latestSequence()).toBe(sequence);

  const id = (await asker.invite(q, author.id, 5).expect(201)).body.id;
  const { dueAt } = await asker.detail(id);
  expect((await author.get('/notifications?category=direct').expect(200)).body.items).toHaveLength(0);
  expect((await author.get('/invitation-tasks').expect(200)).body.items).toMatchObject([{ id, dueAt }]);
  expect(await mine(author)).toMatchObject({ muted: true, items: [{ id, dueAt, state: 'open' }] });
  await author.act('INVITE_ANSWER', id, {}, await author.write('九点开放。')).expect(201);
  await asker.act('INVITE_CONFIRM', id).expect(201);
  expect((await author.get('/notifications?category=financial').expect(200)).body.items).toEqual(
    expect.arrayContaining([expect.objectContaining({ invitationId: id, availableDelta: 5 })]));

  await mute(false);
  expect(await mine(author)).toMatchObject({ muted: false });
  await asker.act('REPLY', q, {}, await asker.write('周末也一样吗？')).expect(201);
  expect((await author.get('/notifications?category=direct').expect(200)).body.items).toMatchObject([{ targetId: q, kind: 'reply' }]);
});

it('separates authors, backers, delivery, promises and verified answers on the exact edition', async () => {
  const app = await createTestApp({ moderation: true });
  const writer = await register(app, 'writer'), asker = await register(app, 'asker'), recipient = await register(app, 'specialist');
  const q = await writer.write('可以提供检测依据吗？');
  const policy = (await recipient.post('/contacts/policy', { ...defaultContactPolicy, minimum: 20 }).expect(200)).body;
  const id = (await asker.invite(q, recipient.id, 5, policy).expect(201)).body.id;
  const mine = async (who: Member) => (await who.get(path(q, 'mine')).expect(200)).body.items;
  const invitations = async () => (await request(app).get('/api/ui' + path(q, 'invitations')).expect(200)).body.items;
  expect(await mine(recipient)).toEqual([]);
  expect(await mine(writer)).toEqual([]);
  expect(await mine(asker)).toMatchObject([{ id, state: 'funding', myContribution: 5 }]);
  expect(await invitations()).toMatchObject([{ state: 'funding', invitee: { id: recipient.id }, inviter: { id: asker.id } }]);
  expect((await invitations())[0]?.myContribution).toBeUndefined();
  await writer.act('INVITE_SUPPORT', id, { amount: 15 }).expect(201);
  expect(await mine(writer)).toMatchObject([{ id, myContribution: 15 }]);
  expect(await mine(recipient)).toMatchObject([{ id, state: 'open' }]);
  await writer.post('/feed/hidden', { messageId: q, hidden: true }).expect(200);
  expect(await mine(writer)).toMatchObject([{ id, myContribution: 15 }]);
  await recipient.act('INVITE_ACCEPT', id).expect(201);
  expect(await mine(recipient)).toMatchObject([{ id, state: 'promised' }]);
  expect((await writer.get(path(q)).expect(200)).body.items).toMatchObject([{ person: { id: writer.id } }]);
  const answer = await recipient.write('这里是检测结果。');
  await recipient.act('INVITE_ANSWER', id, {}, answer).expect(201);
  expect((await writer.get(path(q)).expect(200)).body.items[0]).toMatchObject({
    person: { id: recipient.id }, invitation: { id, state: 'answered', amount: 20, settlement: 'pending' },
    response: { id: answer, invitation: { id, action: 'answer' } },
  });
  expect(await mine(writer)).toMatchObject([{ id, state: 'answered', settlement: 'pending' }]);
  await vote(recipient, q, true);
  await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(answer);
  const directory = await writer.get(path(q)).expect(200);
  expect(directory.text).not.toContain(id);
  expect(directory.text).not.toContain(answer);
  expect(directory.body.items).toMatchObject([{ person: { id: recipient.id }, stance: { side: 'pro' } }, { author: true }]);
  expect(await invitations()).toEqual([]);
  expect(await mine(writer)).toEqual([]);
  expect((await recipient.get(path(q, 'responded')).expect(200)).body.items).toEqual([]);
});

it('shows public contact terms and keeps the original quoted fragment and price after a change', async () => {
  const app = await createTestApp();
  const author = await register(app, 'author'), reader = await register(app, 'reader');
  const q = await author.write('请注明开放日期和人数。');
  const get = async () => (await request(app).get('/api/ui' + path(q)).expect(200)).body.items[0];
  expect((await get()).policy).toEqual(defaultContactPolicy);
  const policy = (await author.post('/contacts/policy', { ...defaultContactPolicy, minimum: 20 }).expect(200)).body;
  expect(await get()).toMatchObject({ policy: { pricing: 'reward', minimum: 20 } });
  const reference = { messageId: q, revision: 1, partId: 'body', range: { start: 3, end: 7 } };
  const id = (await reader.post('/relations', { relationType: 'INVITE_RESPONSE', targetRefs: [{ reference }], recommendation: 1,
    payload: { inviteeId: author.id, amount: 6, policy, requirement: 'evidence', termsVersion: invitationLimits.version },
  }).expect(201)).body.id;
  await author.post('/contacts/policy', { ...policy, pricing: 'deposit', minimum: 12, waiver: 'interview' }).expect(200);
  const item = await get();
  expect(item).toMatchObject({
    policy: { pricing: 'deposit', minimum: 12, waiver: 'interview' },
    invitation: { id, state: 'funding', amount: 6, policy: { pricing: 'reward', minimum: 20 },
      requirement: 'evidence', fragment: '开放日期' },
  });
  expect(item.invitation).not.toHaveProperty('myContribution');
  expect(item).not.toHaveProperty('blocked');
});

it('pages unique people and their records across hidden windows, binding the cursor to the reader, filter and subject', async () => {
  const app = await createTestApp({ initialGrant: 2500 });
  const a = await register(app, 'reader'), b = await register(app, 'speaker');
  const q = await a.write('测试本版'), other = await a.write('另一条发言');
  const users = [a.id, b.id];
  for (let n = 0; n < 10; n++) {
    const { authentication } = await app.store.transaction(() => createAccount(app.store, {
      name: 'participant' + n, acceptedAgreementVersion: PARTICIPATION_AGREEMENT_VERSION,
    }, '!test-only'));
    const user = authentication.session.user;
    const action = await executeCommand({ user, store: app.store, requestId: randomUUID() }, 'POST', '/relations', {
      relationType: 'AGREE', wager: 1, targetRefs: [{ kind: 'message', messageId: q }],
    });
    expect(action).toHaveProperty('id');
    users.push(user.id);
  }
  const replies = [];
  for (let i = 0; i < 27; i++) {
    const reason = await b.write('第 ' + i + ' 次说明。');
    await vote(b, q, !!(i % 2), reason);
    replies.push(reason);
  }
  const first = (await a.get(path(q)).expect(200)).body;
  expect(first.items).toHaveLength(10);
  expect(first.items[0]).toMatchObject({ person: { id: b.id }, response: { id: replies.at(-1) } });
  const cursor = '&cursor=' + first.nextCursor;
  await b.get(path(q) + cursor).expect(409);
  await a.get(path(other) + cursor).expect(409);
  await a.get(path(q, 'pro') + cursor).expect(409);
  await a.get(path(q, 'responded') + cursor).expect(409);
  await a.get(path(q) + '&cursor=1000').expect(400);
  const last = (await a.get(path(q) + cursor).expect(200)).body;
  expect(last.nextCursor).toBeUndefined();
  expect([...first.items, ...last.items].map(row => row.person.id).sort()).toEqual(users.sort());
  const by = path(q, 'replies&person=' + b.id), history = path(q, 'history&person=' + b.id);
  const start = (await a.get(by).expect(200)).body;
  expect(start.items).toHaveLength(10);
  expect(start.items[0].id).toBe(replies.at(-1));
  await a.get(history + '&cursor=' + start.nextCursor).expect(409);
  await a.get(path(q, 'replies&person=' + a.id) + '&cursor=' + start.nextCursor).expect(409);
  const second = (await a.get(by + '&cursor=' + start.nextCursor).expect(200)).body;
  expect(second.items[0].id).toBe(replies.at(-11));
  const opinions = (await a.get(history).expect(200)).body;
  expect(opinions.items).toHaveLength(10);
  expect(opinions.items[0].current).toBe(true);
  const next = (await a.get(history + '&cursor=' + opinions.nextCursor).expect(200)).body;
  expect(next.items).toHaveLength(10);
  expect(next.items.every((item: {current: boolean}) => !item.current)).toBe(true);
  await app.store.db.prepare('INSERT INTO feed_hidden("userId","messageId") SELECT $1,unnest($2::text[])').run(a.id, replies.slice(1));
  const visible = await a.get(path(q, 'responded')).expect(200);
  expect(visible.body.items).toMatchObject([{ person: { id: b.id }, response: { id: replies[0] } }]);
  expect(visible.text).not.toContain(replies.at(-1));
  expect(visible.body.nextCursor).toBeUndefined();
  expect((await b.get(path(q, 'responded')).expect(200)).body.items[0].response.id).toBe(replies.at(-1));
}, 60000);

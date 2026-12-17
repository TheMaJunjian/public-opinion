import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterEach, expect, it } from 'vitest';
import { PARTICIPATION_AGREEMENT_VERSION, type DiscussionPage, type FeedPage } from '@gonglun/core';
import { cleanupTestDatabases, createTestApp } from './test-database.js';
import { executeBatch, executeCommand } from './ui-commands.js';
import { Mutation } from './db.js';

afterEach(cleanupTestDatabases);

const fingerprint = (batch: { requestId: string }) => ({
  requestId: batch.requestId, digest: createHash('sha256').update(JSON.stringify(batch)).digest('hex'),
});

it('checks only the signed-in author’s exact committed batch without posting or exposing its contents', async () => {
  const { app, store, member } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const batch = { requestId: randomUUID(), commands: [
    { id: randomUUID(), method: 'POST', path: '/messages', body: {
      content: '核对这篇原文', recommendation: 1, expectedRuleVersion: (await store.rules()).version,
    } },
  ] };
  const endpoint = '/api/ui/commands/receipt';
  const check = fingerprint(batch);
  await request(app).get(endpoint).query(check).expect(401);
  await alice.agent.get(endpoint).query({ ...check, digest: 'broken' }).expect(400);
  await alice.agent.get(endpoint).query(check).expect(200, { confirmed: false });
  await executeBatch(store, alice.user, batch);
  const after = await store.account(alice.user.id);
  const sequence = await store.latestSequence();
  await bob.agent.get(endpoint).query(check).expect(200, { confirmed: false });
  await alice.agent.get(endpoint).query({ ...check, digest: '0'.repeat(64) }).expect(200, { confirmed: false });
  await alice.agent.get(endpoint).query({ ...check, requestId: randomUUID() }).expect(200, { confirmed: false });
  for (let i = 0; i < 2; i++) {
    await alice.agent.get(endpoint).query(check).expect('Cache-Control', /no-store/).expect(200, { confirmed: true });
  }
  await alice.stop(check).expect(200, { confirmed: true });
  await alice.stop({ ...check, digest: '0'.repeat(64) }).expect(409);
  await alice.agent.get(endpoint).query(check).expect(200, { confirmed: true });
  expect(await store.account(alice.user.id)).toEqual(after);
  expect(await store.latestSequence()).toBe(sequence);
});

it('stops only an uncommitted request for its owner and rejects a delayed original without any charge', async () => {
  const { app, store, member } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const batch = { requestId: randomUUID(), commands: [
    { id: randomUUID(), method: 'POST', path: '/messages', body: {
      content: '这份不会发出去', recommendation: 1, expectedRuleVersion: (await store.rules()).version,
    } },
  ] };
  const check = fingerprint(batch);
  const receipt = '/api/ui/commands/receipt';
  const before = await store.account(alice.user.id), sequence = await store.latestSequence();
  await request(app).post('/api/ui/commands/stop').send(check).expect(401);
  await alice.agent.post('/api/ui/commands/stop').send(check).expect(403);
  await alice.stop({ ...check, commands: batch.commands }).expect(400);
  await alice.stop(check, randomUUID()).expect(400);
  await alice.agent.get(receipt).query(check).expect(200, { confirmed: false });
  for (let i = 0; i < 2; i++) {
    await alice.stop(check).expect('Cache-Control', /no-store/).expect(200, { confirmed: false, stopped: true });
    await alice.agent.get(receipt).query(check).expect(200, { confirmed: false, stopped: true });
  }
  const different = { ...check, digest: '0'.repeat(64) };
  await alice.stop(different).expect(409);
  await alice.agent.get(receipt).query(different).expect(200, { confirmed: false });
  await bob.agent.get(receipt).query(check).expect(200, { confirmed: false });
  await expect(executeBatch(store, alice.user, batch)).rejects.toMatchObject({ code: 'PUBLICATION_STOPPED' });
  const row = await store.db.prepare('SELECT input,result FROM command_requests WHERE "userId"=$1 AND "requestId"=$2')
    .get(alice.user.id, batch.requestId);
  expect(JSON.stringify(row)).not.toContain(batch.commands[0]!.body.content);
  expect(await store.account(alice.user.id)).toEqual(before);
  expect(await store.latestSequence()).toBe(sequence);
  expect(await store.db.prepare('SELECT 1 FROM messages WHERE id=$1').get(batch.commands[0]!.id)).toBeUndefined();
  // The same account can explicitly publish a revised draft with a fresh identity.
  const revised = { ...batch, requestId: randomUUID(), commands: batch.commands.map(c => ({
    ...c, id: randomUUID(), body: { ...c.body, content: '重新确认过的内容' },
  })) };
  await executeBatch(store, alice.user, revised);
  expect((await store.account(alice.user.id)).available).toBe(before.available - 18);
  await executeBatch(store, bob.user, batch);
  await bob.agent.get(receipt).query(check).expect(200, { confirmed: true });
});

it('resolves a publication racing a stop on another connection to exactly one outcome', async () => {
  const { member, store } = await meeting();
  const alice = await member('alice');
  const other = await createTestApp({ databaseSchema: store.db.schema, moderation: true });
  const before = await store.account(alice.user.id);
  const batch = { requestId: randomUUID(), commands: [
    { id: randomUUID(), method: 'POST', path: '/messages', body: {
      content: '迟到的请求', recommendation: 1, expectedRuleVersion: (await store.rules()).version,
    } },
  ] };
  const check = fingerprint(batch);
  const [stopped, sent] = await Promise.all([
    alice.stop(check).expect(200),
    executeBatch(other.store, alice.user, batch).then(() => 'published', error => error.code),
  ]);
  const published = sent === 'published';
  expect(['published', 'PUBLICATION_STOPPED']).toContain(sent);
  expect(stopped.body).toEqual(published ? { confirmed: true } : { confirmed: false, stopped: true });
  await alice.agent.get('/api/ui/commands/receipt').query(check).expect(200, stopped.body);
  expect((await store.account(alice.user.id)).available).toBe(before.available - (published ? 18 : 0));
});

it('charges exactly the quoted amount once, and rolls back both messages for old rules or stale original revisions', async () => {
  const { member, store, read } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const id = await alice.say('需要确认的提议');
  const before = await store.account(bob.user.id);
  const version = (await store.rules()).version;
  const reply = (revision: number, expectedRuleVersion = version) => {
    const sourceMessageId = randomUUID();
    return { requestId: randomUUID(), commands: [
      { method: 'POST', id: sourceMessageId, path: '/messages', body: { content: '给出理由', recommendation: 1, expectedRuleVersion } },
      { method: 'POST', id: randomUUID(), path: '/relations', body: { relationType: 'REPLY', sourceMessageId, recommendation: 1,
        expectedRuleVersion, targetRefs: [{ kind: 'message', messageId: id, reference: { messageId: id, revision, context: { kind: 'MESSAGE' } } }] } },
    ] };
  };
  const old = reply(1, version + 1);
  await expect(executeBatch(store, bob.user, old)).rejects.toMatchObject({ code: 'RULES_CHANGED' });
  const stale = reply(1);
  await store.transaction(async () => {
    await store.db.prepare(`UPDATE messages SET body=jsonb_set(body::jsonb,'{revision}','2')::text WHERE id=$1`).run(id);
  });
  await expect(executeBatch(store, bob.user, stale)).rejects.toMatchObject({ code: 'DISCUSSION_CHANGED' });
  expect(await store.account(bob.user.id)).toEqual(before);
  expect(await store.db.prepare('SELECT 1 FROM messages WHERE id=$1').get(stale.commands[0]!.id)).toBeUndefined();
  await store.transaction(async () => {
    await store.db.prepare(`UPDATE messages SET body=jsonb_set(body::jsonb,'{revision}','1')::text WHERE id=$1`).run(id);
  });
  const valid = reply(1);
  await executeBatch(store, bob.user, valid);
  await executeBatch(store, bob.user, valid);
  expect((await store.account(bob.user.id)).available).toBe(before.available - 20);
  expect((await read(id)).responses).toHaveLength(1);
});

async function meeting() {
  const app = await createTestApp({ moderation: true });
  const { store } = app;
  async function member(name: string) {
    const agent = request.agent(app);
    const register = await agent.post('/api/register').send({
      acceptedAgreementVersion: PARTICIPATION_AGREEMENT_VERSION, name, password: randomUUID(),
    }).expect(201);
    const user = await store.user(register.body.user.id);
    const send = async (path: string, body: Record<string, unknown>) => {
      const result = await store.transaction(() => executeCommand({ store, user, requestId: randomUUID() }, 'POST', path, body));
      return (result as { id: string }).id;
    };
    return {
      user, agent, send,
      stop: (check: Record<string, unknown>, id = String(check.requestId)) =>
        agent.post('/api/ui/commands/stop').set('x-csrf-token', register.body.csrf).set('x-request-id', id).send(check),
      say: (content: string) => send('/messages', { content, recommendation: 1 }),
      link: (target: string, sourceMessageId: string, relationType = 'REPLY', recap = false) => send('/relations', {
        targetRefs: [{ kind: 'message', messageId: target }], sourceMessageId, relationType,
        payload: recap ? { discussionNote: 'recap' } : {}, recommendation: 1,
      }),
      vote: (target: string, wager: number, quote?: string) => send('/relations', {
        targetRefs: [quote ? { kind: 'text-fragment', messageId: target, text: quote } : { kind: 'message', messageId: target }],
        relationType: wager > 0 ? 'AGREE' : 'DISAGREE', wager: Math.abs(wager),
      }),
      close: async (target: string, dimension: 'TRUTH' | 'VALUE') => {
        const round = await store.db.prepare(`SELECT id FROM rounds WHERE body::jsonb->>'subjectId'=$1
          AND body::jsonb->>'settlementType'=$2 ORDER BY position DESC LIMIT 1`).get(target, dimension);
        await send(`/rounds/${round!.id}/close-and-settle`, {});
      },
      hide: (messageId: string) => agent.post('/api/ui/feed/hidden').set('x-csrf-token', register.body.csrf)
        .send({ messageId, hidden: true }).expect(200),
    };
  }
  const read = async (id: string, cursor?: string): Promise<DiscussionPage> =>
    (await request(app).get('/api/ui/discussion').query({ id, limit: 2, cursor }).expect(200)).body;
  return { app, store, member, read };
}

it('finds literal text beyond a preview and links a reply to its real author and parent without recording a read', async () => {
  const { app, store, member } = await meeting();
  const alice = await member('Alice'), bob = await member('Bob');
  const parent = await alice.say('按月统计，还是按季度统计？');
  const body = '🌿'.repeat(255) + '试行[Q1]+  \n10%_A，期末复盘。' + '后续'.repeat(150);
  const reply = await bob.say('先看样本量\n' + body);
  await bob.link(parent, reply, 'REFERENCE');
  await bob.say('试行Q111 10%XA');
  const before = await store.latestSequence();
  const search = (query: string, field = 'text') => request(app).post('/api/ui/discussion-search')
    .send({ query, field }).expect('Cache-Control', 'private, no-store').expect(200);
  const result = await search('  [q1]+ 10%_a  ');
  expect(result.body.items).toHaveLength(1);
  const hit = result.body.items[0];
  expect(hit).toMatchObject({ id: reply, revision: 1, author: { username: 'Bob' },
    inReplyTo: { relation: 'reference', message: { id: parent, author: { username: 'Alice' } } },
    match: { field: 'body', start: body.indexOf('['), text: '[Q1]+ 10%_A' } });
  expect(body.slice(hit.match.start, hit.match.end)).toBe('[Q1]+  \n10%_A');
  expect(hit.match.after).toContain('期末复盘。');
  expect(hit.match.before.length + hit.match.after.length).toBeLessThanOrEqual(96);
  expect(result.text).not.toContain('后续'.repeat(100));
  expect(result.text).not.toMatch(/"parts"|"content"|"signature"|"spending"|�/);
  expect((await search('样本')).body.items[0].match).toMatchObject({ field: 'title', start: 2, end: 4 });
  expect((await search('LIC', 'author')).body.items).toMatchObject([{ id: parent, match: { field: 'author', text: 'lic' } }]);
  expect((await search('Alice')).body.items).toEqual([]);
  expect((await search(reply)).body.items).toEqual([]);
  expect(await store.latestSequence()).toBe(before);
});

it('continues through a window of long posts with the same sequence and finds a match past a split emoji', async () => {
  const { app, store, member } = await meeting();
  const { user } = await member('mika');
  await store.transaction(async () => {
    const tx = new Mutation(store);
    for (let i = 0; i <= 60; i++) {
      const text = '文'.repeat(419) + '🌿' + (i ? '临时记录' : '早春的变化');
      await tx.create(user.id, [{ type: 'text', id: 'body', text }], undefined, 'note-' + String(i).padStart(2, '0'));
    }
    await tx.commit();
  });
  const url = '/api/ui/discussion-search', query = '早春';
  const window = (await request(app).post(url).send({ query }).expect(200)).body;
  expect(window.items).toEqual([]);
  expect(window.nextCursor).toBeTruthy();
  expect(Buffer.from(window.nextCursor, 'base64url').toString('utf8')).not.toContain('note-');
  const next = (await request(app).post(url).send({ query, cursor: window.nextCursor }).expect(200)).body;
  expect(next.items).toMatchObject([{ id: 'note-00', match: { field: 'body', start: 421, end: 423 } }]);
  expect(next.items[0].match.before).toContain('🌿');
  expect(next.nextCursor).toBeNull();
});

it('rechecks publication and personal visibility for search, including retained matches and reply context', async () => {
  const { app, store, member } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const parent = await alice.say('北区规划的上文');
  const reply = await alice.say('北区规划的回应');
  await alice.link(parent, reply);
  const own = await alice.say('北区规划未通过的消息');
  const url = '/api/ui/discussion-search', query = '北区规划';
  const results = await bob.agent.post(url).send({ query }).expect(200);
  expect(results.body.items).toHaveLength(3);
  await bob.hide(parent);
  await store.transaction(async () => {
    await store.db.prepare("UPDATE moderation_cases SET status='rejected' WHERE \"messageId\"=$1").run(own);
  });
  for (const retain of [undefined, [parent, reply, own]]) {
    expect((await bob.agent.post(url).send({ query, retain }).expect(200)).body.items).toEqual([]);
  }
  for (const client of [request(app), alice.agent]) {
    const result = await client.post(url).send({ query: 'alice', field: 'author' }).expect(200);
    expect(result.body.items).toHaveLength(2);
    expect(result.text).not.toContain(own);
    expect(result.text).not.toContain('未通过');
  }
});

it('keeps a search cursor bound to the viewer and question, ignoring newer posts and rejecting invalid searches', async () => {
  const { app, member } = await meeting();
  const alice = await member('alice');
  const first = await alice.say('查找这段话一'), last = await alice.say('查找这段话二');
  const url = '/api/ui/discussion-search', query = '查找这段话';
  const page = (await request(app).post(url).send({ query, limit: 1 }).expect(200)).body;
  expect(page.items).toMatchObject([{ id: last }]);
  const cursor = page.nextCursor;
  expect(cursor).toBeTruthy();
  await alice.say('查找这段话三');
  const next = (await request(app).post(url).send({ query, cursor }).expect(200)).body;
  expect(next).toMatchObject({ items: [{ id: first }], nextCursor: null });
  await alice.agent.post(url).send({ query, cursor }).expect(409);
  await request(app).post(url).send({ query: '另一段话', cursor }).expect(409);
  for (const invalid of [{ query: '  ' }, { query: '长'.repeat(81) }, { field: 'raw' }, { limit: 31 },
    { retain: [first], cursor }, { userId: alice.user.id }, { retain: Array(31).fill(first) }, { retain: ['invalid\0id'] }]) {
    await request(app).post(url).send({ query, ...invalid }).expect(400);
  }
});

it('distinguishes a public invitation from an author-only reading of a restricted discussion', async () => {
  const { app, member, store, read } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const id = await alice.say('下次会议在哪开？\n可以考虑图书馆。');
  const own = async () => (await alice.agent.get('/api/ui/discussion').query({ id })
    .expect('Cache-Control', /no-store/).expect(200)).body;
  expect(await own()).toMatchObject({ publiclyReadable: true });
  expect(await read(id)).not.toHaveProperty('publiclyReadable');
  expect((await bob.agent.get('/api/ui/discussion').query({ id }).expect(200)).body).not.toHaveProperty('publiclyReadable');
  await store.transaction(async () => {
    await store.db.prepare("UPDATE moderation_cases SET status='rejected' WHERE \"messageId\"=$1").run(id);
  });
  await request(app).get('/api/ui/discussion').query({ id }).expect(404);
  expect(await own()).toMatchObject({ message: { id }, publiclyReadable: false });
});

it('checks the viewer’s current follow decision before charging, even for concurrent confirmations and retries', async () => {
  const { member, store, read } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const id = await alice.say('观测四周再复盘');
  const before = await store.account(bob.user.id);
  const expectedRuleVersion = (await store.rules()).version;
  const confirm = (expectedFollowState: 'none' | 'direct') => ({ requestId: randomUUID(), commands: [
    { method: 'POST', path: '/relations', id: randomUUID(), body: {
      expectedRuleVersion, expectedFollowState, relationType: 'ATTENTION', recommendation: 1,
      targetRefs: [{ kind: 'message', messageId: id, reference: { messageId: id, revision: 1, context: { kind: 'MESSAGE' } } }],
      payload: { subType: expectedFollowState === 'none' ? 'YES' : 'NO' },
    } },
  ] });
  const personal = async () => (await bob.agent.get('/api/ui/discussion').query({ id }).expect(200)).body;
  const feed = async (): Promise<FeedPage> => (await bob.agent.get('/api/ui/feed?mode=following').expect(200)).body;
  const tabs = [confirm('none'), confirm('none')];
  const results = await Promise.allSettled(tabs.map(request => executeBatch(store, bob.user, request)));
  expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(row => row.status === 'rejected')).toMatchObject({ reason: { code: 'FOLLOW_CHANGED' } });
  await executeBatch(store, bob.user, tabs[results.findIndex(row => row.status === 'fulfilled')]);
  expect((await store.account(bob.user.id)).available).toBe(before.available - 2);
  expect((await personal()).followState).toBe('direct');
  expect((await read(id)).value).toMatchObject({ pro: { points: 2 }, con: { points: 0 } });
  expect(await read(id)).not.toHaveProperty('followState');
  expect((await alice.agent.get('/api/ui/discussion').query({ id })).body.followState).toBe('none');
  expect((await feed()).items.map(item => item.id)).toEqual([id]);
  await executeBatch(store, bob.user, confirm('direct'));
  await expect(executeBatch(store, bob.user, confirm('direct'))).rejects.toMatchObject({ code: 'FOLLOW_CHANGED' });
  expect((await store.account(bob.user.id)).available).toBe(before.available - 4);
  expect((await personal()).followState).toBe('none');
  expect((await read(id)).value).toMatchObject({ pro: { points: 2 }, con: { points: 1 } });
  expect((await read(id)).stance).toBeNull();
  expect((await feed()).items).toEqual([]);
});

it('resolves a reply notification to its actual visible text while leaving its recorded relation and seen state intact', async () => {
  const { member, store } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const id = await alice.say('周末能否开门？');
  const answer = await bob.say('我能在周六上午值班。');
  const edge = await bob.link(id, answer);
  const notices = async () => (await alice.agent.get('/api/ui/notifications?category=direct').expect(200)).body.items;
  const before = await store.db.prepare('SELECT * FROM notifications WHERE "userId"=$1').all(alice.user.id);
  const item = (await notices()).find((row: { sourceId: string }) => row.sourceId === edge);
  expect(item).toMatchObject({ targetId: id, seenAt: null, excerpt: '我能在周六上午值班。',
    excerptReference: { messageId: answer, revision: 1 }, discussionReply: { id: answer, revision: 1, targetRevision: 1 } });
  const article = await alice.agent.get('/api/ui/discussion').query({ id: answer }).expect(200);
  expect(article.body.inReplyTo).toMatchObject({ relationId: edge, relationRevision: 1, message: { id, revision: 1 } });
  expect(await store.db.prepare('SELECT * FROM notifications WHERE "userId"=$1').all(alice.user.id)).toEqual(before);
  await alice.hide(answer);
  expect(JSON.stringify(await notices())).not.toMatch(/我能在周六|discussionReply/);
  await store.transaction(async () => {
    await store.db.prepare('DELETE FROM feed_hidden WHERE "messageId"=$1').run(answer);
    await store.db.prepare("UPDATE moderation_cases SET status='rejected' WHERE \"messageId\"=$1").run(answer);
  });
  expect(JSON.stringify(await notices())).not.toMatch(/我能在周六|discussionReply/);
});

it('keeps an unauthored link or a restricted parent out of reader shortcuts', async () => {
  const { member, store } = await meeting();
  const alice = await member('alice'), bob = await member('bob'), chris = await member('chris');
  const question = await alice.say('哪天开门？');
  const answer = await bob.say('周六开门');
  const borrowed = await chris.say('周日闭馆');
  const valid = await bob.link(question, answer);
  const unrelated = await bob.link(question, borrowed);
  const list = async () => (await alice.agent.get('/api/ui/notifications?category=direct').expect(200)).body.items as
    { sourceId: string; discussionReply?: unknown }[];
  const first = await list();
  expect(first.find(row => row.sourceId === valid)?.discussionReply).toMatchObject({ id: answer });
  expect(first.find(row => row.sourceId === unrelated)).toBeDefined();
  expect(first.find(row => row.sourceId === unrelated)).not.toHaveProperty('discussionReply');
  await alice.hide(question);
  expect((await list()).some(row => row.discussionReply)).toBe(false);
  await store.transaction(async () => {
    await store.db.prepare('DELETE FROM feed_hidden WHERE "messageId"=$1').run(question);
    await store.db.prepare("UPDATE moderation_cases SET status='rejected' WHERE \"messageId\"=$1").run(question);
  });
  expect((await list()).some(row => row.discussionReply)).toBe(false);
});

it('can reply to a message with an emoji straddling the notification excerpt limit', async () => {
  const { member } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const id = await alice.say('甲'.repeat(179) + '📖书单');
  const response = await bob.say('乙'.repeat(179) + '📖补充书单');
  await bob.link(id, response);
  const { items } = (await alice.agent.get('/api/ui/notifications?category=direct').expect(200)).body;
  expect(items).toMatchObject([{ targetExcerpt: '甲'.repeat(179), excerpt: '乙'.repeat(179), discussionReply: { id: response } }]);
});

it('never routes a fragment, superseded relationship or different parent through a reply shortcut', async () => {
  const { member, store } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const first = await alice.say('第一组的时间安排');
  const other = await alice.say('第二组的时间安排');
  const text = await bob.say('建议换到周三');
  await bob.link(first, text);
  const second = await bob.link(other, text);
  const partial = await bob.send('/relations', { relationType: 'REPLY', sourceMessageId: text,
    targetRefs: [{ kind: 'text-fragment', messageId: first, text: '时间安排' }], recommendation: 1 });
  const records = async () => (await alice.agent.get('/api/ui/notifications').expect(200)).body.items as
    { id: number; sourceId: string; discussionReply?: unknown }[];
  const items = await records();
  expect(items.filter(row => row.discussionReply)).toHaveLength(1);
  for (const sourceId of [partial, second]) {
    const item = items.find(row => row.sourceId === sourceId);
    expect(item).toBeDefined();
    expect(item).not.toHaveProperty('discussionReply');
  }
  await store.transaction(async () => {
    await store.db.prepare(`UPDATE notifications SET body=jsonb_set(body,'{sourceRevision}','2') WHERE "userId"=$1`).run(alice.user.id);
  });
  expect((await records()).some(row => row.discussionReply)).toBe(false);
});

it('pages only the signed-in writer’s public texts, with readable context and responses, for free', async () => {
  const { app, member, store } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const own = await alice.say('周末是否开放阅览室？');
  const parent = await bob.say('图书角要搬家吗？');
  const mine = await alice.say('建议保留在一楼');
  await alice.link(parent, mine);
  await alice.vote(parent, 1);
  const answer = await bob.say('我可以值班');
  await bob.link(own, answer);
  const endpoint = '/api/ui/feed';
  const query = { mode: 'mine', limit: 1 };
  await request(app).get(endpoint).query(query).expect(401);
  await request(app).get('/api/ui/public-feed').query(query).expect(400);
  await alice.agent.get(endpoint).query({ ...query, authorId: bob.user.id }).expect(400);
  const credit = await store.account(alice.user.id);
  const sequence = await store.latestSequence();
  const first: FeedPage = (await alice.agent.get(endpoint).query(query).expect('Cache-Control', /private, no-store/).expect(200)).body;
  expect(first.mode).toBe('mine');
  expect(first.items).toMatchObject([{ id: mine, inReplyTo: { message: { id: parent }, relation: 'reply' }, updates: [] }]);
  expect(first.nextCursor).toBeTruthy();
  expect(await store.account(alice.user.id)).toEqual(credit);
  expect(await store.latestSequence()).toBe(sequence);
  const cursor = first.nextCursor;
  await bob.agent.get(endpoint).query({ ...query, cursor }).expect(400);
  await alice.agent.get(endpoint).query({ mode: 'latest', cursor }).expect(400);
  const added = await alice.say('新问题');
  const second: FeedPage = (await alice.agent.get(endpoint).query({ ...query, cursor }).expect(200)).body;
  expect(second.items).toMatchObject([{ id: own, updates: [{ id: answer, relation: 'reply' }] }]);
  expect(second.nextCursor).toBeNull();
  const refreshed: FeedPage = (await alice.agent.post(endpoint + '/refresh')
    .send({ mode: 'mine', limit: 20, retain: [parent, answer, mine] }).expect(200)).body;
  expect(refreshed.items.map(row => row.id)).toEqual([added, mine, own]);
  expect(refreshed.items.every(row => row.author.id === alice.user.id)).toBe(true);
  const other: FeedPage = (await bob.agent.get(endpoint).query({ mode: 'mine' }).expect(200)).body;
  expect(other.items.map(row => row.id)).toEqual([answer, parent]);
});

it('keeps received replies on the writer’s card after a series of author updates', async () => {
  const { member, read } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const topic = await alice.say('周末谁能来帮忙？');
  const saturday = await bob.say('周六下午可以'), sunday = await bob.say('周日上午也行');
  await bob.link(topic, saturday);
  await bob.link(topic, sunday);
  const notes: string[] = [];
  for (let i = 0; i < 6; i++) {
    const note = await alice.say(`第${i + 1}次进展`);
    await alice.link(topic, note, 'REPLY', i === 5);
    notes.unshift(note);
  }
  const page: FeedPage = (await alice.agent.get('/api/ui/feed').query({ mode: 'mine' }).expect(200)).body;
  expect(page.items.map(item => item.id)).toEqual([...notes, topic]);
  expect(page.items.at(-1)?.updates.map(item => item.id)).toEqual([sunday, saturday]);
  const article = await read(topic);
  expect(article.responses.map(item => item.id)).toEqual(notes.slice(0, 2));
  expect(article.latestRecap?.id).toBe(notes[0]);
  await alice.hide(sunday);
  const refresh: FeedPage = (await alice.agent.post('/api/ui/feed/refresh').send({ mode: 'mine',
    retain: page.items.map(item => item.id), versions: page.items.map(item => item.version) }).expect(200)).body;
  expect(refresh.items).toMatchObject([{ id: topic, updates: [{ id: saturday }] }]);
});

it('removes restricted and reduced cards, contexts and recent responses from a writer’s live window', async () => {
  const { member, store } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const topic = await alice.say('请谈谈你的看法');
  const note = await alice.say('我补充一句');
  await alice.link(topic, note);
  const other = await bob.say('另一篇讨论');
  const response = await alice.say('另一个答复');
  await alice.link(other, response);
  const answer = await bob.say('真实的回应');
  await bob.link(topic, answer);
  const first: FeedPage = (await alice.agent.get('/api/ui/feed?mode=mine').expect(200)).body;
  expect(first.items).toMatchObject([{ id: response }, { id: note }, { id: topic, updates: [{ id: answer }] }]);
  const refresh = async (): Promise<FeedPage> => (await alice.agent.post('/api/ui/feed/refresh').send({
    mode: 'mine', retain: first.items.map(item => item.id), versions: first.items.map(item => item.version),
  }).expect(200)).body;
  expect(await refresh()).toMatchObject({ unchanged: true, items: [] });
  await alice.hide(other);
  await store.transaction(async () => {
    await store.db.prepare("UPDATE moderation_cases SET status='rejected' WHERE \"messageId\"=ANY($1::text[])").run([note, answer]);
  });
  const next = await refresh();
  expect(next.order).toEqual([topic]);
  expect(next.items).toMatchObject([{ id: topic, updates: [] }]);
  expect(JSON.stringify(next)).not.toMatch(/我补充一句|另一篇讨论|另一个答复|真实的回应/);
  await alice.hide(topic);
  expect((await refresh()).order).toEqual([]);
});

it('refreshes followed cards with visible direct replies and drops hidden and rejected previews', async () => {
  const { member, store } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const id = await alice.say('本周安排');
  await bob.send('/relations', { relationType: 'ATTENTION', recommendation: 1,
    targetRefs: [{ kind: 'message', messageId: id }], payload: { subType: 'YES' } });
  const card = async () => ((await bob.agent.get('/api/ui/feed?mode=following').expect(200)).body as FeedPage).items[0]!;
  const initial = await card();
  const recap = await alice.say('先试一周');
  await alice.link(id, recap, 'REPLY', true);
  const reply = await alice.say('周末见');
  await alice.link(id, reply);
  const hidden = await alice.say('用户选择隐藏的回应');
  await alice.link(id, hidden);
  await bob.hide(hidden);
  const latest = await card();
  expect(latest.version).not.toBe(initial.version);
  expect(latest.updates).toMatchObject([{ id: reply, relation: 'reply' }, { id: recap, relation: 'recap' }]);
  await store.transaction(async () => {
    await store.db.prepare("UPDATE moderation_cases SET status='rejected' WHERE \"messageId\"=$1").run(reply);
  });
  expect((await card()).updates.map(update => update.id)).toEqual([recap]);
  await bob.hide(recap);
  expect((await card()).updates).toHaveLength(0);
});

it('ranks followed cards by visible activity and rechecks later pages before exposing previews', async () => {
  const { member } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const old = await alice.say('原先的讨论'), recent = await alice.say('今天的讨论');
  for (const messageId of [old, recent]) {
    await bob.send('/relations', { relationType: 'ATTENTION', recommendation: 1,
      targetRefs: [{ kind: 'message', messageId }], payload: { subType: 'YES' } });
  }
  const feed = async (cursor?: string): Promise<FeedPage> =>
    (await bob.agent.get('/api/ui/feed').query({ mode: 'following', limit: 1, cursor }).expect(200)).body;
  const first = await feed();
  expect(first.items[0]?.id).toBe(recent);
  const id = await alice.say('今天的追问');
  await alice.link(old, id);
  expect((await feed()).items[0]).toMatchObject({ id: old, updates: [{ id }] });
  expect((await feed(first.nextCursor!)).items[0]).toMatchObject({ id: old, updates: [{ id }] });
  await bob.hide(id);
  expect((await feed()).items[0]?.id).toBe(recent);
  expect((await feed(first.nextCursor!)).items[0]).toMatchObject({ id: old, updates: [] });
});

it('lets a visitor read just public messages, navigate a thread and page through real links without creating any state', async () => {
  const { app, store, member, read } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const content = '试行四周？\n' + '详细说明'.repeat(140);
  const parent = await alice.say(content);
  const replies = [await bob.say('理由一'), await bob.say('来源二'), await alice.say('先试行，月底复盘')];
  await bob.link(parent, replies[0]!);
  await bob.link(parent, replies[1]!, 'REFERENCE');
  await alice.link(parent, replies[2]!, 'REPLY', true);
  const before = await store.latestSequence();
  const home = await request(app).get('/api/ui/public-feed').expect(200);
  expect(home.headers['cache-control']).toBe('private, no-store');
  const feed = home.body as FeedPage;
  expect(feed.mode).toBe('latest');
  expect(feed.items.filter(item => item.inReplyTo?.message.id === parent)).toHaveLength(3);
  expect(feed.items.every(item => !('parts' in item) && !('content' in item) && item.excerpt.length <= 420)).toBe(true);
  expect(JSON.stringify(feed)).not.toMatch(/csrf|personalStates|spending|ledger|signature/);
  const first = await read(parent);
  expect(first.message.content).toBe(content);
  expect(first.responses.map(row => row.relation)).toEqual(['recap', 'reference']);
  expect(first.nextCursor).toBeTruthy();
  const last = await read(parent, first.nextCursor!);
  expect(last.responses.map(row => row.id)).toEqual([replies[0]]);
  expect(last.nextCursor).toBeNull();
  expect((await read(replies[0]!)).inReplyTo?.message.id).toBe(parent);
  await request(app).get('/api/ui/discussion').query({ id: replies[0], cursor: first.nextCursor }).expect(409);
  await request(app).get('/api/ui/discussion').query({ id: parent, cursor: 'broken' }).expect(400);
  await request(app).get('/api/ui/public-feed?mode=following').expect(400);
  await request(app).get('/api/ui/discussion').query({ id: parent, limit: '9999' }).expect(400);
  await request(app).get('/api/ui/feed').expect(401);
  expect(await store.latestSequence()).toBe(before);
});

it('finds older reasons, references and the latest visible author recap beyond a page of plain replies', async () => {
  const { app, member, read } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const id = await alice.say('是否先试行？');
  const first = await alice.say('先试行两周');
  await alice.link(id, first, 'REPLY', true);
  const latest = await alice.say('改为试行四周，月底再议');
  await alice.link(id, latest, 'REPLY', true);
  const reason = async (text: string, relationType: 'AGREE' | 'DISAGREE') => {
    const sourceMessageId = await bob.say(text);
    await bob.send('/relations', { relationType, wager: 2, sourceMessageId, targetRefs: [{ kind: 'message', messageId: id }] });
    return sourceMessageId;
  };
  const yes = await reason('赞成的理由', 'AGREE');
  const no = await reason('反对的理由', 'DISAGREE');
  const evidence = await bob.say('补充原始记录');
  await bob.link(id, evidence, 'REFERENCE');
  const note = await bob.say('更正出处');
  await bob.link(id, note, 'ANNOTATION');
  await bob.link(id, await bob.say('我也能写自己的看法'), 'REPLY', true);
  await bob.link(id, await bob.say('普通回复'));
  const initial = await read(id);
  expect(initial.responses.map(row => row.relation)).toEqual(['reply', 'reply']);
  expect(initial.latestRecap?.id).toBe(latest);
  const by = async (filter: string, cursor?: string): Promise<DiscussionPage> =>
    (await request(app).get('/api/ui/discussion').query({ id, limit: 1, filter, cursor }).expect(200)).body;
  const agrees = await by('agree');
  expect(agrees.responses.map(row => row.id)).toEqual([yes]);
  expect(agrees.nextCursor).toBeNull();
  expect((await by('disagree')).responses.map(row => row.id)).toEqual([no]);
  const references = await by('evidence');
  expect(references.responses.map(row => row.id)).toEqual([note]);
  expect((await by('evidence', references.nextCursor!)).responses.map(row => row.id)).toEqual([evidence]);
  const recaps = await by('recap');
  expect(recaps.responses.map(row => row.id)).toEqual([latest]);
  expect((await by('recap', recaps.nextCursor!)).responses.map(row => row.id)).toEqual([first]);
  await request(app).get('/api/ui/discussion').query({ id, filter: 'recap', cursor: references.nextCursor }).expect(409);
  await request(app).get('/api/ui/discussion').query({ id, filter: 'unsupported' }).expect(400);
  await bob.hide(latest);
  const personalized = await bob.agent.get('/api/ui/discussion').query({ id, limit: 1 }).expect(200);
  expect(personalized.body.latestRecap.id).toBe(first);
  expect(personalized.text).not.toContain(latest);
});

it('quotes only the current public discussion terms without an extra rule request', async () => {
  const { member, read, store } = await meeting();
  const alice = await member('alice');
  const id = await alice.say('规则切换后显示新的费用');
  const rules = await store.rules();
  const before = await read(id);
  expect(before.terms).toEqual({ version: rules.version, protocolFee: 1, settlementDelayMs: rules.settlementDelayMs,
    moderation: { enabled: true, fee: 6, deposit: 10 } });
  await store.transaction(async () => store.set('rules', { ...rules, version: rules.version + 1, protocolFee: 3,
    moderation: { ...rules.moderation!, enabled: false }, settlementDelayMs: 45_000 }));
  expect((await read(id)).terms).toEqual({ version: rules.version + 1, protocolFee: 3, settlementDelayMs: 45_000,
    moderation: { enabled: false, fee: 6, deposit: 10 } });
});

it('isolates each reader’s own cumulative stakes, paid amounts and reversals by contract, including a losing round', async () => {
  const { member, read, store } = await meeting();
  const alice = await member('alice'), bob = await member('bob'), carol = await member('carol');
  const id = await alice.say('我们应不应该试行一个月？');
  const as = async (who: typeof alice): Promise<DiscussionPage> =>
    (await who.agent.get('/api/ui/discussion').query({ id }).expect(200)).body;
  await bob.vote(id, 3);
  await carol.vote(id, -2);
  const guest = await read(id);
  expect(guest.stance).not.toHaveProperty('mine');
  expect(guest.value).not.toHaveProperty('mine');
  expect((await as(alice)).stance).not.toHaveProperty('mine');
  expect((await as(alice)).value?.mine).toEqual({ pro: 1, con: 0, currentStake: 1 });
  const open = await as(bob);
  expect(open.stance?.mine).toEqual({ pro: 3, con: 0, currentStake: 3 });
  expect(open.value).not.toHaveProperty('mine');
  const before = await store.account(bob.user.id);
  await alice.close(id, 'TRUTH');
  const paid = await as(bob);
  expect(paid.stance).toMatchObject({ status: 'settled', result: 'pro', mine: { payout: 5 } });
  expect((await as(carol)).stance?.mine?.payout).toBe(0);
  expect((await store.account(bob.user.id)).available).toBe(before.available + 5);
  await carol.vote(id, -3);
  expect((await as(bob)).stance).toMatchObject({ status: 'open', hasPreviousRound: true,
    mine: { pro: 3, con: 0, currentStake: 0, priorPayout: 5 } });
  expect((await as(bob)).stance?.mine).not.toHaveProperty('payout');
  await alice.close(id, 'TRUTH');
  const reversed = await as(bob);
  expect(reversed.stance).toMatchObject({ result: 'con', mine: { currentStake: 0, payout: 0, priorPayout: 5 } });
  expect((await store.account(bob.user.id)).available).toBe(before.available);
  expect((await as(carol)).stance?.mine).toEqual({ pro: 0, con: 5, currentStake: 3, priorPayout: 0, payout: 8 });
  await alice.close(id, 'VALUE');
  expect((await as(alice)).value?.mine).toEqual({ pro: 1, con: 0, currentStake: 1, payout: 1 });
  expect((await as(alice)).stance).not.toHaveProperty('mine');
  expect(JSON.stringify(await read(id))).not.toMatch(/"mine"|priorPayout|currentStake|distributionId|betIds/);
  expect((await bob.agent.get('/api/ui/public-feed').expect(200)).text).not.toMatch(/"mine"|priorPayout|currentStake/);
});

it('does not turn an incomplete historical distribution into a personal payout of zero', async () => {
  const { member, store } = await meeting();
  const alice = await member('alice');
  const id = await alice.say('缺失分配记录');
  await alice.close(id, 'VALUE');
  const mine = async () => (await alice.agent.get('/api/ui/discussion').query({ id }).expect(200)).body.value.mine;
  expect(await mine()).toHaveProperty('payout', 1);
  for (const content of [null, '[]', 'null', '[{"amount":1}]', '[{"userId":"other","amount":2}]']) {
    await store.transaction(async () => {
      await store.db.prepare(`UPDATE rounds SET body=CASE WHEN $2::text IS NULL
        THEN (body::jsonb-'payouts')::text ELSE jsonb_set(body::jsonb,'{payouts}',$2::text::jsonb)::text END
        WHERE body::jsonb->>'subjectId'=$1 AND body::jsonb->>'settlementType'='VALUE'`).run(id, content);
    });
    expect(await mine()).toEqual({ pro: 1, con: 0, currentStake: 1 });
  }
});

it('matches all three free rehearsal paths to two rounds of actual distributions and protocol charges', async () => {
  const { member, store } = await meeting();
  const author = await member('zhou'), chen = await member('chen'), lin = await member('lin');
  const yu = await member('yu'), qi = await member('qi'), me = await member('me');
  for (const [vote, first, result] of [[6, 11, 'pro'], [-6, 9, 'con'], [5, 5, 'tie']] as const) {
    const id = await author.say('周五下午要不要取消组内例会？');
    const receipt = async () => (await me.agent.get('/api/ui/discussion').query({ id }).expect(200)).body.stance;
    const available = async () => (await store.account(me.user.id)).available;
    await chen.vote(id, 4); await lin.vote(id, 3); await yu.vote(id, 3); await qi.vote(id, -15);
    const before = await available();
    await me.vote(id, vote);
    const paid = before - Math.abs(vote) - 1;
    expect(await available()).toBe(paid);
    await author.close(id, 'TRUTH');
    expect(await receipt()).toMatchObject({ status: 'settled', result, mine: { payout: first, currentStake: Math.abs(vote) } });
    expect(await available()).toBe(paid + first);
    await author.vote(id, vote > 0 ? -12 : 12);
    await author.close(id, 'TRUTH');
    expect(await receipt()).toMatchObject({ status: 'settled', result: vote > 0 ? 'con' : 'pro',
      mine: { currentStake: 0, payout: 0, priorPayout: first } });
    expect(await available()).toBe(paid);
  }
});

it('keeps both sides of my position without expanding either public list beyond the first twelve', async () => {
  const { member, store, read } = await meeting();
  const alice = await member('alice');
  const id = await alice.say('排名靠后的投入');
  await alice.vote(id, 1);
  await alice.vote(id, -2);
  // Exercise both cutoffs without creating two dozen signing sessions.
  await store.transaction(async () => {
    await store.db.prepare(`INSERT INTO bets (id,"roundId","targetKey","userId","messageId",side,amount)
      SELECT b.id || n, b."roundId",b."targetKey",'other-' || n,b."messageId" || n,b.side,3
      FROM bets b CROSS JOIN generate_series(1,12) AS n WHERE b."userId"=$1 AND b."roundId" IN
      (SELECT "roundId" FROM stake_positions WHERE "subjectId"=$2 AND "settlementType"='TRUTH')`).run(alice.user.id, id);
  });
  const guest = (await read(id)).stance!;
  const response = await alice.agent.get('/api/ui/discussion').query({ id }).expect(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  expect(response.body.stance).toEqual({ ...guest, mine: { pro: 1, con: 2, currentStake: 3 } });
  expect(guest.people).toBe(13);
  for (const side of [guest.pro, guest.con]) {
    expect(side.contributors).toHaveLength(12);
    expect(side.contributors.some(person => person.username === 'alice')).toBe(false);
  }
});

it('counts an account once per side and overall, keeps value separate and excludes fragment investments', async () => {
  const { app, member, read } = await meeting();
  const alice = await member('alice'), bob = await member('bob'), carol = await member('carol');
  const parent = await alice.say('我们应该试行这项安排。');
  await bob.vote(parent, 3); await bob.vote(parent, 2);
  await alice.vote(parent, 5); await carol.vote(parent, -15);
  await carol.vote(parent, 30, '试行');
  const { stance, value } = await read(parent);
  expect(stance).toMatchObject({ status: 'open', result: null, people: 3, pro: { people: 2, points: 10 }, con: { people: 1, points: 15 } });
  expect(stance?.pro.contributors).toContainEqual({ id: bob.user.id, username: 'bob', points: 5 });
  expect(value).toMatchObject({ pro: { people: 1, points: 1 }, con: { people: 0, points: 0 } });
  const home = await request(app).get('/api/ui/public-feed').expect(200);
  expect(home.body.items[0].stance).toEqual({ status: 'open', result: null, pro: { people: 2, points: 10 }, con: { people: 1, points: 15 } });
  await bob.vote(parent, -1);
  expect((await read(parent)).stance).toMatchObject({ people: 3, pro: { people: 2, points: 10 }, con: { people: 2, points: 16 } });
});

it('does not let a third party reparent a message, impersonate the author or reveal hidden and rejected content', async () => {
  const { app, store, member, read } = await meeting();
  const alice = await member('alice'), bob = await member('bob');
  const parent = await alice.say('不应泄露的原文'), other = await alice.say('另一篇独立讨论');
  const response = await bob.say('一条回复');
  await bob.link(parent, response, 'REPLY', true);
  await bob.link(parent, other);
  expect((await read(other)).inReplyTo).toBeUndefined();
  expect((await read(parent)).responses.map(row => row.relation)).toEqual(['reply']);
  await alice.hide(response);
  const hidden = await alice.agent.get('/api/ui/discussion').query({ id: parent }).expect(200);
  expect(hidden.body.responses).toEqual([]);
  expect((await read(parent)).responses).toHaveLength(1);
  await bob.hide(parent);
  const personalized = await bob.agent.get('/api/ui/feed').expect(200);
  expect(personalized.text).not.toContain(parent);
  expect(personalized.text).not.toContain(response);
  expect(personalized.text).toContain(other);
  const direct = await bob.agent.get('/api/ui/discussion').query({ id: parent }).expect(200);
  expect(direct.body.message.id).toBe(parent);
  expect(direct.body.feedReduction).toBe('self');
  const child = await bob.agent.get('/api/ui/discussion').query({ id: response }).expect(200);
  expect(child.body.feedReduction).toBe('context');
  expect(child.text).not.toContain(parent);
  expect(await read(response)).not.toHaveProperty('feedReduction');
  await store.transaction(async () => {
    await store.db.prepare("UPDATE moderation_cases SET status='rejected' WHERE \"messageId\"=$1").run(parent);
  });
  await request(app).get('/api/ui/discussion').query({ id: parent }).expect(404);
  await bob.agent.get('/api/ui/discussion').query({ id: parent }).expect(404);
  expect((await read(response)).inReplyTo).toBeUndefined();
  for (const client of [request(app), alice.agent]) {
    const home = await client.get('/api/ui/public-feed').expect(200);
    expect(home.text).not.toContain('不应泄露的原文');
    expect(home.text).not.toContain(parent);
  }
  const personal = await bob.agent.get('/api/ui/feed').expect(200);
  expect(personal.text).not.toContain(parent);
});

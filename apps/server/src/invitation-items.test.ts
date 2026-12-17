import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  bindRoles, defaultContactPolicy, depositRetentionLabel, invitationItemSlice, invitationLimits, relations, resolveReference,
  type ContactPolicy, type InvitationView, type Reference,
} from '@gonglun/core';
import { register } from './test-discussion-user.js';
import { createTestApp, cleanupTestDatabases } from './test-database.js';

type Member = Awaited<ReturnType<typeof register>>;
const whole = (messageId: string) => ({ messageId, revision: 1 });
const fragment = (id: string, start: number, end: number) => ({ ...whole(id), partId: 'body', range: { start, end } });
function ask(user: Member, invitee: Member, reference: Reference, questionRefs: Reference[], amount = 10,
  policy: ContactPolicy = defaultContactPolicy) {
  return user.post('/relations', { relationType: 'INVITE_RESPONSE', targetRefs: [{ reference }], questionRefs, recommendation: 1,
    payload: { inviteeId: invitee.id, amount, policy, requirement: 'answer', termsVersion: invitationLimits.version } });
}
function answer(user: Member, id: string, sourceMessageId: string, itemNumbers?: number[], answerRefs?: Reference[], retain?: boolean) {
  return user.post('/relations', { relationType: 'INVITE_ANSWER', targetRefs: [{ reference: whole(id) }], sourceMessageId,
    payload: { itemNumbers, retain }, answerRefs, recommendation: 1 });
}
async function amend(user: Member, id: string, text: string) {
  const request = await user.agent.post('/api/messages').set('x-csrf-token', user.csrf).send({
    requestId: randomUUID(), recommendation: 1, parts: [
      { id: 'r', type: 'relation', relation: 'amend', roles: bindRoles({ target: [whole(id)] }) },
      { id: 'd', type: 'data', value: { expectedRevision: 1, parts: [{ id: 'body', type: 'text', text }] } },
    ],
  }).expect(201);
  await user.act('AUTHORIZE', request.body.message.id).expect(201);
}

afterEach(cleanupTestDatabases);

describe('invitation question and answer fragments', () => {
  it('keeps one ordinary reply, pinned repeated passages, objection and supplement across edits and pages', async () => {
    const app = await createTestApp();
    const a = await register(app, 'asker'), b = await register(app, 'expert');
    const c = await register(app, 'sponsor'), judge = await register(app, 'independent');
    const text = '背景\r\n  哪天？\r\n几点？\r\n哪天？  备注';
    const q = await a.write(text);
    const items = [text.indexOf('哪'), text.indexOf('几'), text.lastIndexOf('哪')].map(start => fragment(q, start, start + 3));
    const original = fragment(q, 4, text.indexOf('备注'));
    const before = await a.account();
    const id = (await ask(a, b, original, items).expect(201)).body.id;
    expect((await a.account()).available).toBe(before.available - 12);
    const invite = await app.store.message(id);
    expect(relations(invite)[0]!.roles.questions!.map(i => i.reference)).toMatchObject(items);
    await c.act('INVITE_SUPPORT', id, { amount: 5 }).expect(201);
    await amend(a, q, '已经换掉的原文');
    const source = await b.write('📚 八点。');
    const response = await answer(b, id, source, [2], [fragment(source, 3, 6)]).expect(201);
    const link = relations(await app.store.message(response.body.id))[0]!;
    expect(link.relation).toBe('reply');
    expect(link.roles.target).toHaveLength(1);
    expect(link.roles.source).toHaveLength(1);
    const published = await app.store.message(source);
    expect(resolveReference(link.roles.answers![0]!.reference, () => published)).toBe('八点。');
    const partial = await a.detail(id);
    expect(partial.question).toMatchObject({ text: '哪天？\r\n几点？\r\n哪天？', currentRevision: 2, textStart: 6 });
    expect(partial).toMatchObject({ itemProgress: { matched: 1, total: 3 }, settlement: 'pending', amount: 15 });
    expect(partial.items!.map(i => invitationItemSlice(partial.question, i.question)?.text)).toEqual(['哪天？', '几点？', '哪天？']);
    expect(partial.items!.map(i => i.answer ? invitationItemSlice(partial.answer!, i.answer)?.text : null)).toEqual([null, '八点。', null]);
    const list = (await c.list('supported')).invitations[0]!;
    expect(list.itemProgress).toEqual(partial.itemProgress);
    expect(list.items).toBeUndefined();
    await c.act('INVITE_DISPUTE', id, { content: '请补充日期。', itemNumbers: [1, 3] }).expect(201);
    await amend(b, source, '改版后的回答');
    const extra = await b.write('周日、周六，都是八点。');
    await answer(b, id, extra, [3, 1, 2], [fragment(extra, 0, 2), fragment(extra, 3, 5), fragment(extra, 6, 11)]).expect(201);
    await app.store.db.prepare('UPDATE response_invitations SET "reviewStartsAt"=$1 WHERE id=$2').run(new Date(0).toISOString(), id);
    const paged = (await judge.get('/invitations/' + id + '?before=1').expect(200)).body.invitations[0] as InvitationView;
    expect(paged).toMatchObject({ itemProgress: { total: 3, matched: 3 }, canReview: true,
      objection: { itemNumbers: [1, 3] }, events: [], answer: { currentRevision: 2, text: '📚 八点。' } });
    expect(paged.items!.map(i => invitationItemSlice(paged.supplement!, i.supplement!)?.text)).toEqual(['周六', '都是八点。', '周日']);
    expect(paged.items![1]!.answer).toEqual(partial.items![1]!.answer);
    await judge.act('INVITE_REVIEW', id, { content: '日期已补。', vote: 'pay', itemNumbers: [3, 1] }).expect(201);
    expect((await b.detail(id)).events!.at(-1)).toMatchObject({ itemNumbers: [3, 1], vote: 'pay' });
  });

  it('limits questions to non-overlapping, ordered, nonempty ranges inside the chosen fragment and version', async () => {
    const app = await createTestApp();
    const a = await register(app, 'asker'), b = await register(app, 'expert');
    const q = await a.write('前文📌 甲？乙？后记'), other = await a.write('乙？');
    const first = fragment(q, 5, 7), last = fragment(q, 7, 9), selected = fragment(q, 2, 9);
    const before = await a.account();
    for (const refs of [
      [], [fragment(q, 0, 4)], [fragment(q, 8, 10)], [fragment(q, 4, 5)], [fragment(q, 5, 5)],
      [fragment(q, 2, 3)], [fragment(q, 3, 4)], [fragment(other, 0, 2)], [first, first], [last, first],
      [first, fragment(q, 6, 8)], [whole(q)], Array(invitationLimits.items + 1).fill(first),
    ]) await ask(a, b, selected, refs).expect(400);
    expect(await a.account()).toEqual(before);
    await amend(a, q, '前文📌 甲？丙？后记');
    await ask(a, b, { ...selected, revision: 2 }, [first]).expect(400);
    await ask(a, b, { ...selected, revision: 2 }, [{ ...first, revision: 2 }, { ...last, revision: 2 }]).expect(201);
  });

  it('rejects forged associations and leaves the batch and the ledger unchanged', async () => {
    const app = await createTestApp();
    const a = await register(app, 'asker'), b = await register(app, 'expert');
    const q = await a.write('哪天？几点？'), source = await b.write('别处有答案。'), other = await b.write('其他内容');
    const id = (await ask(a, b, whole(q), [fragment(q, 0, 3), fragment(q, 3, 6)]).expect(201)).body.id;
    const before = await b.account(), part = fragment(source, 0, 2);
    await answer(b, id, source, [2]).expect(400);
    await answer(b, id, source, undefined, [part]).expect(400);
    await answer(b, id, source, [1, 2], [part]).expect(400);
    await answer(b, id, source, [1, 1], [part, part]).expect(400);
    await answer(b, id, source, [3], [part]).expect(400);
    await answer(b, id, source, [1], [fragment(other, 0, 1)]).expect(400);
    await b.agent.post('/api/messages').set('x-csrf-token', b.csrf).send({
      requestId: randomUUID(), recommendation: 1, parts: [
        { id: 'r', type: 'relation', relation: 'reply', roles: bindRoles({
          target: [whole(q)], source: [whole(source)], invitation: [whole(id)], answers: [fragment(q, 0, 2)],
        }) },
        { id: 'd', type: 'data', value: { itemNumbers: [1] } },
      ],
    }).expect(400);
    const fresh = randomUUID();
    await b.post('/commands', { requestId: randomUUID(), commands: [
      { id: fresh, method: 'POST', path: '/messages', body: { content: '八点。', recommendation: 1 } },
      { id: randomUUID(), method: 'POST', path: '/relations', body: { relationType: 'INVITE_ANSWER', recommendation: 1,
        targetRefs: [{ reference: whole(id) }], sourceMessageId: fresh, answerRefs: [part], payload: { itemNumbers: [1] } } },
    ] }).expect(400);
    await expect(app.store.message(fresh)).rejects.toMatchObject({ status: 404 });
    expect(await b.account()).toEqual(before);
    expect((await a.detail(id)).state).toBe('open');
    await answer(b, id, source, [1, 2], [part, part]).expect(201);
    expect((await b.detail(id)).itemProgress).toEqual({ matched: 2, total: 2 });
    await a.act('INVITE_DISPUTE', id, { content: '没说清楚。', itemNumbers: [3] }).expect(400);
    await a.act('INVITE_DISPUTE', id, { content: '没说清楚。', itemNumbers: [2, 2] }).expect(400);
    await a.act('INVITE_DISPUTE', id, { content: '标了片段，但没有回答日期。', itemNumbers: [1] }).expect(201);
  });

  it('reuses a previously published version, checks stale sources atomically and shows progress on the speaker', async () => {
    const app = await createTestApp();
    const a = await register(app, 'asker'), b = await register(app, 'expert');
    const q = await a.write('哪天？几点？'), prior = await b.write('周日八点。');
    const id = (await ask(a, b, whole(q), [fragment(q, 0, 3), fragment(q, 3, 6)]).expect(201)).body.id;
    const submit = (revision: number) => b.post('/relations', { relationType: 'INVITE_ANSWER', targetRefs: [{ reference: whole(id) }],
      sourceRefs: [{ messageId: prior, revision }], recommendation: 1, payload: { itemNumbers: [1] },
      answerRefs: [{ ...fragment(prior, 0, 2), revision }] });
    await amend(b, prior, '周六九点。');
    const before = await b.account();
    await submit(1).expect(409);
    expect(await b.account()).toEqual(before);
    expect((await b.detail(id)).state).toBe('open');
    const event = (await submit(2).expect(201)).body.id;
    const ledger = await app.store.db.prepare('SELECT amount FROM ledger WHERE "messageId"=$1 AND "userId"=$2')
      .all<{amount: number}>(event, b.id);
    expect(ledger.reduce((sum, entry) => sum + entry.amount, 0)).toBe(-2);
    expect((await a.detail(id)).answer).toMatchObject({ reference: { messageId: prior, revision: 2 }, text: '周六九点。' });
    const people = (await request(app).get('/api/ui/discussion-people?id=' + q + '&revision=1&section=all').expect(200)).body;
    expect(people.items[0]).toMatchObject({ person: { id: b.id }, invitation: { id, itemProgress: { total: 2, matched: 1 } },
      response: { id: prior, invitation: { id, action: 'answer' } } });
    expect(people.items[0].invitation.items).toBeUndefined();
  });

  it('allows an unmarked response and never invents matches or item numbers on old invitations', async () => {
    const app = await createTestApp();
    const a = await register(app, 'asker'), b = await register(app, 'expert');
    const q = await a.write('哪天？几点？'), source = await b.write('明早八点。');
    const id = (await ask(a, b, whole(q), [fragment(q, 0, 3), fragment(q, 3, 6)], 0).expect(201)).body.id;
    await b.act('INVITE_ANSWER', id, {}, source).expect(201);
    expect(await a.detail(id)).toMatchObject({ itemProgress: { total: 2, matched: 0 }, state: 'answered', settlement: 'none' });
    const single = (await a.invite(await a.write('何时出发？'), b.id).expect(201)).body.id;
    await answer(b, single, source, [1], [fragment(source, 0, 2)]).expect(400);
    await b.act('INVITE_ANSWER', single, {}, source).expect(201);
    expect((await a.detail(single)).items).toBeUndefined();
  });

  it('excludes deposit explanations from answer excerpts and redacts the links when a publication is hidden', async () => {
    const app = await createTestApp({ moderation: true });
    const a = await register(app, 'asker'), b = await register(app, 'expert');
    const policy = (await b.post('/contacts/policy', { ...defaultContactPolicy, pricing: 'deposit', minimum: 10 })).body;
    const q = await a.write('哪天？几点？');
    const id = (await ask(a, b, whole(q), [fragment(q, 0, 3), fragment(q, 3, 6)], 10, policy).expect(201)).body.id;
    const body = '明早八点。' + depositRetentionLabel + '这次是重复邀约。';
    const source = await b.write(body);
    await answer(b, id, source, [1], [fragment(source, body.length - 3, body.length)], true).expect(400);
    await answer(b, id, source, [1], [fragment(source, 0, 2)], true).expect(201);
    const dispute = await a.act('INVITE_DISPUTE', id, { content: '异议理由需要隐藏。', itemNumbers: [2] }).expect(201);
    await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(dispute.body.id);
    const masked = (await request(app).get('/api/ui/invitations/' + id).expect(200)).body.invitations[0];
    expect(masked.objection.itemNumbers).toBeUndefined();
    expect(JSON.stringify(masked)).not.toContain('异议理由需要隐藏');
    await app.store.db.prepare(`UPDATE moderation_cases SET status='rejected' WHERE "messageId"=$1`).run(source);
    for (const agent of [request(app), a.agent, b.agent]) {
      const view = (await agent.get('/api/ui/invitations/' + id).expect(200)).body.invitations[0];
      expect(view.items).toBeUndefined();
      expect(view.itemProgress).toBeUndefined();
      expect(JSON.stringify(view)).not.toMatch(/明早|重复邀约|itemNumbers/);
    }
  });
});

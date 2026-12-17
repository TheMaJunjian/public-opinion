import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { defaultContactPolicy, invitationLimits, PARTICIPATION_AGREEMENT_VERSION,
  type Session, type ContactPolicy, type InvitationPage, type InvitationView } from '@gonglun/core';
import type { createTestApp } from './test-database.js';

type App = Awaited<ReturnType<typeof createTestApp>>;
export async function register(app: App, name: string) {
  const agent = request.agent(app);
  const result = await agent.post('/api/register').send({
    acceptedAgreementVersion: PARTICIPATION_AGREEMENT_VERSION, name, password: 'invitation-test-password',
  }).expect(201);
  const { user, csrf } = result.body as Session;
  const post = (path: string, body: object, id = 'requestId' in body ? String(body.requestId) : randomUUID()) => agent.post('/api/ui' + path)
    .set('x-csrf-token', csrf).set('x-request-id', id).send(body);
  const get = (path: string) => agent.get('/api/ui' + path);
  const write = async (content: string) => (await post('/messages', { content, recommendation: 1 }).expect(201)).body.id as string;
  const act = (type: string, target: string, payload: object = {}, sourceMessageId?: string, requestId?: ReturnType<typeof randomUUID>) =>
    post('/relations', { relationType: type, targetRefs: [{ reference: { messageId: target, revision: 1 } }],
      payload, sourceMessageId, recommendation: 1 }, requestId);
  const invite = (question: string, inviteeId: string, amount = 0, policy: ContactPolicy = defaultContactPolicy) =>
    act('INVITE_RESPONSE', question, { inviteeId, amount, policy, requirement: 'answer', termsVersion: invitationLimits.version });
  const detail = async (id: string) => (await get('/invitations/' + id).expect(200)).body.invitations[0] as InvitationView;
  const list = async (box: string) => (await get('/invitations?box=' + box).expect(200)).body as InvitationPage;
  return { id: user.id, user, agent, csrf, get, post, write, act, invite, detail, list, account: () => app.store.account(user.id) };
}

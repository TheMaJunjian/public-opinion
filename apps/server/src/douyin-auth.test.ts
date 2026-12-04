import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { PARTICIPATION_AGREEMENT_VERSION } from '@gonglun/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createTestApp, cleanupTestDatabases } from './test-database.js';

const prefix = '/api/auth/douyin';
const returnTo = '/feishu/discussion-123?from=invite';
const callbackUri = 'https://gonglun.example.test' + prefix + '/callback';
const acceptedAgreementVersion = PARTICIPATION_AGREEMENT_VERSION;
const keys = generateKeyPairSync('ed25519');
const key = JSON.stringify(keys.publicKey.export({format:'jwk'}));
const device = {deviceId:'test-device', publicKey:key};
type App = Awaited<ReturnType<typeof createTestApp>>;
const cookie = (response: request.Response) => (response.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;

beforeEach(() => {
  vi.stubEnv('DOUYIN_CLIENT_KEY', 'local-app');
  vi.stubEnv('DOUYIN_CLIENT_SECRET', 'local-dummy-secret');
  vi.stubEnv('DOUYIN_REDIRECT_URI', callbackUri);
});
afterEach(async () => {vi.unstubAllGlobals(); vi.unstubAllEnvs(); await cleanupTestDatabases();});

async function start(app: App, destination = returnTo) {
  const started = await request(app).post(prefix + '/start').send({returnTo:destination, hashRouter:true}).expect(200);
  const url = new URL(started.body.url);
  expect(url.origin + url.pathname).toBe('https://open.douyin.com/platform/oauth/connect');
  expect(url.searchParams.get('redirect_uri')).toBe(callbackUri);
  expect(url.searchParams.get('scope')).toBe('user_info');
  expect(url.href).not.toContain('secret');
  return {browser: cookie(started), state: url.searchParams.get('state')!};
}

async function authorize(app: App, destination = returnTo) {
  const {browser, state} = await start(app, destination);
  const grant = await request(app).get(prefix + '/callback').query({state, code:'one-time-code'}).set('Cookie',browser).expect(303);
  expect(grant.headers.location).toContain('/#/login?douyin=confirmed');
  expect(grant.headers.location).not.toContain('one-time-code');
  return cookie(grant);
}
function mockExchange() {
  const exchange = vi.fn(async (url: string, options: RequestInit) => {
    expect(url).toBe('https://open.douyin.com/oauth/access_token/');
    expect(options.body).toBeInstanceOf(URLSearchParams);
    expect((options.body as URLSearchParams).get('grant_type')).toBe('authorization_code');
    return new Response(JSON.stringify({data:{error_code:'0', open_id:'test-open-id', access_token:'test-only'}}));
  });
  vi.stubGlobal('fetch', exchange);
  return exchange;
}

it('binds the single-use state to the initiating browser and accepts only a local return route', async () => {
  const app = await createTestApp(), exchange = mockExchange();
  const {browser, state} = await start(app, '//untrusted.example/');
  const callback = () => request(app).get(prefix + '/callback').query({state, code:'one-time-code'});
  expect((await callback()).headers.location).toContain('expired');
  expect(exchange).not.toHaveBeenCalled();
  const ok = await callback().set('Cookie', browser).expect(303);
  const status = await request(app).get(prefix+'/status').set('Cookie',cookie(ok));
  expect(status.body.pending).toEqual({name:null,needsAgreement:true,returnTo:'/'});
  expect((await callback().set('Cookie',browser)).headers.location).toContain('expired');
  expect(exchange).toHaveBeenCalledTimes(1);
});

it('registers a signed participant, keeps local name collisions separate, and grants points only once', async () => {
  const app = await createTestApp(), agent = request.agent(app);
  mockExchange();
  await request(app).post('/api/register').send({name:'已占用', password:'local-password', acceptedAgreementVersion}).expect(201);
  const grant = await authorize(app);
  const complete = (name: string, agreement?: string) => agent.post(prefix + '/complete').set('Cookie',grant)
    .send({...device, name, acceptedAgreementVersion:agreement});
  await complete('新与会者').expect(428);
  await complete('已占用', acceptedAgreementVersion).expect(409);
  const first = await complete('新与会者', acceptedAgreementVersion).expect(200);
  expect(first.body.user).toMatchObject({name:'新与会者', publicKey:key});
  expect(first.body.account.available).toBe(1000);
  expect((await agent.get('/api/session')).body.csrf).toBe(first.body.csrf);
  await complete('新与会者', acceptedAgreementVersion).expect(401);
  await agent.post('/api/logout').set('x-csrf-token', first.body.csrf).expect(200);
  const again = await authorize(app);
  expect((await agent.get(prefix + '/status').set('Cookie',again)).body.pending)
    .toEqual({name:'新与会者',needsAgreement:false,returnTo});
  const second = await agent.post(prefix + '/complete').set('Cookie',again).send(device).expect(200);
  expect(second.body.user.id).toBe(first.body.user.id);
  expect(second.body.account).toEqual(first.body.account);
  expect(await app.store.setting('minted')).toBe(2000);
  await agent.post('/api/login').send({name:'新与会者',password:'!douyin'}).expect(401);
  const path = '/api/messages';
  const message = {requestId:randomUUID(), recommendation:1, parts:[{id:'text',type:'text',text:'我的第一条讨论'}]};
  const payload = JSON.stringify({method:'POST', path, requestId:message.requestId, bodyHash:createHash('sha256').update(JSON.stringify(message)).digest('hex')});
  const posted = await agent.post(path).set({
    'x-csrf-token':second.body.csrf, 'x-device-id':device.deviceId, 'x-request-id':message.requestId,
    'x-signed-payload':Buffer.from(payload).toString('base64'), 'x-signature':sign(null,Buffer.from(payload),keys.privateKey).toString('base64'),
  }).send(message).expect(201);
  expect(posted.body.message.authorId).toBe(first.body.user.id);
});

it('handles provider errors, cancellation and unconfigured deployments', async () => {
  const app = await createTestApp();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({data:{error_code:10007}}))));
  const first = await start(app);
  const fail = await request(app).get(prefix+'/callback').query({state:first.state, code:'expired'}).set('Cookie',first.browser);
  expect(fail.headers.location).toContain('douyin=failed');
  expect(fail.headers['set-cookie']).toBeUndefined();
  const second = await start(app);
  const cancel = await request(app).get(prefix+'/callback').query({state:second.state}).set('Cookie',second.browser);
  expect(cancel.headers.location).toContain('douyin=cancelled');
  vi.stubEnv('DOUYIN_CLIENT_SECRET', '');
  expect((await request(app).get(prefix+'/status')).body).toEqual({enabled:false});
  await request(app).post(prefix+'/start').send({returnTo,hashRouter:true}).expect(503);
});

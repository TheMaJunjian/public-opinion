import { createHash, randomBytes } from 'node:crypto';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { discussionReturnPath, PARTICIPATION_AGREEMENT_VERSION } from '@gonglun/core';
import { accountName, accountSessionFields, createAccount, establish, resumeAccount } from './auth.js';
import { DomainError, type Store } from './db.js';

const base = '/api/auth/douyin';
const cookieName = 'gonglun_douyin_flow';
const ttl = 10 * 60_000;
const random = () => randomBytes(32).toString('hex');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const completeInput = accountSessionFields.extend({
  name: accountName.optional(), publicKey: z.string().min(1).max(4000), deviceId: z.string().min(1).max(100),
}).strict();

function config() {
  const client = process.env.DOUYIN_CLIENT_KEY?.trim();
  const secret = process.env.DOUYIN_CLIENT_SECRET?.trim();
  const redirect = process.env.DOUYIN_REDIRECT_URI?.trim();
  if (!client || !secret || !redirect) return null;
  try {
    const url = new URL(redirect);
    if (url.protocol !== 'https:' || url.pathname !== base + '/callback' || url.search || url.hash || url.username || url.password) return null;
  } catch { return null; }
  return {client, secret, redirect};
}

function flowCookie(req: Request) {
  return req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1) ?? '';
}
const cookieOptions = {httpOnly: true, sameSite: 'lax' as const, path: base, secure: true};
const handle = (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => { void fn(req, res).catch(next); };

async function exchange(code: string, settings: NonNullable<ReturnType<typeof config>>) {
  const response = await fetch('https://open.douyin.com/oauth/access_token/', {
    method: 'POST', signal: AbortSignal.timeout(10_000), redirect: 'error',
    body: new URLSearchParams({client_key: settings.client, client_secret: settings.secret, grant_type: 'authorization_code', code}),
  });
  if (!response.ok) throw new Error('token exchange failed');
  const answer = z.object({data: z.object({
    error_code: z.union([z.literal(0), z.literal('0')]),
    open_id: z.string().min(1).max(512),
  })}).parse(await response.json());
  // The provider scopes open_id to one app. Nicknames and profile fields are not identity keys.
  return digest(JSON.stringify([settings.client, answer.data.open_id]));
}

export function douyinAuthRouter(store: Store, publish: () => Promise<void>) {
  const router = Router();
  const flow = (req: Request) => digest(flowCookie(req));
  router.get('/status', handle(async (req, res) => {
    const enabled = !!config();
    if (!enabled || !flowCookie(req)) { res.json({enabled}); return; }
    const pending = await store.db.prepare(`SELECT f.destination AS "returnTo", u.name,
      NOT EXISTS(SELECT 1 FROM participation_acceptances a WHERE a."userId"=u.id AND a.version=$2) AS "needsAgreement"
      FROM douyin_login_flows f LEFT JOIN douyin_identities i ON i.subject=f.subject
      LEFT JOIN users u ON u.id=i."userId" WHERE f.token=$1 AND f.expires>$3 AND f.subject IS NOT NULL`)
      .get(flow(req), PARTICIPATION_AGREEMENT_VERSION, Date.now());
    res.json({enabled, pending: pending ?? null});
  }));
  router.post('/start', handle(async (req, res) => {
    const settings = config();
    if (!settings) throw new DomainError('本站尚未配置抖音网页登录', 503);
    const input = z.object({returnTo: z.string().max(2048), hashRouter: z.boolean()}).strict().parse(req.body);
    // The first character selects one of two local router modes, even on an expired callback.
    const state = (input.hashRouter ? 'h' : 'p') + random(), browser = random();
    await store.sessionTransaction(async () => {
      await store.db.prepare('DELETE FROM douyin_login_flows WHERE expires<=$1').run(Date.now());
      await store.db.prepare('INSERT INTO douyin_login_flows(token,browser,destination,expires) VALUES ($1,$2,$3,$4)')
        .run(digest(state), digest(browser), discussionReturnPath(input.returnTo), Date.now() + ttl);
    });
    res.cookie(cookieName, browser, {...cookieOptions, maxAge: ttl});
    const url = new URL('https://open.douyin.com/platform/oauth/connect');
    url.search = new URLSearchParams({client_key: settings.client, response_type: 'code', scope: 'user_info', redirect_uri: settings.redirect, state}).toString();
    res.json({url: url.href});
  }));
  router.get('/callback', handle(async (req, res) => {
    res.set('Referrer-Policy', 'no-referrer');
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const loginPage = state.startsWith('p') ? '/login?' : '/#/login?';
    const redirect = (result: string, returnTo = '/') => {
      res.redirect(303, loginPage + new URLSearchParams({douyin: result, returnTo}).toString());
    };
    const settings = config();
    if (!settings || !/^[hp][a-f0-9]{64}$/.test(state) || !flowCookie(req)) { redirect('expired'); return; }
    const challenge = await store.db.prepare(`DELETE FROM douyin_login_flows WHERE token=$1 AND browser=$2
      AND expires>$3 AND subject IS NULL RETURNING destination`).get<{destination:string}>(digest(state), flow(req), Date.now());
    if (!challenge) { redirect('expired'); return; }
    const code = req.query.code;
    if (typeof code !== 'string' || !code || code.length > 1024) { redirect('cancelled', challenge.destination); return; }
    let subject: string;
    try { subject = await exchange(code, settings); }
    catch { redirect('failed', challenge.destination); return; }
    const grant = random();
    await store.db.prepare('INSERT INTO douyin_login_flows(token,browser,subject,destination,expires) VALUES ($1,$2,$3,$4,$5)')
      .run(digest(grant), '', subject, challenge.destination, Date.now() + ttl);
    res.cookie(cookieName, grant, {...cookieOptions, maxAge: ttl});
    redirect('confirmed', challenge.destination);
  }));
  router.post('/complete', handle(async (req, res) => {
    if (!config()) throw new DomainError('本站尚未配置抖音网页登录', 503);
    const input = completeInput.parse(req.body);
    const result = await store.transaction(async () => {
      const pending = await store.db.prepare(`DELETE FROM douyin_login_flows WHERE token=$1 AND expires>$2
        AND subject IS NOT NULL RETURNING subject`).get<{subject:string}>(flow(req), Date.now());
      if (!pending) throw new DomainError('抖音授权已过期，请重新登录', 401);
      const identity = await store.db.prepare('SELECT "userId" FROM douyin_identities WHERE subject=$1').get<{userId:string}>(pending.subject);
      if (identity) return {auth: await resumeAccount(store, identity.userId, input), created: false};
      if (!input.name) throw new DomainError('首次登录请选择与会者名');
      // This marker cannot authenticate a password login.
      const {authentication} = await createAccount(store, {...input, name: input.name}, '!douyin');
      await store.db.prepare('INSERT INTO douyin_identities(subject,"userId") VALUES ($1,$2)').run(pending.subject, authentication.session.user.id);
      return {auth: authentication, created: true};
    });
    res.clearCookie(cookieName, cookieOptions);
    res.json(establish(result.auth, res));
    if (result.created) await publish().catch(error => console.error('发布消息变更失败', error));
  }));
  return router;
}

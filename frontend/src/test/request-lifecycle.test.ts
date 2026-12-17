import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as api from '../api/client';
import { signPayloadWithPrivateJwk } from '../utils/signature';
import { dismissOperation, fetchJsonWithDeadline, getOperations, REQUEST_TIMEOUT_MS, RequestTimeoutError, resetRequestOperations, UncertainRequestError } from '../utils/requestLifecycle';

vi.mock('../utils/signature', () => ({ signPayloadWithPrivateJwk: vi.fn(async () => 'signature') }));

beforeEach(async () => {
  vi.useFakeTimers();
  let requestId = 0;
  vi.stubGlobal('crypto', { randomUUID: () => `test-request-${++requestId}`, subtle: { digest: async () => new Uint8Array([1, 2, 3]).buffer } });
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem('user', JSON.stringify({ id: 'u', username: 'alice' }));
  localStorage.setItem('deviceId', 'device'); api.storePrivateKeyForUser('alice', {});
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ csrf: 'csrf' }))));
  await api.getSession();
});
afterEach(() => { resetRequestOperations(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('discards late personal discussion and invitation results after an account or session switch', async () => {
  const fetcher = vi.fn(async () => Response.json({ items: [{ id: 'private' }] }));
  vi.stubGlobal('fetch', fetcher);
  const people = api.getDiscussionPeople({ id: 'q & #', revision: 2, section: 'mine' });
  const tasks = api.getInvitationTasks();
  localStorage.setItem('user', JSON.stringify({ id: 'b', username: 'bob' }));
  await expect(people).rejects.toMatchObject({ name: 'AbortError' });
  await expect(tasks).rejects.toMatchObject({ name: 'AbortError' });
  const next = api.getInvitationTasks('opaque');
  api.invalidateSession();
  await expect(next).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(getOperations()).toEqual([]);
});

const postReply = () => api.withDiscussionBatch('u', () =>
  api.createMessage('root', { content: '核对原来的消息', recommendation: 1, expectedRuleVersion: 3 }));

it('uses one read-only check to resolve two interrupted deliveries of the same discussion request', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new Error('lost')).mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValueOnce(Response.json({ confirmed: true }));
  vi.stubGlobal('fetch', fetcher);
  vi.mocked(signPayloadWithPrivateJwk).mockClear();
  await expect(postReply()).resolves.toMatchObject({ content: '核对原来的消息' });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(fetcher.mock.calls[0][1].body).toBe(fetcher.mock.calls[1][1].body);
  const requestId = JSON.parse(fetcher.mock.calls[0][1].body).requestId;
  const [url, options] = fetcher.mock.calls[2];
  expect(url).toBe('/api/ui/commands/receipt?requestId=' + requestId + '&digest=010203');
  expect(options.method ?? 'GET').toBe('GET');
  expect(options.body).toBeUndefined();
  expect(options.headers).not.toHaveProperty('X-Signature');
  expect(signPayloadWithPrivateJwk).toHaveBeenCalledOnce();
  expect(sessionStorage.length).toBe(0);
  expect(getOperations()).toEqual([]);
});

it('keeps the pending discussion until a matching receipt is verified, even without a signing key or points', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ confirmed: false }))
    .mockResolvedValueOnce(Response.json({ confirmed: false }))
    .mockResolvedValueOnce(Response.json({ confirmed: true }));
  vi.stubGlobal('fetch', fetcher);
  await expect(postReply()).rejects.toMatchObject({ unknownOutcome: true });
  localStorage.removeItem('privateKey:device:alice');
  const pending = api.pendingDiscussion('u')!;
  expect(pending.requestId).toBeTruthy();
  expect(api.pendingDiscussion('other')).toBeUndefined();
  expect(await api.verifyDiscussion('u', pending)).toBe('missing');
  expect(api.pendingDiscussion('u')).toEqual(pending);
  expect(await api.verifyDiscussion('u', pending)).toBe('confirmed');
  expect(api.pendingDiscussion('u')).toBeUndefined();
  expect(sessionStorage.length).toBe(0);
  expect(getOperations()).toEqual([]);
  expect(fetcher.mock.calls.map(([, init]) => init.method ?? 'GET')).toEqual(['POST', 'GET', 'GET', 'GET']);
});

it('explicitly stops only the saved request, sending no draft; the next publication has a fresh ID', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ confirmed: false }))
    .mockResolvedValueOnce(Response.json({ confirmed: false, stopped: true }))
    .mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal('fetch', fetcher);
  await expect(postReply()).rejects.toMatchObject({ unknownOutcome: true });
  const pending = api.pendingDiscussion('u')!;
  const refresh = vi.fn();
  window.addEventListener('points-refresh', refresh);
  try {
    expect(await api.stopDiscussion('other', pending)).toBe('missing');
    expect(await api.stopDiscussion('u', { ...pending, requestId: 'stale' })).toBe('missing');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await api.stopDiscussion('u', pending)).toBe('stopped');
    const [url, init] = fetcher.mock.calls[2];
    expect(url).toBe('/api/ui/commands/stop');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ requestId: pending.requestId, digest: '010203' });
    expect(init.headers).toMatchObject({ 'X-Request-Id': pending.requestId, 'X-CSRF-Token': 'csrf', 'X-Signature': 'signature' });
    expect(refresh).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
    await postReply();
    expect(JSON.parse(fetcher.mock.calls[3][1].body).requestId).not.toBe(pending.requestId);
    expect(refresh).toHaveBeenCalledOnce();
  } finally { window.removeEventListener('points-refresh', refresh); }
});

it('identifies a blocked edit to the active account without sending it or changing the saved request', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ confirmed: false }));
  vi.stubGlobal('fetch', fetcher);
  await expect(postReply()).rejects.toMatchObject({ unknownOutcome: true });
  const pending = api.pendingDiscussion('u')!;
  const notice = vi.fn();
  window.addEventListener('gonglun:discussion-batch', notice);
  try {
    await expect(api.withDiscussionBatch('u', () =>
      api.createMessage('root', { content: '另一份稿件', recommendation: 1, expectedRuleVersion: 4 })))
      .rejects.toMatchObject({ code: 'PENDING_DISCUSSION' });
    expect(notice.mock.calls[0][0].detail).toEqual({ blocked: true, owner: 'u' });
    expect(api.pendingDiscussion('u')).toEqual(pending);
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally { window.removeEventListener('gonglun:discussion-batch', notice); }
});

it('keeps the original when a stop loses both responses, then resolves it by a read alone', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ confirmed: false }))
    .mockRejectedValueOnce(new Error('lost')).mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValueOnce(Response.json({ confirmed: true, stopped: true }))
    .mockResolvedValueOnce(Response.json({ confirmed: false, stopped: true }));
  vi.stubGlobal('fetch', fetcher);
  await expect(postReply()).rejects.toMatchObject({ unknownOutcome: true });
  const pending = api.pendingDiscussion('u')!;
  await expect(api.stopDiscussion('u', pending)).rejects.toBeInstanceOf(UncertainRequestError);
  expect(api.pendingDiscussion('u')).toEqual(pending);
  expect(await api.verifyDiscussion('u', pending)).toBe('missing');
  expect(api.pendingDiscussion('u')).toEqual(pending);
  expect(await api.verifyDiscussion('u', pending)).toBe('stopped');
  expect(fetcher.mock.calls.map(([, init]) => init.method ?? 'GET')).toEqual(['POST', 'GET', 'POST', 'POST', 'GET', 'GET']);
  expect(fetcher.mock.calls[2][1].body).toBe(fetcher.mock.calls[3][1].body);
  expect(sessionStorage.length).toBe(0);
});

it('does not erase a replacement batch when a receipt check returns late', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(async () => {
      const key = Object.keys(sessionStorage).find(item => item.startsWith('gonglun:pending-send:'))!;
      sessionStorage.setItem(key, JSON.stringify({ ...JSON.parse(sessionStorage.getItem(key)!), requestId: 'new-id' }));
      return Response.json({ confirmed: true });
    });
  vi.stubGlobal('fetch', fetcher);
  await expect(postReply()).rejects.toMatchObject({ unknownOutcome: true });
  expect(await api.verifyDiscussion('u', api.pendingDiscussion('u')!)).toBe('missing');
  expect(api.pendingDiscussion('u')?.requestId).toBe('new-id');
});

it('leaves the original journal untouched if the account changes during receipt verification', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ confirmed: false }))
    .mockImplementationOnce(async () => {
      localStorage.setItem('user', JSON.stringify({ id: 'other' }));
      return Response.json({ confirmed: true });
    });
  vi.stubGlobal('fetch', fetcher);
  await expect(postReply()).rejects.toMatchObject({ unknownOutcome: true });
  const pending = api.pendingDiscussion('u')!;
  expect(await api.verifyDiscussion('u', pending)).toBe('missing');
  expect(api.pendingDiscussion('other')).toBeUndefined();
  localStorage.setItem('user', JSON.stringify({ id: 'u' }));
  expect(api.pendingDiscussion('u')).toEqual(pending);
});

it('searches without writing a command or including the words in the request URL', async () => {
  localStorage.removeItem('privateKey:device:alice');
  vi.mocked(signPayloadWithPrivateJwk).mockClear();
  const fetcher = vi.fn(async () => Response.json({ items: [], nextCursor: null }));
  vi.stubGlobal('fetch', fetcher);
  const input = { query: '每月统计', field: 'text' as const };
  await api.searchDiscussions(input);
  const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('/api/ui/discussion-search');
  expect(options).toMatchObject({ method: 'POST', body: JSON.stringify(input) });
  expect(signPayloadWithPrivateJwk).not.toHaveBeenCalled();
});

it('refreshes a retained feed as a bounded read without a signing key or command operation', async () => {
  localStorage.removeItem('privateKey:device:alice');
  vi.mocked(signPayloadWithPrivateJwk).mockClear();
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ mode: 'recommended', items: [], nextCursor: null })));
  vi.stubGlobal('fetch', fetcher);
  const controller = new AbortController();
  await api.getFeed('recommended', undefined, controller.signal, { limit: 40, retain: ['a', 'b'] });
  const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('/api/ui/feed/refresh');
  expect(JSON.parse(String(options.body))).toEqual({ mode: 'recommended', limit: 40, retain: ['a', 'b'] });
  expect(options.headers).not.toHaveProperty('X-Signature');
  expect(signPayloadWithPrivateJwk).not.toHaveBeenCalled();
  expect(getOperations()).toEqual([]);
});

it('saves private feed settings with CSRF and no message signature', async () => {
  localStorage.removeItem('privateKey:device:alice');
  vi.mocked(signPayloadWithPrivateJwk).mockClear();
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ok:true})));
  vi.stubGlobal('fetch',fetcher);
  await api.setFeedHidden('msg',true);
  const [url,options] = fetcher.mock.calls[0] as unknown as [string,RequestInit];
  expect(url).toBe('/api/ui/feed/hidden');
  expect(options.headers).toMatchObject({'X-CSRF-Token':'csrf'});
  expect(JSON.parse(String(options.body))).toEqual({messageId:'msg',hidden:true});
  expect(signPayloadWithPrivateJwk).not.toHaveBeenCalled();
});

it('announces a revoked session without treating an incorrect login password as an expired session', async () => {
  const expired = vi.fn(); window.addEventListener('gonglun:session-expired',expired);
  try {
    vi.stubGlobal('fetch',vi.fn(async () => new Response(JSON.stringify({error:'请先登录',code:'SESSION_REQUIRED'}),{status:401})));
    await expect(api.getReadingState()).rejects.toMatchObject({status:401,code:'SESSION_REQUIRED'});
    expect(expired).toHaveBeenCalledOnce();
    vi.stubGlobal('fetch',vi.fn(async () => new Response(JSON.stringify({error:'用户名或密码错误'}),{status:401})));
    await expect(api.login({username:'alice',password:'wrong'})).rejects.toMatchObject({status:401});
    expect(expired).toHaveBeenCalledOnce();
  } finally { window.removeEventListener('gonglun:session-expired',expired); }
});

it('clears the earlier login error when corrected credentials succeed', async () => {
  vi.stubGlobal('fetch',vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({error:'用户名或密码错误'}),{status:401}))
    .mockResolvedValueOnce(new Response(JSON.stringify({csrf:'fresh',user:{id:'u',username:'alice'}}))));
  await expect(api.login({username:'alice',password:'wrong'})).rejects.toMatchObject({status:401});
  expect(getOperations()).toMatchObject([{label:'登录',state:'failed'}]);
  await api.login({username:'alice',password:'correct'});
  expect(getOperations()).toEqual([]);
});

it('keeps a fresh login when a revoked-session response arrives late for the same account', async () => {
  const expired = vi.fn(); window.addEventListener('gonglun:session-expired',expired);
  let finish!: (response: Response) => void;
  const fetcher = vi.fn((url: string) => url.endsWith('/reading-state')
    ? new Promise<Response>(resolve => {finish = resolve;})
    : Promise.resolve(new Response(JSON.stringify({csrf:'fresh-csrf',user:{id:'u',username:'alice'}}))));
  vi.stubGlobal('fetch',fetcher);
  try {
    const pending = api.getReadingState().catch(error => error);
    await api.login({username:'alice',password:'password'});
    finish(new Response(JSON.stringify({error:'请先登录',code:'SESSION_REQUIRED'}),{status:401}));
    expect(await pending).toMatchObject({status:401});
    expect(expired).not.toHaveBeenCalled();
    await api.setFeedHidden('msg',true);
    expect(fetcher.mock.calls.at(-1)).toEqual(['/api/ui/feed/hidden',expect.objectContaining({headers:expect.objectContaining({'X-CSRF-Token':'fresh-csrf'})})]);
  } finally { window.removeEventListener('gonglun:session-expired',expired); }
});

it('does not overwrite a fresh login with an older session lookup', async () => {
  let finish!: (response: Response) => void;
  const fetcher = vi.fn((url: string) => url.endsWith('/session')
    ? new Promise<Response>(resolve => {finish = resolve;})
    : Promise.resolve(new Response(JSON.stringify({csrf:'fresh-csrf',user:{id:'u',username:'alice'}}))));
  vi.stubGlobal('fetch',fetcher);
  const pending = api.getSession().catch(error => error);
  await api.login({username:'alice',password:'password'});
  finish(new Response(JSON.stringify({csrf:'revoked-csrf',user:{id:'u',username:'alice'}})));
  expect(await pending).toMatchObject({name:'AbortError'});
  await api.setFeedHidden('msg',true);
  expect(fetcher.mock.calls.at(-1)).toEqual(['/api/ui/feed/hidden',expect.objectContaining({headers:expect.objectContaining({'X-CSRF-Token':'fresh-csrf'})})]);
});

it('drops the previous session token on a tab switch even if the same account signs in again', async () => {
  let finish!: (response: Response) => void;
  const fetcher = vi.fn()
    .mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(Response.json({ csrf: 'new-session', user: { id: 'u', username: 'alice' } }))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetcher);
  const previous = api.getSession().catch(error => error);
  api.invalidateSession();
  finish(Response.json({ csrf: 'old-session', user: { id: 'u', username: 'alice' } }));
  expect(await previous).toMatchObject({ name: 'AbortError' });
  await api.markNotificationsSeen({ through: 4, ids: [4] });
  expect(fetcher.mock.calls.map(call => call[0])).toEqual(['/api/session', '/api/session', '/api/ui/notifications/seen']);
  expect(fetcher.mock.calls[2][1].headers).toMatchObject({ 'X-CSRF-Token': 'new-session' });
});

it('计时操作使用会话校验，独立于消息批次和前台进度，不需要设备签名',async()=>{
  localStorage.removeItem('privateKey:device:alice');vi.mocked(signPayloadWithPrivateJwk).mockClear();
  const progress={earned:1,totalEarned:1,roundId:'next',waitSeconds:2,remainingMs:2000,refreshInMs:10000,awarded:true};
  const fetcher=vi.fn(async()=>new Response(JSON.stringify(progress)));vi.stubGlobal('fetch',fetcher);
  const committed=vi.fn();
  await api.withCommandBatch(async()=>{expect(await api.updateUsagePoints({action:'tick',roundId:'first'})).toEqual(progress);},committed);
  const [url,options]=fetcher.mock.calls[0] as unknown as [string,RequestInit];
  expect(url).toMatch(/\/ui\/points\/activity$/);
  expect(options.headers).toMatchObject({'X-CSRF-Token':'csrf'});
  expect(options.headers).not.toHaveProperty('X-Signature');
  expect(committed).not.toHaveBeenCalled();expect(signPayloadWithPrivateJwk).not.toHaveBeenCalled();
  expect(getOperations()).toEqual([]);
});

it('signs a rehearsal without pending-write state or uncertain-send errors',async()=>{
  const prepared=await api.prepareCommandBatch(async()=>{await api.createMessage('root',{content:'未发送草稿',stakeAmount:1});});
  expect(prepared).not.toBeNull();
  const fetcher=vi.fn(async()=>new Response(JSON.stringify({error:'预览计算失败'}),{status:500}));vi.stubGlobal('fetch',fetcher);
  await expect(api.previewCommandBatch(prepared!,['root'])).rejects.toMatchObject({status:500,path:'/commands/preview'});
  expect(fetcher).toHaveBeenCalledOnce();expect(sessionStorage.length).toBe(0);expect(getOperations()).toEqual([]);
});

it('discards a rehearsal when the account switches during signing',async()=>{
  const prepared=await api.prepareCommandBatch(async()=>{await api.createMessage('root',{content:'旧账号草稿',stakeAmount:1});});
  vi.mocked(signPayloadWithPrivateJwk).mockImplementationOnce(async()=>{localStorage.setItem('user',JSON.stringify({id:'other',username:'other'}));return 'signature';});
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  await expect(api.previewCommandBatch(prepared!,['root'])).rejects.toMatchObject({name:'AbortError'});
  expect(fetcher).not.toHaveBeenCalled();expect(sessionStorage.length).toBe(0);
});

it('saves private viewing state with CSRF but without signing keys or a public command batch',async()=>{
  localStorage.removeItem('privateKey:device:alice');vi.mocked(signPayloadWithPrivateJwk).mockClear();
  const marks=[{messageId:'m',scope:'message' as const,key:'body',signature:'display',bodySignature:'body'}];
  const fetcher=vi.fn(async()=>new Response(JSON.stringify({marks})));vi.stubGlobal('fetch',fetcher);
  const committed=vi.fn();
  await api.withCommandBatch(async()=>{expect(await api.markReading(marks)).toEqual({marks});},committed);
  expect(fetcher).toHaveBeenCalledOnce();
  const [url,options]=fetcher.mock.calls[0] as unknown as [string,RequestInit];
  expect(url).toMatch(/\/ui\/reading-state$/);
  expect(options.headers).toMatchObject({'X-CSRF-Token':'csrf'});
  expect(options.headers).not.toHaveProperty('X-Signature');
  expect(committed).not.toHaveBeenCalled();expect(signPayloadWithPrivateJwk).not.toHaveBeenCalled();
});

it('rebuilds stale message caches once after a reading 404 and keeps a repeated failure visible', async () => {
  const marks = [{ messageId: 'removed-message', scope: 'message' as const, key: 'body', signature: 'display' }];
  const invalidated = vi.fn(); window.addEventListener('gonglun:invalidate-cache', invalidated);
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: '消息或版本不存在' }), { status: 404 }));
  vi.stubGlobal('fetch', fetcher);
  try {
    await expect(api.markReading(marks)).rejects.toThrow('消息数据已过期，正在重新加载');
    expect(invalidated).toHaveBeenCalledOnce();
    expect(getOperations()).toEqual([]);
    // Do not keep rebuilding or hide an actual server integrity problem.
    await expect(api.markReading(marks)).rejects.toMatchObject({ status: 404, path: '/reading-state' });
    expect(invalidated).toHaveBeenCalledOnce();
    expect(getOperations()).toMatchObject([{ label: '保存阅读状态', state: 'failed', message: '消息或版本不存在' }]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally { window.removeEventListener('gonglun:invalidate-cache', invalidated); }
});

it('bounds a response body that never completes, even after the headers arrived', async () => {
  const json = vi.fn(() => new Promise(() => {}));
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json })));
  const pending = fetchJsonWithDeadline('/read').catch(error => error);
  await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
  expect(json).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect(await pending).toBeInstanceOf(RequestTimeoutError);
  expect(vi.getTimerCount()).toBe(0);
});

it('forwards caller cancellation through body reading and removes its deadline', async () => {
  let forwarded!: AbortSignal;
  vi.stubGlobal('fetch', vi.fn(async (_url, options) => {
    forwarded = options.signal;
    return { ok: true, json: () => new Promise(() => {}) };
  }));
  const controller = new AbortController();
  const pending = fetchJsonWithDeadline('/read', { signal: controller.signal }).catch(error => error);
  await Promise.resolve();
  const reason = new DOMException('cancelled', 'AbortError'); controller.abort(reason);
  expect(await pending).toBe(reason); expect(forwarded.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(0);
});

it('bounds signed retries, keeps an ambiguous write uncertain, and reuses its identity on a later retry', async () => {
  const fetcher = vi.fn(() => new Promise<Response>(() => {})); vi.stubGlobal('fetch', fetcher);
  const pending = api.createRound('message', { settlementType: 'TRUTH' }).catch(error => error);
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 2);
  expect(await pending).toBeInstanceOf(UncertainRequestError);
  expect(fetcher).toHaveBeenCalledTimes(2);
  const headers = fetcher.mock.calls.map(call => (call as unknown as [string, RequestInit])[1].headers as Record<string, string>);
  expect(headers[1]['X-Request-Id']).toBe(headers[0]['X-Request-Id']);
  expect(headers[1]['X-Signature']).toBe(headers[0]['X-Signature']);
  expect(getOperations().at(-1)?.state).toBe('uncertain');
  await vi.advanceTimersByTimeAsync(10_000);
  expect(getOperations().at(-1)?.state).toBe('uncertain');
  dismissOperation(getOperations().at(-1)!.id);
  expect(getOperations()).toEqual([]);
  fetcher.mockImplementation(async () => new Response(JSON.stringify({ id: 'round' })));
  await api.createRound('message', { settlementType: 'TRUTH' });
  const retried = (fetcher.mock.lastCall as unknown as [string, RequestInit])[1].headers as Record<string, string>;
  expect(retried['X-Request-Id']).toBe(headers[0]['X-Request-Id']);
  expect(getOperations().some(operation => operation.state === 'uncertain')).toBe(false);
});

it('coalesces identical same-turn writes before signature preparation can yield', async () => {
  let finish!: (response: Response) => void;
  const fetcher = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })); vi.stubGlobal('fetch', fetcher);
  const first = api.castVote('round', { vote: 'TRUE', amount: 2 });
  const second = api.castVote('round', { vote: 'TRUE', amount: 2 });
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  finish(new Response(JSON.stringify({ id: 'vote' })));
  expect(await first).toEqual(await second); expect(fetcher).toHaveBeenCalledOnce();
});

it('retries a timed-out send with the same commands and ignores old bodies and headers during later sends', async () => {
  let finishOldBody!: (value: unknown) => void;
  const oldJson = vi.fn(() => new Promise(resolve => { finishOldBody = resolve; }));
  const lateHeadersJson = vi.fn(async () => ({ snapshots: [{ sequence: 1 }] }));
  const requests: Array<{ body: string; headers: Record<string, string>; finish: (response: Response) => void }> = [];
  vi.stubGlobal('fetch', vi.fn((_url: string, options: RequestInit) => new Promise<Response>(resolve => {
    requests.push({ body: String(options.body), headers: options.headers as Record<string, string>, finish: resolve });
    if (requests.length === 1) resolve({ ok: true, json: oldJson } as unknown as Response);
  })));
  const published = vi.fn(), completed = vi.fn();
  window.addEventListener('gonglun:committed', published);
  const send = () => api.withCommandBatch(async () => {
    const message = await api.createMessage('root', { content: '同一发送意图' });
    await api.createRelation('root', { relationType: 'AGREE', targetRefs: [{ kind: 'message', messageId: message.id }] });
    return message.id;
  }, completed);
  try {
    const first = send().catch(error => error);
    await vi.waitFor(() => expect(oldJson).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 2);
    expect(await first).toMatchObject({ unknownOutcome: true });
    expect(requests).toHaveLength(2);
    expect(requests[1].body).toBe(requests[0].body);
    const retry = send();
    await vi.waitFor(() => expect(requests).toHaveLength(3));
    expect(requests[2].body).toBe(requests[0].body);
    expect(requests[2].headers['X-Request-Id']).toBe(requests[0].headers['X-Request-Id']);
    // Even an abort-ignoring body cannot publish a receipt or end the retry's progress.
    finishOldBody({ snapshots: [{ sequence: 1 }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(published).not.toHaveBeenCalled();
    expect(completed).not.toHaveBeenCalled();
    expect(getOperations()).toMatchObject([{ state: 'pending' }]);
    requests[2].finish(new Response(JSON.stringify({ snapshots: [{ sequence: 2 }] })));
    const recovered = await retry;
    expect(recovered).toBe(JSON.parse(requests[0].body).commands[0].id);
    expect(completed).toHaveBeenCalledExactlyOnceWith(2);
    expect(published).toHaveBeenCalledOnce();
    expect(published.mock.calls[0][0].detail).toEqual([{ sequence: 2 }]);
    const next = send();
    await vi.waitFor(() => expect(requests).toHaveLength(4));
    expect(JSON.parse(requests[3].body).requestId).not.toBe(JSON.parse(requests[0].body).requestId);
    // Old headers arriving while a fresh send is pending must not even decode their body.
    requests[1].finish({ ok: true, json: lateHeadersJson } as unknown as Response);
    await vi.advanceTimersByTimeAsync(0);
    expect(lateHeadersJson).not.toHaveBeenCalled();
    expect(published).toHaveBeenCalledOnce();
    expect(completed).toHaveBeenCalledOnce();
    expect(getOperations()).toMatchObject([{ state: 'pending' }]);
    requests[3].finish(new Response(JSON.stringify({ snapshots: [{ sequence: 3 }] })));
    expect(await next).not.toBe(recovered);
    expect(published).toHaveBeenCalledTimes(2);
    expect(completed).toHaveBeenCalledTimes(2);
    expect(getOperations()).toHaveLength(0);
  } finally { window.removeEventListener('gonglun:committed', published); }
});

it('does not retry a caller-aborted read', async () => {
  const fetcher = vi.fn(() => new Promise<Response>(() => {})); vi.stubGlobal('fetch', fetcher);
  const controller = new AbortController();
  const pending = api.getWorkbenchSnapshot({ parent: 'root', signal: controller.signal }).catch(error => error);
  controller.abort();
  expect(await pending).toMatchObject({ name: 'AbortError' }); expect(fetcher).toHaveBeenCalledOnce();
});

it('does not dispatch a prepared write after the signed-in account changes', async () => {
  let finish!: (signature: string) => void;
  vi.mocked(signPayloadWithPrivateJwk).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  const pending = api.castVote('round', { vote: 'TRUE', amount: 2 }).catch(error => error);
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  localStorage.setItem('user', JSON.stringify({ id: 'other', username: 'bob' }));
  finish('signature');
  expect(await pending).toMatchObject({ name: 'AbortError' }); expect(fetcher).not.toHaveBeenCalled();
});

it('tracks explicit message loads immediately while keeping background snapshot checks quiet', async () => {
  const page = { regionId: 'region', windowed: true, sequence: 1, scope: { messageId: null, title: 'root' },
    messages: [], relations: [], users: [], stakes: {}, tagCounts: {}, attentionUsers: {} };
  let finish!: (response: Response) => void;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, options?: RequestInit) => {
    const query = JSON.parse(String(options?.body ?? '{}'));
    if (query.ids?.length) return new Promise<Response>(resolve => { finish = resolve; });
    return new Response(JSON.stringify(page));
  }));
  const read = api.getWorkbenchSnapshot({ parent: 'root', mode: 'window', ids: ['target'] });
  expect(getOperations()).toMatchObject([{ label: '加载消息', state: 'pending' }]);
  await api.getWorkbenchSnapshot({ parent: 'root', mode: 'window', after: 1 });
  expect(getOperations()).toHaveLength(1);
  finish(new Response(JSON.stringify(page))); await read;
  expect(getOperations()).toHaveLength(0);
});

it('removes progress for a cancelled context read without leaving a failure or cancellation toast', async () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
  const controller = new AbortController();
  const read = api.getMessageContext(['target'], controller.signal).catch(error => error);
  expect(getOperations()).toMatchObject([{ label: '加载消息', state: 'pending' }]);
  controller.abort();
  expect(await read).toMatchObject({ name: 'AbortError' });
  expect(getOperations()).toEqual([]);
});

it('starts a fresh context read when the previous navigation was just cancelled', async () => {
  let finish!: (response: Response) => void;
  const fetcher = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
  vi.stubGlobal('fetch', fetcher);
  const previous = new AbortController();
  const first = api.getMessageContext(['target'], previous.signal).catch(error => error);
  previous.abort();
  const next = new AbortController();
  const second = api.getMessageContext(['target'], next.signal).catch(error => error);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(await first).toMatchObject({ name: 'AbortError' });
  expect(getOperations()).toMatchObject([{ label: '加载消息', state: 'pending' }]);
  finish(new Response(JSON.stringify({ messages: [], relations: [] })));
  expect(await second).toEqual({ messages: [], relations: [] });
  expect(getOperations()).toEqual([]);
});

it.each([true, false])('silently cancels structural body requests (already aborted=%s)', async alreadyAborted => {
  const json = vi.fn(() => new Promise(() => {}));
  const fetcher = vi.fn(async () => ({ ok: true, json })); vi.stubGlobal('fetch', fetcher);
  const controller = new AbortController();
  if (alreadyAborted) controller.abort();
  const reads = ['a', 'b', 'c'].map(id => api.getWorkbenchSnapshot({
    parent: 'root', mode: 'window', ids: [id], signal: controller.signal,
  }).catch(error => error));
  if (!alreadyAborted) {
    await vi.waitFor(() => expect(json).toHaveBeenCalledTimes(3));
    controller.abort();
  }
  for (const result of await Promise.all(reads)) expect(result).toMatchObject({ name: 'AbortError' });
  expect(fetcher).toHaveBeenCalledTimes(alreadyAborted ? 0 : 3);
  expect(getOperations()).toEqual([]);
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps a genuine message-loading timeout visible', async () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
  const read = api.getWorkbenchSnapshot({ parent: 'root', mode: 'window', ids: ['target'] }).catch(error => error);
  await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
  expect(await read).toBeInstanceOf(RequestTimeoutError);
  expect(getOperations()).toMatchObject([{ label: '加载消息', state: 'failed', message: '请求等待超时，请稍后重试' }]);
});

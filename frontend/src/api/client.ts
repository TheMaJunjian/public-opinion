import { getLocale, systemLabel, translate, UiError } from '../i18n/messages';
import { isFeishuSetupRequired } from '../utils/feishuSetup';
import { signPayloadWithPrivateJwk } from '../utils/signature';
import type { Session, Reference, ReadingMark,BodyVersion,Message as CoreMessage, DiscussionFilter, DiscussionPage, FeedMode, FeedPage } from '@gonglun/core';
import type { DiscussionSearchField, DiscussionSearchPage } from '@gonglun/core';
import { decodeWorkbenchSnapshot, type CompactSnapshot } from '@gonglun/core';
import {
  cancelCommandBatch, isPendingMessage, queueCommand, runCommandBatch, prepareCommandBatch as prepareBatch,
  commitPreparedBatch, finishVerifiedDiscussion, pendingDiscussion, type PreparedCommandBatch, type CommandCommit, type CommandEnvelope,
} from './commandBatch';
import { beginRequestOperation, clearWriteRequestIdentity, dismissOperationByKey, fetchJsonWithDeadline, requestOwner, singleRequest, UncertainRequestError, writeRequestIdentity } from '../utils/requestLifecycle';

const CORE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '');
const BASE_URL = `${CORE_URL}/ui`;
let csrf = '';
let sessionVersion = 0;
/** Invalidate in-flight session checks and the token tied to the previous cookie. */
export function invalidateSession() {
  sessionVersion++;
  csrf = '';
}
// Recover a stale catalog once per account; a repeated failure remains visible.
const readingRecoveryOwners = new Set<string>();
const PRIVATE_KEY_PREFIX = 'privateKey:';
const DEVICE_ID_KEY = 'deviceId';

interface ApiDiagnostic {
  reason?: string;
  details: { field?: string; message: string }[];
  fallback: string;
  displayCode?: string;
}

function describeApiError({ reason, details, fallback, displayCode }: ApiDiagnostic) {
  const extra = details.map(({ field, message }) => field ? `${field}: ${systemLabel(message)}` : systemLabel(message))
    .join(getLocale() === 'zh-CN' ? '；' : ', ');
  const description = reason && extra ? translate('{0}（{1}）', systemLabel(reason), extra)
    : reason ? systemLabel(reason) : extra || systemLabel(fallback);
  return displayCode ? `${description} [${displayCode}]` : description;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly path: string;

  readonly #diagnostic: ApiDiagnostic;
  get displayMessage() { return describeApiError(this.#diagnostic); }

  constructor(message: string | ApiDiagnostic, details: { status: number; code?: string; path: string }) {
    const diagnostic = typeof message === 'string' ? { fallback: message, details: [] } : message;
    super(describeApiError(diagnostic));
    this.#diagnostic = diagnostic;
    this.name = 'ApiError';
    this.status = details.status;
    this.code = details.code;
    this.path = details.path;
  }
}

export function getDeviceId(): string {
  const existing = localStorage.getItem(DEVICE_ID_KEY);
  if (existing) return existing;
  const generated = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  localStorage.setItem(DEVICE_ID_KEY, generated);
  return generated;
}

function getCurrentUsername(): string | null {
  const rawUser = localStorage.getItem('user');
  if (!rawUser) return null;

  try {
    const user = JSON.parse(rawUser) as { username?: string };
    return user.username ?? null;
  } catch {
    return null;
  }
}

export function storePrivateKeyForUser(username: string, keyData: JsonWebKey): void {
  const serialized = JSON.stringify(keyData);
  localStorage.setItem(`${PRIVATE_KEY_PREFIX}${getDeviceId()}:${username}`, serialized);
}

export function getPrivateKeyForCurrentUser(): string | null {
  const username = getCurrentUsername();
  return username ? getPrivateKeyForUser(username) : null;
}

export function getPrivateKeyForUser(username: string): string | null {
  if (username) {
    return localStorage.getItem(`${PRIVATE_KEY_PREFIX}${getDeviceId()}:${username}`);
  }

  return null;
}

const operationKeyFor = (owner: string, path: string, options: RequestInit) =>
  JSON.stringify([owner, path, options.method, options.body]);

const bodyReads = new Set(['/snapshot/query', '/snapshot/discussion', '/body-versions/resolve', '/feed/refresh', '/discussion-search']);

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (path === '/points/activity' || path.startsWith('/notifications') || path === '/feed/hidden') return requestCore<T>(path, options);
  const readOnly = bodyReads.has(path.split('?')[0]);
  const queued = options.method && options.method !== 'GET' && path !== '/reading-state'&&!readOnly ? queueCommand(path, options) : null;
  if (queued) return queued as T;
  const writes = !!options.method && options.method !== 'GET'&&!readOnly;
  let explicitRead = path.split('?')[0] === '/message-context' && new URLSearchParams(path.split('?')[1]).has('id');
  if (path.split('?')[0] === '/snapshot/query') {
    try { const ids = JSON.parse(String(options.body ?? '{}')).ids; explicitRead = Array.isArray(ids) && ids.length > 0; }
    catch { /* An invalid query is handled by the server, without opening foreground feedback. */ }
  }
  if (!writes && !explicitRead) return requestCore<T>(path, options);
  const owner = requestOwner();
  const label = explicitRead ? '加载消息' : path === '/commands' ? '发送消息' : path.endsWith('/close-and-settle') ? '提交截止请求'
    : path.endsWith('/votes') ? '提交投票' : path.endsWith('/rounds') ? '发起仲裁'
      : path === '/reading-state' ? '保存阅读状态'
        : path === '/login' ? '登录' : path === '/register' ? '注册' : path === '/logout' ? '退出登录' : '提交操作';
  const operationKey = operationKeyFor(owner, path, options);
  // A corrected login replaces its previous error even when credentials changed.
  const feedbackKey = path === '/login' ? JSON.stringify([owner, path, options.method]) : operationKey;
  const perform = async () => {
    const operation = beginRequestOperation(label, path === '/commands', owner, feedbackKey);
    try {
      const result = await requestCore<T>(path, options, owner);
      operation.finish('confirmed', explicitRead ? '消息数据已返回' : undefined); return result;
    } catch (error) {
      if (path === '/reading-state' && error instanceof ApiError && error.status === 404 && requestOwner() === owner && !readingRecoveryOwners.has(owner)) {
        readingRecoveryOwners.add(owner);
        operation.discard();
        window.dispatchEvent(new Event('gonglun:invalidate-cache'));
        throw new UiError('消息数据已过期，正在重新加载，请稍后重新确认已阅', undefined, { cause: error });
      }
      const cancelled = options.signal?.aborted || (typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError');
      // Leaving a scope cancels its reads intentionally. Release their progress
      // instead of leaving the browser's AbortError as a persistent toast.
      if ((explicitRead && cancelled) || (path === '/login' && error instanceof ApiError && error.code === 'AGREEMENT_REQUIRED')) operation.discard();
      else operation.finish(error instanceof UncertainRequestError ? 'uncertain' : cancelled ? 'cancelled' : 'failed', error instanceof Error ? error : String(error));
      throw error;
    }
  };
  // Reads belong to each navigation's AbortSignal; only writes share a result.
  return writes ? singleRequest(operationKey, perform) : perform();
}

export const getReadingState = () => request<{marks:ReadingMark[]}>('/reading-state');
export const getContact = (id: string, cursor?: string, signal?: AbortSignal) =>
  request<import('@gonglun/core').ContactPage>('/contacts/' + encodeURIComponent(id) + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''), { signal });
export const getContactIdentity = (id: string, signal?: AbortSignal) =>
  request<import('@gonglun/core').Participant>('/contacts/' + encodeURIComponent(id) + '/identity', { signal });
export const getContactActivity = (id: string, section: import('@gonglun/core').ContactSection, cursor?: string, signal?: AbortSignal) =>
  request<import('@gonglun/core').ContactActivity>('/contacts/' + encodeURIComponent(id) + '/activity?' + new URLSearchParams({
    section, ...(cursor && { cursor: String(cursor) }),
  }), { signal });
export const findContacts = (q: string, signal?: AbortSignal) =>
  request<{ people: import('@gonglun/core').ContactCard[] }>('/contacts?' + new URLSearchParams({ q }), { signal });
export const saveContactPolicy = (policy: import('@gonglun/core').ContactPolicy) =>
  request<import('@gonglun/core').ContactPolicy>('/contacts/policy', { method: 'POST', body: JSON.stringify(policy) });
export const blockContact = (userId: string, blocked: boolean) =>
  request<{ blocked: boolean }>('/contacts/block', { method: 'POST', body: JSON.stringify({ userId, blocked }) });
export const getInvitationTasks = (cursor?: string, signal?: AbortSignal) =>
  request<import('@gonglun/core').InvitationTasksPage>('/invitation-tasks' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''), { signal });
export const getInvitations = (box: import('@gonglun/core').InvitationBox, questionId?: string, cursor?: number, signal?: AbortSignal) =>
  request<import('@gonglun/core').InvitationPage>('/invitations?' + new URLSearchParams({
    box, ...(questionId && { questionId }), ...(cursor && { cursor: String(cursor) }),
  }), { signal });
export const getInvitation = (id: string, signal?: AbortSignal, before?: number) =>
  request<import('@gonglun/core').InvitationPage>('/invitations/' + encodeURIComponent(id) +
    (before ? '?before=' + before : ''), { signal });
export const getInvitationCounts = (ids: string[], signal?: AbortSignal) =>
  request<{ counts: Record<string, import('@gonglun/core').InvitationCounts> }>(
    '/invitation-counts?' + new URLSearchParams(ids.map(id => ['id', id])), { signal });
export const getPublicFeed = (cursor?: string, signal?: AbortSignal) =>
  request<FeedPage>(`/public-feed?${new URLSearchParams(cursor ? { cursor } : {})}`, { signal });
export const getDiscussion = (id: string, cursor?: string, signal?: AbortSignal, filter: DiscussionFilter = 'all') =>
  request<DiscussionPage>(`/discussion?${new URLSearchParams({ id, ...(cursor && { cursor }), ...(filter !== 'all' && { filter }) })}`, { signal });
export const getDiscussionPeople = ({ id, revision, section, person, cursor }: import('@gonglun/core').DiscussionPeopleRequest, signal?: AbortSignal) =>
  request<import('@gonglun/core').DiscussionPeoplePage>('/discussion-people?' + new URLSearchParams({
    id, revision: String(revision), section, ...(person && { person }), ...(cursor && { cursor }),
  }), { signal });
export const searchDiscussions = (input: { query: string; field: DiscussionSearchField; cursor?: string; retain?: string[] }, signal?: AbortSignal) =>
  request<DiscussionSearchPage>('/discussion-search', { method: 'POST', body: JSON.stringify(input), signal });
export const getFeed = (mode: FeedMode, cursor?: string, signal?: AbortSignal, window?: { limit: number; retain: string[]; versions?: string[] }) => {
  if (window) return request<FeedPage>('/feed/refresh', { method: 'POST', body: JSON.stringify({ mode, ...window }), signal });
  const query = new URLSearchParams({ mode, limit: '20' });
  if (cursor) query.set('cursor', cursor);
  return request<FeedPage>(`/feed?${query}`, { signal });
};
export const getReducedFeed = (cursor?: string, signal?: AbortSignal) =>
  request<import('@gonglun/core').ReducedFeedPage>(`/feed/hidden${cursor ? '?' + new URLSearchParams({ cursor }) : ''}`, { signal });
export const setFeedHidden = (messageId: string, hidden: boolean) => request<{ok: boolean}>('/feed/hidden', {
  method: 'POST', body: JSON.stringify({ messageId, hidden }),
});
export const resolveBodyVersion=(version:BodyVersion)=>request<{message:CoreMessage}>('/body-versions/resolve',{method:'POST',body:JSON.stringify(version)});
export async function markReading(marks:ReadingMark[]) {
  const saved:ReadingMark[]=[];
  for(let offset=0;offset<marks.length;offset+=500){
    const result=await request<{marks:ReadingMark[]}>('/reading-state', {method:'POST',body:JSON.stringify({marks:marks.slice(offset,offset+500)})});
    saved.push(...result.marks);
  }
  return {marks:saved};
}

async function bodyDigest(serialized: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serialized));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

async function requestCore<T>(path: string, options: RequestInit, owner = requestOwner()): Promise<T> {
  const rehearsal = path === '/commands/preview';
  options.signal?.throwIfAborted();
  const feishu = path.startsWith('/feishu/');
  const douyin = path.startsWith('/auth/douyin/');
  const core = ['/session', '/login', '/register', '/logout'].includes(path) || path.startsWith('/moderation/') || feishu || douyin;
  const url = `${core ? CORE_URL : BASE_URL}${path}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  headers['X-Device-Id'] = getDeviceId();
  const isAuthBootstrap = ['/login', '/register', '/logout', '/auth/signing-key'].includes(path) || douyin;
  const privateReading=path==='/reading-state';
  const privateActivity=path==='/points/activity';
  const sessionAction = path.startsWith('/notifications') || path === '/feed/hidden' || feishu;
  const readOnlySnapshot = bodyReads.has(path.split('?')[0]);
  const relationshipRead = (!options.method || options.method === 'GET') &&
    /^\/(?:discussion|discussion-people|contacts|invitations|invitation-tasks)(?:[/?]|$)/.test(path);
  let identityKey: string | undefined;
  const checkOwner = () => { if (requestOwner() !== owner) throw new DOMException(translate('账户已切换，请重新操作'), 'AbortError'); };
  if (path === '/auth/signing-key' || path === '/logout' || (privateReading||privateActivity||sessionAction)&&options.method==='POST') {
    if (privateActivity||sessionAction) checkOwner();
    if (!csrf) await getSession();
    headers['X-CSRF-Token'] = csrf;
  }
  if (options.method && options.method !== 'GET' && !isAuthBootstrap && !readOnlySnapshot && !privateReading && !privateActivity && !sessionAction) {
    if (!csrf) await getSession();
    headers['X-CSRF-Token'] = csrf;
    const body = JSON.parse(typeof options.body === 'string' ? options.body : '{}');
    try {
      checkOwner();
      const rawKey = getPrivateKeyForCurrentUser();
      if (!rawKey) throw new UiError('本设备缺少签名密钥，请重新登录以绑定当前设备');
      const keyData = JSON.parse(rawKey) as JsonWebKey;
      const bodyHash = await bodyDigest(JSON.stringify(body));
      identityKey = rehearsal ? undefined : JSON.stringify([owner, url, options.method, bodyHash]);
      const requestId = identityKey ? writeRequestIdentity(identityKey, body.requestId) : crypto.randomUUID();
      headers['X-Request-Id'] = requestId;
      const signed = JSON.stringify({ method: options.method, path: new URL(url, location.href).pathname, bodyHash, requestId });
      headers['X-Signed-Payload'] = btoa(String.fromCharCode(...new TextEncoder().encode(signed)));
      headers['X-Signature'] = await signPayloadWithPrivateJwk(signed, keyData);
    } catch (error) {
      throw error instanceof Error ? error : new UiError('签名失败，请重新登录以绑定当前设备');
    }
  }
  // Both attempts consume the body within the deadline and reuse the exact signature.
  const requestSessionVersion = sessionVersion;
  let received!: { response: Response; data: unknown };
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt === 0) { options.signal?.throwIfAborted(); if (identityKey||privateReading||rehearsal) checkOwner(); }
    try {
      options.signal?.throwIfAborted();
      if (identityKey||privateReading||privateActivity||sessionAction||rehearsal) checkOwner();
      received = await fetchJsonWithDeadline(url, { ...options, headers, credentials: 'same-origin' });
      break;
    } catch (error) {
      if (!headers['X-Request-Id']) throw error;
      if (options.signal?.aborted || attempt === 1) { if (rehearsal) throw error; throw new UncertainRequestError(error, headers['X-Request-Id']); }
    }
  }
  const { response: res, data } = received;
  if (rehearsal||privateActivity||sessionAction||relationshipRead) checkOwner();
  if (relationshipRead && requestSessionVersion !== sessionVersion) throw new DOMException(translate('会话已变更，请重新操作'), 'AbortError');
  if (!res.ok) {
    const err = (data ?? {}) as { error?: string; message?: string; code?: string; details?: unknown };
    if ((err.code === 'SESSION_REQUIRED' || err.code === 'ACCOUNT_DISABLED') && requestOwner() === owner && requestSessionVersion === sessionVersion && !['/login','/register'].includes(path)) {
      invalidateSession();
      window.dispatchEvent(new Event('gonglun:session-expired'));
    }
    const details = Array.isArray(err.details) ? err.details.flatMap(entry =>
      typeof entry?.message === 'string' && entry.message
        ? [{ field: typeof entry.field === 'string' ? entry.field : undefined, message: entry.message }] : []) : [];
    // Preserve the meaning of a legacy Feishu 503 across language changes.
    const legacySetup = feishu && !err.code && !details.length &&
      isFeishuSetupRequired({ status: res.status, message: err.error || err.message });
    const displayCode = err.code && !['SESSION_REQUIRED','ACCOUNT_DISABLED'].includes(err.code) ? err.code : undefined;
    const error = new ApiError({ reason: err.error, details, fallback: err.message || res.statusText, displayCode }, {
      status: res.status,
      code: legacySetup ? 'FEISHU_NOT_CONFIGURED' : err.code,
      path,
    });
    if (identityKey && res.status >= 500) throw new UncertainRequestError(error, headers['X-Request-Id']);
    if (identityKey) clearWriteRequestIdentity(identityKey);
    throw error;
  }
  if (identityKey) clearWriteRequestIdentity(identityKey);
  return data as T;
}

type UiSession = Session & { user: Session['user'] & import('../types').User & { publicKey?: string | null } };
export async function getSession(): Promise<UiSession | null> {
  const version = sessionVersion, owner = requestOwner();
  const session = await request<UiSession | null>('/session');
  if (version !== sessionVersion || owner !== requestOwner()) throw new DOMException(translate('会话已变更，请重新操作'), 'AbortError');
  csrf = session?.csrf ?? '';
  return session;
}
export function getNotifications(query: import('@gonglun/core').NotificationQuery = {}, signal?: AbortSignal) {
  const params = new URLSearchParams(Object.entries(query).filter(([,value]) => value !== undefined).map(([key,value]) => [key,String(value)]));
  return request<import('@gonglun/core').NotificationPage>(`/notifications?${params}`, {signal});
}
export const getNotificationSummary = (signal?: AbortSignal) => request<import('@gonglun/core').NotificationSummary>('/notifications/summary', {signal});
export const markNotificationsSeen = (input: import('@gonglun/core').NotificationSeenInput) => request<{ok:true}>('/notifications/seen', {method:'POST',body:JSON.stringify(input)});
export const deleteNotifications = (input: import('@gonglun/core').NotificationDeleteInput) => request<{ok:true}>('/notifications/delete', {method:'POST',body:JSON.stringify(input)});
export const muteNotifications = (targetId:string,muted:boolean) => request<{ok:true}>('/notifications/mute', {method:'POST',body:JSON.stringify({targetId,muted})});
export const getNotificationRecipients = (ids:string[],signal?:AbortSignal) => request<{users:Array<{id:string;username:string}>}>(`/notifications/recipients?ids=${encodeURIComponent(ids.join(','))}`, {signal});
export async function register(data: { username: string; password: string; publicKey?: string; acceptedAgreementVersion: string }) {
  const session = await request<UiSession>('/register', {
    method: 'POST',
    body: JSON.stringify({ ...data, deviceId: getDeviceId() }),
  });
  sessionVersion++;
  csrf = session.csrf;
  return { message: '注册成功', token: 'session', user: session.user };
}

export async function login(data: { username: string; password: string; publicKey?: string; acceptedAgreementVersion?: string }) {
  const session = await request<UiSession>('/login', {
    method: 'POST',
    body: JSON.stringify({ ...data, deviceId: getDeviceId() }),
  });
  sessionVersion++;
  csrf = session.csrf;
  return { message: '登录成功', token: 'session', user: session.user };
}

export type DouyinStatus = {enabled: boolean; pending?: {name: string | null; needsAgreement: boolean; returnTo: string} | null};
export const getDouyinStatus = (signal?: AbortSignal) => requestCore<DouyinStatus>('/auth/douyin/status', {signal});
export const startDouyinLogin = (returnTo: string, hashRouter: boolean) => requestCore<{url:string}>('/auth/douyin/start', {
  method: 'POST', body: JSON.stringify({returnTo, hashRouter}),
});
export async function completeDouyinLogin(name: string, publicKey: string, acceptedAgreementVersion?: string) {
  const session = await requestCore<UiSession>('/auth/douyin/complete', {
    method: 'POST', body: JSON.stringify({name, publicKey, deviceId: getDeviceId(), acceptedAgreementVersion}),
  });
  sessionVersion++;
  csrf = session.csrf;
  return { message: '登录成功', token: 'session', user: session.user };
}

export async function rotateSigningKey(data: { password: string; publicKey: string }) {
  const result = await request<{ message: string; session: UiSession; user: UiSession['user'] }>('/auth/signing-key', {
    method: 'POST',
    body: JSON.stringify({ ...data, deviceId: getDeviceId() }),
  });
  sessionVersion++;
  csrf = result.session.csrf;
  return { ...result, token: 'session' };
}

export function logout() {
  return request<{ message: string }>('/logout', { method: 'POST' }).finally(invalidateSession);
}

export { cancelCommandBatch };
export type { PreparedCommandBatch };
export const prepareCommandBatch = (work: () => Promise<unknown>, previous?: PreparedCommandBatch, reviewContext?: import('@gonglun/core').ReviewContext) => prepareBatch(work, { apiBase: CORE_URL, reviewContext }, previous);
export function previewCommandBatch(prepared: PreparedCommandBatch, parents: string[], signal?: AbortSignal) {
  return requestCore<{ snapshots: import('../data/workbench').WorkbenchSnapshot[]; messageIds: string[]; baseSequence: number }>('/commands/preview', {
    method: 'POST', body: JSON.stringify({ batch: prepared.envelope, parents }), signal,
  }, prepared.context.owner);
}
export function confirmCommandPreview(prepared: PreparedCommandBatch) {
  return commitPreparedBatch(prepared, body => requestCore<CommandCommit>('/commands', { method: 'POST', body: JSON.stringify(body) }, prepared.context.owner));
}
export function withCommandBatch<T>(work: () => Promise<T>, onCommitted?: (commandCount: number) => void, reviewContext?: import('@gonglun/core').ReviewContext): Promise<T> {
  return runCommandBatch(work, body => request('/commands', { method: 'POST', body: JSON.stringify(body) }), onCommitted, { apiBase: CORE_URL, reviewContext });
}
export { pendingDiscussion };
type Receipt = { confirmed: boolean; stopped?: boolean };
type PublicationOutcome = 'missing' | 'confirmed' | 'stopped';
async function publicationOutcome(owner: string, envelope: CommandEnvelope, stop = false): Promise<PublicationOutcome> {
  const version = sessionVersion;
  const digest = await bodyDigest(JSON.stringify(envelope));
  const check = { requestId: envelope.requestId, digest };
  const body = JSON.stringify(check);
  if (owner !== requestOwner() || version !== sessionVersion) return 'missing';
  const result = stop
    ? await requestCore<Receipt>('/commands/stop', { method: 'POST', body }, owner)
    : await requestCore<Receipt>(`/commands/receipt?${new URLSearchParams(check)}`, { cache: 'no-store' }, owner);
  const confirmed = result?.confirmed === true && result.stopped === undefined;
  const stopped = result?.confirmed === false && result.stopped === true;
  if (!confirmed && !stopped) return 'missing';
  // A lost stop response can also be resolved by a later read.
  const stopDigest = await bodyDigest(body);
  if (owner !== requestOwner() || version !== sessionVersion) return 'missing';
  clearWriteRequestIdentity(JSON.stringify([owner, BASE_URL + '/commands', 'POST', digest]));
  clearWriteRequestIdentity(JSON.stringify([owner, BASE_URL + '/commands/stop', 'POST', stopDigest]));
  return confirmed ? 'confirmed' : 'stopped';
}

async function resolvePending(owner: string, envelope: CommandEnvelope, stop: boolean): Promise<PublicationOutcome> {
  const pending = pendingDiscussion(owner);
  if (!pending || JSON.stringify(pending) !== JSON.stringify(envelope)) return 'missing';
  const outcome = await publicationOutcome(owner, envelope, stop);
  if (outcome === 'missing' || !finishVerifiedDiscussion(owner, envelope, outcome)) return 'missing';
  return outcome;
}

export const verifyDiscussion = (owner: string, envelope: CommandEnvelope) => resolvePending(owner, envelope, false);
export const stopDiscussion = (owner: string, envelope: CommandEnvelope) => resolvePending(owner, envelope, true);

export async function withDiscussionBatch<T>(expectedOwner: string, work: () => Promise<T>) {
  let blocked = false;
  try {
    return await runCommandBatch(work, async body => {
      const options = { method: 'POST', body: JSON.stringify(body) };
      try { return await request('/commands', options); }
      catch (error) {
        // A read can settle a lost response. A negative or failed read says
        // nothing about a still-running write and must keep the original ID.
        if (error instanceof UncertainRequestError) {
          // The reader shows an actionable status for this exact request.
          dismissOperationByKey(operationKeyFor(expectedOwner, '/commands', options));
          const outcome = await publicationOutcome(expectedOwner, body).catch(() => 'missing');
          if (outcome === 'confirmed') return {};
          if (outcome === 'stopped') throw new ApiError('这次发送已停止，没有发布或扣点。', {
            status: 409, path: '/commands', code: 'PUBLICATION_STOPPED',
          });
          if (requestOwner() === expectedOwner) window.dispatchEvent(new Event('points-refresh'));
        }
        throw error;
      }
    }, undefined, { apiBase: CORE_URL, expectedOwner });
  } catch (error) {
    blocked = (error as { code?: string })?.code === 'PENDING_DISCUSSION';
    throw error;
  } finally {
    window.dispatchEvent(new CustomEvent('gonglun:discussion-batch', { detail: { blocked, owner: expectedOwner } }));
  }
}

export async function getWorkbenchSnapshot({ signal, ...query }: import('../data/workbench').SnapshotQuery) {
  type Snapshot = import('../data/workbench').WorkbenchSnapshot;
  if (query.mode === 'window') {
    return decodeWorkbenchSnapshot<Snapshot>(await request<Snapshot | CompactSnapshot<Snapshot>>('/snapshot/query?format=compact-v1', {
      method: 'POST', body: JSON.stringify(query), signal,
    }));
  }
  const params = new URLSearchParams({ format: 'compact-v1' });
  // The server still uses bounded keyset pagination. Bundle four pages per
  // round trip without truncating the graph or changing the sync boundary.
  if (query.after === undefined) params.set('batch', '4');
  for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
  return decodeWorkbenchSnapshot<Snapshot>(await request<Snapshot | CompactSnapshot<Snapshot>>(`/snapshot?${params}`, { signal }));
}
export async function getDiscussionSnapshot(query: import('@gonglun/core').DiscussionQuery, signal?: AbortSignal) {
  type Snapshot = import('@gonglun/core').WorkbenchSnapshot;
  return decodeWorkbenchSnapshot<Snapshot>(await request<Snapshot | CompactSnapshot<Snapshot>>('/snapshot/discussion?format=compact-v1', {
    method: 'POST', body: JSON.stringify(query), signal,
  }));
}
export function subscribeChanges(after: number) {
  return new EventSource(`${CORE_URL}/events?after=${after}&mode=cursor`, { withCredentials: true });
}

export function getScope(parent = 'root') {
  return request<import('../types').ScopeView>(`/scope?parent=${encodeURIComponent(parent)}`);
}

export function getMessageContext(messageIds: string[], signal?: AbortSignal) {
  const query = new URLSearchParams();
  for (const id of messageIds) query.append('id', id);
  return request<{ messages: import('../types').Message[]; relations: import('../types').Relation[] }>(`/message-context?${query}`, { signal });
}

export function getMessages(scopeMessageId: string, params?: { page?: number; limit?: number; sinceUpdatedAt?: string; sinceId?: string }) {
  const qs = new URLSearchParams();
  if (params?.page) qs.set('page', String(params.page));
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.sinceUpdatedAt) qs.set('sinceUpdatedAt', params.sinceUpdatedAt);
  if (params?.sinceId) qs.set('sinceId', params.sinceId);
  return request<import('../types').PaginatedResponse<import('../types').Message>>(`/messages?parent=${encodeURIComponent(scopeMessageId)}&${qs}`);
}

export async function getAllMessages(scopeMessageId: string, limit = 200, cursor?: { updatedAt: string; id: string }) {
  const firstPage = await getMessages(scopeMessageId, {
    page: 1,
    limit,
    sinceUpdatedAt: cursor?.updatedAt,
    sinceId: cursor?.id,
  });
  if (firstPage.pagination.totalPages <= 1) return firstPage;
  const pages = await Promise.all(
    Array.from({ length: firstPage.pagination.totalPages - 1 }, (_, index) =>
      getMessages(scopeMessageId, {
        page: index + 2,
        limit,
        sinceUpdatedAt: cursor?.updatedAt,
        sinceId: cursor?.id,
      }),
    ),
  );
  return {
    data: [firstPage, ...pages].flatMap(page => page.data),
    pagination: { ...firstPage.pagination, page: 1, totalPages: 1 },
  };
}

export function createMessage(scopeMessageId: string, data: {
  expectedRuleVersion?: number;
  joinContribution?: {wager:number;recommendation:number};
  kind?: 'TEXT' | 'GOVERNANCE' | 'CODE' | 'ROUND' | 'ROUND_RESULT' | 'OPERATIONS';
  contentType?: 'TEXT' | 'MARKDOWN';
  content?: string;
  stakeAmount?: number;
  recommendation?: number;
  wager?: number;
  selfAgree?: boolean;
  sourceRefs?: Reference[];
  targetMessageId?: string;
  note?: string;
  settlementType?: string;
  relationPayload?: Record<string, unknown>;
}) {
  return request<import('../types').Message>('/messages', {
    method: 'POST',
    body: JSON.stringify({ ...data, parentMessageId: scopeMessageId === 'root' ? undefined : scopeMessageId }),
  });
}

export function getRelations(scopeMessageId: string, params?: { page?: number; limit?: number }) {
  const qs = new URLSearchParams();
  if (params?.page) qs.set('page', String(params.page));
  if (params?.limit) qs.set('limit', String(params.limit));
  return request<import('../types').PaginatedResponse<import('../types').Relation>>(`/relations?parent=${encodeURIComponent(scopeMessageId)}&${qs}`);
}

export function getAttentionUsers(scopeMessageId: string) {
  return request<{ data: Record<string, string[]> }>(`/attention-users?parent=${encodeURIComponent(scopeMessageId)}`);
}

export function createRelation(scopeMessageId: string, data: {
  expectedRuleVersion?: number;
  expectedFollowState?: import('@gonglun/core').DiscussionFollowState;
  questionRefs?: Reference[];
  answerRefs?: Reference[];
  reviewWager?: number;
  joinContribution?: {wager:number;recommendation:number};
  relationType: string;
  sourceMessageId?: string | null;
  targetRefs: import('../types').TargetRef[];
  payload?: import('../types').RelationPayload;
  supersedesRelationId?: string;
  stakeAmount?: number;
  recommendation?: number;
  wager?: number;
  selfAgree?: boolean;
  sourceRefs?: Reference[];
}) {
  return request<import('../types').Relation>('/relations', {
    method: 'POST',
    body: JSON.stringify({ ...data, parentMessageId: scopeMessageId === 'root' ? undefined : scopeMessageId }),
  });
}

export interface ReviewDetail {
  summary: import('@gonglun/core').ModerationSummary;
  snapshot?: CoreMessage;
  target?: import('@gonglun/core').NativeMessageView;
  reviewEligibility?: import('@gonglun/core').ReviewEligibility;
  records: import('@gonglun/core').NativeMessageView[];
  stakes: import('@gonglun/core').ReviewStakeItem[];
  canReview: boolean;
  canAppeal: boolean;
  appealVerdict?: 'pass'|'reject';
  canSettle: boolean;
  restricted?: boolean;
  feePaid?: boolean;
  available?: number;
  costs?: {protocol:number;reviewMinimum:number;appealFee:number;appealDeposit:number;appealTotal:number;reasonTotal?:number;reasonFee?:number;reasonDeposit?:number};
  policy: import('@gonglun/core').ModerationPolicy;
}
export const getReview=(messageId:string,signal?:AbortSignal,revision?:number)=>request<ReviewDetail>(`/moderation/messages/${encodeURIComponent(messageId)}${revision?`?revision=${revision}`:''}`,{signal});
export const getReviewQueue=(before?:string,signal?:AbortSignal)=>request<{items:Array<import('@gonglun/core').ModerationSummary&{author?:{name:string}}>;nextCursor:string|null;policy:import('@gonglun/core').ModerationPolicy}>(`/moderation/queue${before?`?before=${encodeURIComponent(before)}`:''}`,{signal});
export function sendReviewAction(detail:ReviewDetail,action:'review'|'review-appeal'|'review-settle'|'review-finalize',reason='',verdict?:'pass'|'reject',reviewWager?:number){
  if(action==='review-appeal')verdict=detail.appealVerdict??verdict??(detail.summary.status==='approved'?'reject':'pass');
  return createRelation('root',{relationType:action.toUpperCase(),targetRefs:[{kind:'message',messageId:detail.summary.messageId,reference:{messageId:detail.summary.messageId,revision:detail.summary.revision}}],
    payload:{caseId:detail.summary.caseId,reviewRound:detail.summary.round,content:reason,...(verdict?{verdict}:{})},wager:0,recommendation:0,reviewWager});
}

// Update a relation by creating a new version that supersedes the old one.
// The old relation is preserved in the database but marked as superseded.
export function updateRelation(scopeMessageId: string, relationId: string, data: {
  relationType: string;
  targetRefs: import('../types').TargetRef[];
  payload?: import('../types').RelationPayload;
}) {
  return request<import('../types').Relation>('/relations', {
    method: 'POST',
    body: JSON.stringify({
      parentMessageId: scopeMessageId === 'root' ? undefined : scopeMessageId,
      relationType: data.relationType,
      targetRefs: data.targetRefs,
      payload: data.payload,
      supersedesRelationId: relationId,
    }),
  });
}

// Update a relation's targetRefs in-place without creating a new message version.
// Unlike updateRelation (which supersedes), this preserves the relation's ID
// so that external references (stance records, URLs) remain valid.
export function patchRelationTargets(scopeMessageId: string, relationId: string, targetRefs: import('../types').TargetRef[]) {
  return request<import('../types').Relation>(`/relations/${relationId}`, {
    method: 'PATCH',
    body: JSON.stringify({ targetRefs, parentMessageId: scopeMessageId === 'root' ? undefined : scopeMessageId }),
  });
}

// ============================================================
// Points & Rules API (Phase 1)
// ============================================================

export function getPointsBalance() {
  return request<import('../types').PointsBalance>('/points/balance');
}

export function updateUsagePoints(data: { action: 'start' | 'tick'; roundId?: string }, signal?: AbortSignal) {
  return request<import('../types').UsagePointProgress>('/points/activity', { method: 'POST', body: JSON.stringify(data), signal });
}

export function getPointsTransactions(params?: { page?: number; limit?: number; mode?:'history'|'summary';messageId?:string;operationId?:string;day?:string }) {
  const qs = new URLSearchParams();
  if (params?.page) qs.set('page', String(params.page));
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.mode) qs.set('mode', params.mode);
  if (params?.messageId) qs.set('messageId', params.messageId);
  if (params?.operationId) qs.set('operationId', params.operationId);
  if (params?.day) qs.set('day', params.day);
  return request<import('../types').PaginatedResponse<import('../types').PointTransaction>>(`/points/transactions?${qs}`);
}

export function getCurrentRules() {
  return request<import('../types').CurrentRule>('/rules/current');
}

// ============================================================
// Stake API (Phase 2 — read-only; writing via messages/relations)
// ============================================================

export function getMessageStakes(messageId: string, settlementType?: 'TRUTH' | 'VALUE') {
  if (isPendingMessage(messageId)) return Promise.resolve<import('../types').MessageStakes>({ messageId, pool: { lockedPro: 0, lockedCon: 0 }, stakes: [], counts: { pro: 0, con: 0 }, countsByType: { TRUTH: { pro: 0, con: 0 }, VALUE: { pro: 0, con: 0 } } });
  const qs = settlementType ? `?settlementType=${settlementType}` : '';
  return request<import('../types').MessageStakes>(`/messages/${messageId}/stakes${qs}`);
}

// ============================================================
// Settlement API (Phase 3)
// ============================================================

export function createRound(messageId: string, data?: { note?: string; settlementType?: 'TRUTH' | 'VALUE';reference?:import('@gonglun/core').Reference }) {
  return request<import('../types').SettlementRoundItem>(`/messages/${messageId}/rounds`, {
    method: 'POST',
    body: JSON.stringify(data ?? {}),
  });
}

export function getMessageRounds(messageId: string) {
  return request<{ data: import('../types').SettlementRoundItem[] }>(`/messages/${messageId}/rounds`);
}

export function getRoundDetail(roundId: string) {
  return request<import('../types').SettlementRoundItem>(`/rounds/${roundId}`);
}

export function castVote(roundId: string, data: { vote: 'TRUE' | 'FALSE'; amount: number; stanceCorrections?:Record<string,string[]> }) {
  // Value votes return RECOMMEND/ARCHIVE annotations; truth votes return AGREE/DISAGREE.
  return request<import('../types').Relation & { message: string }>(`/rounds/${roundId}/votes`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function closeAndSettle(roundId: string) {
  return request<import('../types').SettlementResult>(`/rounds/${roundId}/close-and-settle`, {
    method: 'POST',
  });
}

// ============================================================
// Stance API (Phase 5)
// ============================================================

export function getUserStances(userId: string, params?: { page?: number; limit?: number; scopeMessageId?: string }) {
  const qs = new URLSearchParams();
  if (params?.page) qs.set('page', String(params.page));
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.scopeMessageId) qs.set('scopeMessageId', params.scopeMessageId);
  return request<import('../types').StanceHistoryResponse>(`/users/${userId}/stances?${qs}`);
}

export function getUser(userId: string) {
  return request<import('../types').User>(`/users/${userId}`);
}

export function getUsers() {
  return request<{ data: import('../types').User[] }>('/users');
}

export function getUserMessages(userId: string, params?: { page?: number; limit?: number }) {
  const qs = new URLSearchParams();
  if (params?.page) qs.set('page', String(params.page));
  if (params?.limit) qs.set('limit', String(params.limit));
  return request<import('../types').PaginatedResponse<import('../types').Message>>(`/users/${userId}/messages?${qs}`);
}

export async function getAllUserMessages(userId: string, limit = 200) {
  const firstPage = await getUserMessages(userId, { page: 1, limit });
  if (firstPage.pagination.totalPages <= 1) return firstPage;
  const pages = await Promise.all(
    Array.from({ length: firstPage.pagination.totalPages - 1 }, (_, index) =>
      getUserMessages(userId, { page: index + 2, limit }),
    ),
  );
  return {
    data: [firstPage, ...pages].flatMap(page => page.data),
    pagination: { ...firstPage.pagination, page: 1, totalPages: 1 },
  };
}

// ============================================================
// Audit Log API (Phase 6)
// ============================================================

export function getAuditLogs(params?: { scopeMessageId?: string; page?: number; limit?: number; action?: string; actorId?: string; entityType?: string; entityId?: string }) {
  const qs = new URLSearchParams();
  if (params?.scopeMessageId) qs.set('scopeMessageId', params.scopeMessageId);
  if (params?.page) qs.set('page', String(params.page));
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.action) qs.set('action', params.action);
  if (params?.actorId) qs.set('actorId', params.actorId);
  if (params?.entityType) qs.set('entityType', params.entityType);
  if (params?.entityId) qs.set('entityId', params.entityId);
  return request<import('../types').PaginatedResponse<import('../types').AuditLogEntry>>(`/audit-logs?${qs}`);
}

// ============================================================
// Revenue API (Phase 6)
// ============================================================

export function getRevenuePool() {
  return request<import('../types').RevenuePoolData>('/revenue/pool');
}

export function getRevenueDistributions(params?: { page?: number; limit?: number }) {
  const qs = new URLSearchParams();
  if (params?.page) qs.set('page', String(params.page));
  if (params?.limit) qs.set('limit', String(params.limit));
  return request<import('../types').PaginatedResponse<import('../types').RevenueDistributionItem>>(`/revenue/distributions?${qs}`);
}

// ============================================================
// Tag API
// ============================================================

export interface TagCountsResponse {
  counts: Record<string, Record<string, number>>;
}

export function getMessageTagCounts(scopeMessageId: string) {
  return request<TagCountsResponse>(`/tag-counts?parent=${encodeURIComponent(scopeMessageId)}`);
}

// ============================================================
// Export API
// ============================================================

export interface ExportData {
  meetingIntegrity?: 1;
  meeting?: { version: 1; id: string; baseIds: string[]; baseHash: string; nativeRelations?: true };
  format?: 'gonglun-2' | 'gonglun-view-3';
  journal?: import('@gonglun/core').JournalManifest;
  formatVersion: number;
  exportedAt: string;
  scope: import('../types').ScopeView;
  viewerUsername?: string | null;
  users?: import('../types').User[];
  stakes?: import('../data/workbench').WorkbenchSnapshot['stakes'];
  tagCounts?: import('../data/workbench').WorkbenchSnapshot['tagCounts'];
  attentionUsers?: import('../data/workbench').WorkbenchSnapshot['attentionUsers'];
  view?: {
    username: string | null;
    mode: 'list' | 'graph';
    messageFilter: import('../components/MessageFilterPanel').MessageFilterSettings;
    homeFilter: import('../components/HomeFilterPanel').HomeFilterMode | null;
    cleanFilters: import('../types').CleanFilterRule[];
    classificationId: string | null;
    discussion?: { mode: 'graph' | 'discussion'; collapsed: string[] };
  };
  messages: Array<Partial<Pick<import('../types').Message, 'sequence' | 'revision' | 'parts' | 'state' | 'spending' | 'executedStance' | 'restricted' | 'restrictedStance' | 'restrictedReviewTargets' | 'restrictedReviewSummaries'>> & {
    id: string;
    kind: string;
    contentType: string | null;
    content: string | null;
    createdAt: string;
    authorId: string;
    author: string;
    quoteSourceId?: string | null;
    quotedText?: string | null;
    quotedTextHash?: string | null;
    quoteContextBefore?: string | null;
    quoteContextAfter?: string | null;
    targetRefs?: unknown;
    relationPayload?: unknown;
    relationType?: string | null;
    sourceMessageId?: string | null;
    supersededBy?: string | null;
  }>;
  relations: Array<{
    id: string;
    relationType: string | null;
    sourceMessageId: string | null;
    targetRefs: unknown;
    payload: unknown;
    createdAt: string;
    authorId: string;
    author: string;
    supersededBy: string | null;
  }>;
}

export function exportMessages(scopeMessageId: string) {
  return request<ExportData>(`/export?parent=${encodeURIComponent(scopeMessageId)}`);
}

export type ExportUpdateData = Omit<ExportData, 'format'> & {
  format: 'gonglun-2-update';
  regionId: string;
  ledgerId: string;
  base: import('@gonglun/core').ArchiveCheckpoint;
  changes: import('@gonglun/core').Change[];
  journal: import('@gonglun/core').JournalManifest;
};

export function updateExportMessages(scopeMessageId: string, base: import('@gonglun/core').ArchiveCheckpoint) {
  const query = new URLSearchParams({ parent: scopeMessageId, after: String(base.sequence), baseCount: String(base.entryCount),
    baseHash: base.hash, regionId: base.regionId, ledgerId: base.ledgerId });
  return request<ExportUpdateData>(`/export?${query}`);
}

export const getFeishuStatus = (signal?: AbortSignal) => requestCore<{ enabled: boolean }>('/feishu/status', { signal });

type FeishuSource = import('../utils/feishuMeetingSource').FeishuMeetingSource;
type FeishuDelta = import('@gonglun/core').FeishuMeetingDelta;
export type FeishuOpenOptions = { initialize: true; privateMeeting?: true };

async function feishuRequest<T>(action: 'open' | 'read' | 'append', source: FeishuSource,
  invite: string | undefined, args: Partial<FeishuOpenOptions> & { cursor?: string; delta?: FeishuDelta }, signal?: AbortSignal) {
  const result = await requestCore<T & { integrity?: number }>(`/feishu/meeting/${action}`, {
    method: 'POST', signal, body: JSON.stringify({ baseToken: source.baseToken, tableId: source.tableId, invite, ...args }),
  });
  if (action !== 'open' && result.integrity !== 1) throw new UiError('请更新飞书讨论服务以验证发言。');
  return result as T;
}

export function openFeishuMeeting(source: FeishuSource, invite?: string, signal?: AbortSignal, options?: FeishuOpenOptions) {
  return feishuRequest<import('@gonglun/core').FeishuMeetingIdentity>('open', source, invite, options ?? {}, signal);
}

export function readFeishuMeeting(source: FeishuSource, invite?: string, cursor?: string, signal?: AbortSignal) {
  return feishuRequest<import('@gonglun/core').FeishuMeetingPage>('read', source, invite, { cursor }, signal);
}

export function appendFeishuMeeting(source: FeishuSource, invite: string | undefined, delta: FeishuDelta, signal?: AbortSignal) {
  return feishuRequest<{ delta: FeishuDelta }>('append', source, invite, { delta }, signal);
}

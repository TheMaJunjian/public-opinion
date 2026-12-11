import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { clockMarker, type PointReceipt } from '@gonglun/core';
import { gitPointFixture } from './gitPointFixture';
import GitPointsWallet from '../components/GitPointsWallet';
import { useGitUsageClock } from '../hooks/useGitUsageClock';
import { clearGitPointsSession, GitRepositoryPoints, type GitPointsPolicy, type GitPointsView } from '../utils/gitRepositoryPoints';
import * as archiveCache from '../utils/exportViewerCache';
import { pointProofScope, readPointProofHead } from '../utils/gitPointProofs';

const repository = 'https://github.com/group/room', api = 'https://api.github.com/repos/group/room';
const user = {id:14, login:'member', speakerId:'speaker'};
const policy: GitPointsPolicy = {version:3, repositoryId:19, journal:83, journalId:9083, fee:1, activatedAt:'2026-01-01T00:00:00Z'};
afterEach(() => { cleanup(); clearGitPointsSession(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('shows the time rule and links paged income history to its Issues for every account', async () => {
  const client = new GitRepositoryPoints({repository,issue:9}, 'fixture');
  const row: PointReceipt = {id:'usage-8',kind:'usage',actor:14,user:14,issue:27,comment:87,at:policy.activatedAt,
    amount:3,accepted:true,balance:3,ruleVersion:3,reason:'使用公论计时贡献'};
  const history = vi.spyOn(client,'history').mockImplementation(async (_,page) => [{...row,issue:page===2?27:9}]);
  render(<GitPointsWallet view={{client,policy,user,pending:0,balance:{available:3,locked:0,count:51}}} refresh={() => {}}/>);
  expect(screen.getByText(/当天第 1 点等 1 秒/)).toBeVisible();
  expect(screen.queryByRole('button',{name:'发放贡献点'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'收支明细'}));
  expect(await screen.findByRole('link',{name:/#27.*使用公论计时贡献/})).toHaveAttribute('href',repository+'/issues/27#issuecomment-87');
  fireEvent.click(screen.getByRole('button',{name:'较早记录'}));
  expect(await screen.findByRole('link',{name:/#9/})).toBeVisible();
  expect(history.mock.calls.map(args=>args[1])).toEqual([2,1]);
});

it('starts automatically for a connected account, posts each round into the repository journal', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-11T02:00:00Z'));
  const client = new GitRepositoryPoints({repository,issue:9}, 'fixture');
  const requests: string[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer fixture');
    if (url.startsWith('https://api.github.com/user/repos?')) return Response.json([{id:19}]);
    const body = JSON.parse(String(init.body)).body as string;
    requests.push(body.split('\n')[0]);
    expect(Object.keys(JSON.parse(body.split('\n')[1])).sort()).toEqual(['beat','repositoryId','round']);
    expect(init.method).toBe('POST');
    expect(url).toBe(api + '/issues/83/comments');
    const at = new Date().toISOString();
    return Response.json({id:requests.length,user:{...user,type:'User'},author_association:'MEMBER',body,created_at:at,
      updated_at:at}, {status:201});
  });
  vi.stubGlobal('fetch',fetch);
  const view: GitPointsView = {client, policy, user, pending:0, balance:{available:0,locked:0,count:0}};
  const hook = renderHook(({current}) => useGitUsageClock(current), {initialProps:{current:{...view,user:undefined} as GitPointsView}});
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => hook.rerender({current:view}));
  expect(requests).toEqual([clockMarker.trim()]);
  await act(async () => { await vi.advanceTimersByTimeAsync(1150); });
  expect(requests).toEqual([clockMarker.trim(),clockMarker.trim()]);
  expect(hook.result.current?.waitSeconds).toBe(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(2200); });
  expect(requests).toEqual([clockMarker.trim(),clockMarker.trim(),clockMarker.trim()]);
  expect(hook.result.current?.waitSeconds).toBe(3);
  hook.unmount();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(requests).toHaveLength(3);
});

it('leaves a signed-in outside reader in read-only mode without posting a clock comment', async () => {
  const client = new GitRepositoryPoints({repository,issue:9}, 'fixture');
  const fetch = vi.fn().mockResolvedValue(Response.json([]));
  vi.stubGlobal('fetch',fetch);
  const view: GitPointsView = {client,policy,user,pending:0,balance:{available:0,locked:0,count:0}};
  const hook = renderHook(() => useGitUsageClock(view));
  await act(async () => {});
  expect(hook.result.current?.message).toContain('只读阅览');
  fireEvent(window,new Event('online'));
  expect(fetch.mock.calls.map(([,init]) => init.method)).toEqual(['GET']);
});

it('stops when setup exists but its journal cannot be verified', async () => {
  const client = new GitRepositoryPoints({repository,issue:9}, 'fixture');
  const signal = new AbortController().signal;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({name:'gonglun-points'}))
    .mockResolvedValueOnce(Response.json({id:19})).mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({}, {status:404})));
  await expect(client.policy(signal)).rejects.toThrow('计时 Issue');
  expect(await client.policy(signal)).toBeNull();
});

it('ignores balance files and pauses after deletion when browser storage could only keep a fingerprint', async () => {
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto);
  const source = {repository, issue:9}, github = gitPointFixture(repository,19,user);
  const begun = Date.parse('2026-12-11T02:00:00Z');
  github.beat(begun); github.beat(begun+1000);
  let hiddenLabel = false;
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes('/contents/')) return Response.json({available:99999,accepted:true});
    if (hiddenLabel && url.includes('/labels/')) return Response.json({}, {status:404});
    const response = github.route(url,init);
    if (!response) throw Error('Unexpected evidence URL');
    // Fix GitHub's clock independently of the test runner's wall clock.
    response.headers.set('date', new Date(begun + 1000).toUTCString());
    return response;
  });
  vi.stubGlobal('fetch',fetch);
  const signal = new AbortController().signal;
  const client = new GitRepositoryPoints(source,'fixture');
  const policy = (await client.policy(signal))!;
  await client.refresh(signal);
  expect(await client.view(policy,user,signal)).toMatchObject({balance:{available:1}, backupUnavailable:true});
  expect(await client.receipt(user.id,'manual-grant',signal)).toBeUndefined();
  hiddenLabel = true;
  expect((await client.policy(signal))?.journalId).toBe(policy.journalId);
  expect(fetch.mock.calls.some(([url])=>url.includes('/contents/'))).toBe(false);
  github.rows.pop();
  const reopened = new GitRepositoryPoints(source,'');
  await reopened.policy(signal);
  await expect(reopened.refresh(signal)).rejects.toThrow('历史不一致');
  await expect(reopened.account(user.id,signal)).rejects.toThrow('核对');
});

async function browserWithProofs() {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto);
  const github = gitPointFixture(repository, 19, user);
  const start = Date.parse('2026-12-11T02:00:00Z');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const response = github.route(url, init);
    if (!response) throw Error('Unexpected test request');
    response.headers.set('date', new Date(start + 5 * 3600_000).toUTCString());
    return response;
  }));
  const signal = new AbortController().signal;
  const open = async (issue: number) => {
    const client = new GitRepositoryPoints({ repository, issue }, '');
    const policy = (await client.policy(signal))!;
    return {client, policy};
  };
  return {github, start, signal, open};
}

it('recovers a multi-block history in another Issue after reopening, then counts new rounds exactly once', async () => {
  const {github, start, signal, open} = await browserWithProofs();
  let time = start;
  github.beat(time);
  for (let round = 1; round <= 130; round++) github.beat(time += round * 1000);
  const {client, policy} = await open(9);
  await client.refresh(signal);
  expect(await client.account(user.id, signal)).toMatchObject({available:130, count:130});
  const scope = pointProofScope(repository, policy);
  expect((await readPointProofHead(scope, signal))?.checkpoint.count).toBe(131);
  // Only persisted browser data survives a restart.
  const pinKey = 'gonglun:repository-points:verified:' + repository;
  const saved = localStorage.getItem(pinKey)!;
  clearGitPointsSession();
  localStorage.setItem(pinKey, saved);
  const missing = github.rows.splice(1, 60);
  const last = github.rows.pop()!;
  const {client: reopened} = await open(22);
  await reopened.refresh(signal);
  expect(await reopened.account(user.id, signal)).toMatchObject({available:130, count:130});
  const view = await reopened.view(policy, user, signal);
  expect(view.recovered?.size).toBe(61);
  expect(view.recovered?.get(last.id)).toEqual({comment:last.id, issue:83, kind:'beat', edited:false});
  render(<GitPointsWallet view={view} refresh={() => {}}/>);
  fireEvent.click(screen.getByText('已从本机凭据恢复 61 条记录'));
  fireEvent.click(within(screen.getByRole('navigation', {name:'恢复凭据分页'})).getByRole('button', {name:'下一页'}));
  expect(screen.getByText('第 2 / 2 页')).toBeVisible();
  expect(screen.getAllByRole('link', {name:'查看所在 Issue'}).at(-1)).toHaveAttribute('href', repository + '/issues/83');
  github.beat(time + 131_000, last.id);
  await reopened.refresh(signal);
  await reopened.refresh(signal);
  expect(await reopened.account(user.id, signal)).toMatchObject({available:131, count:131});
  expect((await readPointProofHead(scope, signal))?.checkpoint.count).toBe(132);
  const {client: later} = await open(30);
  await later.refresh(signal);
  expect(later.recoveredProofs?.size).toBe(61);
  expect(await later.account(user.id, signal)).toMatchObject({available:131, count:131});
  github.rows.push({...last, body:'计时评论已修改', updated_at:new Date(time + 132_000).toISOString()});
  await later.refresh(signal);
  expect(later.recoveredProofs?.get(last.id)?.edited).toBe(true);
  github.rows.pop();
  github.rows.push(...missing, last);
  await later.refresh(signal, true);
  expect(later.recoveredProofs?.size).toBe(0);
  expect(await later.account(user.id, signal)).toMatchObject({available:131, count:131});
});

it.each(['damaged', 'missing'])('keeps the old fingerprint and pauses on a %s local block until the original returns', async mode => {
  const {github, start, signal, open} = await browserWithProofs();
  github.beat(start);
  github.beat(start + 1000);
  const {client, policy} = await open(9);
  await client.refresh(signal);
  const pinKey = 'gonglun:repository-points:verified:' + repository;
  const saved = localStorage.getItem(pinKey);
  const scope = pointProofScope(repository, policy);
  const blockKey = scope + ':' + (await readPointProofHead(scope, signal))!.seal;
  if (mode === 'missing') await archiveCache.withArchiveStore('readwrite', store => store.delete(blockKey));
  else await archiveCache.withArchiveStore('readwrite', store => {
    const read = store.get(blockKey);
    read.onsuccess = () => {
      const block = read.result;
      // Even an extra field outside the accounting fingerprint invalidates the original copy.
      block.records[1].available = 9999;
      store.put(block, blockKey);
    };
    return read;
  });
  const original = github.rows.pop()!;
  const {client: reopened} = await open(9);
  await expect(reopened.refresh(signal)).rejects.toThrow('历史不一致');
  await expect(reopened.account(user.id, signal)).rejects.toThrow('核对');
  expect(localStorage.getItem(pinKey)).toBe(saved);
  github.rows.push(original);
  const {client: healthy} = await open(9);
  await healthy.refresh(signal, true);
  expect(healthy.recoveredProofs?.size).toBe(0);
  github.rows.pop();
  await healthy.refresh(signal, true);
  expect(healthy.recoveredProofs?.has(original.id)).toBe(true);
  expect((await healthy.account(user.id, signal)).available).toBe(1);
});

it('combines a saved prefix with live records after a quota failure only if the latest fingerprint still matches', async () => {
  const {github, start, signal, open} = await browserWithProofs();
  github.beat(start);
  const first = github.beat(start + 1000);
  const [{client, policy}, {client: secondTab}] = await Promise.all([open(9), open(20)]);
  await Promise.all([client.refresh(signal), secondTab.refresh(signal)]);
  const scope = pointProofScope(repository, policy);
  const original = await readPointProofHead(scope, signal);
  expect(original?.checkpoint.count).toBe(2);
  const store = archiveCache.withArchiveStore;
  const quota = vi.spyOn(archiveCache, 'withArchiveStore').mockImplementation((mode, request, signal) =>
    mode === 'readwrite' ? Promise.reject(new DOMException('Storage full', 'QuotaExceededError')) : store(mode, request, signal));
  const second = github.beat(start + 3000);
  await client.refresh(signal);
  expect(await client.view(policy, user, signal)).toMatchObject({balance:{available:2}, backupUnavailable:true});
  quota.mockRestore();
  github.rows.splice(1, 2);
  const {client: reopened} = await open(9);
  await expect(reopened.refresh(signal)).rejects.toThrow('历史不一致');
  expect(await readPointProofHead(scope, signal)).toEqual(original);
  github.rows.push(second);
  await reopened.refresh(signal, true);
  expect(await reopened.view(policy, user, signal)).toMatchObject({balance:{available:2}, backupUnavailable:false});
  expect([...reopened.recoveredProofs!.keys()]).toEqual([first.id]);
  expect((await readPointProofHead(scope, signal))?.checkpoint.count).toBe(3);
});

it('repairs a broken local index using the separately pinned original records', async () => {
  const {github, start, signal, open} = await browserWithProofs();
  github.beat(start);
  const earned = github.beat(start + 1000);
  const {client, policy} = await open(9);
  await client.refresh(signal);
  const scope = pointProofScope(repository, policy);
  const saved = await readPointProofHead(scope, signal);
  await archiveCache.withArchiveStore('readwrite', store => store.put({seal: 'damaged'}, scope));
  github.rows.pop();
  const {client: reopened} = await open(22);
  await reopened.refresh(signal);
  expect((await reopened.view(policy, user, signal)).backupUnavailable).toBe(false);
  expect(reopened.recoveredProofs?.has(earned.id)).toBe(true);
  expect((await reopened.account(user.id, signal)).available).toBe(1);
  expect(await readPointProofHead(scope, signal)).toEqual(saved);
});

it('rechecks a slower tab against a newer completed sync without overwriting the newer receipts', async () => {
  const {github, start, signal, open} = await browserWithProofs();
  github.beat(start);
  github.beat(start + 1000);
  const [{client: slow}, {client: fast, policy}] = await Promise.all([open(9), open(22)]);
  const fetchRemote = fetch;
  let observed!: () => void, release!: () => void;
  const pending = new Promise<void>(resolve => { observed = resolve; });
  const released = new Promise<void>(resolve => { release = resolve; });
  let delayFirst = true;
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    const response = await fetchRemote(...args);
    if (delayFirst && String(args[0]).includes('/issues/comments?')) {
      delayFirst = false;
      observed();
      await released;
    }
    return response;
  });
  const oldRead = slow.refresh(signal);
  await pending;
  github.beat(start + 3000);
  try { await fast.refresh(signal); } finally { release(); }
  await oldRead;
  expect((await slow.account(user.id, signal)).available).toBe(2);
  expect(await slow.account(user.id, signal)).toEqual(await fast.account(user.id, signal));
  expect((await readPointProofHead(pointProofScope(repository, policy), signal))?.checkpoint.count).toBe(3);
});

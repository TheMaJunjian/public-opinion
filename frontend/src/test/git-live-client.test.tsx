import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { gitUsagePointMs, gitUsageReportMs } from '@gonglun/core';
import { useGitUsageClock } from '../hooks/useGitUsageClock';
import { GitLiveClient } from '../utils/gitLiveClient';
import type { GitPointsView } from '../utils/gitRepositoryPoints';

afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();});

it('reports foreground duration at the first minute, five-minute intervals and tab boundaries',async()=>{
  vi.useFakeTimers();
  vi.spyOn(Math,'random').mockReturnValue(0);
  let hidden=false;
  vi.spyOn(document,'hidden','get').mockImplementation(()=>hidden);
  const report=vi.fn<GitLiveClient['report']>().mockResolvedValue({duration:0,available:0});
  const view={user:{id:1},member:true,policy:{version:4,journalId:10,service:{}},client:{live:{report}}} as unknown as GitPointsView;
  const notify=vi.fn(), hook=renderHook(()=>useGitUsageClock(view,notify));
  const advance=async(ms:number)=>{await act(async()=>{await vi.advanceTimersByTimeAsync(ms);});};
  await advance(0);expect(report.mock.calls.map(([,action])=>action)).toEqual(['start']);
  await advance(gitUsagePointMs-1);expect(report).toHaveBeenCalledTimes(1);
  await advance(151);await advance(gitUsageReportMs);
  expect(report.mock.calls.map(([,action])=>action)).toEqual(['start','tick','tick']);
  expect(notify).toHaveBeenCalledTimes(2);
  const visibility=async(value:boolean)=>{hidden=value;await act(async()=>{document.dispatchEvent(new Event('visibilitychange'));});};
  await visibility(true);await advance(3*gitUsageReportMs);
  expect(report.mock.calls.map(([,action])=>action)).toEqual(['start','tick','tick','stop']);
  await visibility(false);hook.unmount();await advance(0);
  expect(report.mock.calls.slice(4).map(([,action])=>action)).toEqual(['start','stop']);
  expect(report.mock.calls[0][0]).not.toBe(report.mock.calls[4][0]);
});
it('rejects a repository service on a different origin before transmitting credentials',()=>{
  const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
  expect(()=>new GitLiveClient({repository:'https://github.com/org/room',issue:1},
    {origin:'https://elsewhere.example',since:new Date().toISOString(),legacy:false},'fixture')).toThrow('登记');
  expect(fetch).not.toHaveBeenCalled();
});

it('waits for a live frame, detects a silent stream and catches up on the same Issue after a retry', async () => {
  vi.useFakeTimers();
  const stop = new AbortController(), changed = vi.fn(), connection = vi.fn();
  const subscriptions: number[] = [];
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const frame = async (text: string) => {
    stream.enqueue(new TextEncoder().encode(text + '\n\n'));
    await vi.advanceTimersByTimeAsync(0);
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const after = Number(url.searchParams.get('after'));
    if (url.pathname.endsWith('/messages')) {
      if (after === 7) return Response.json(Array.from({length:100},(_,i)=>({seq:8+i})));
      return Response.json([{seq: after + 1}]);
    }
    subscriptions.push(after);
    return new Response(new ReadableStream({
      start(controller) {
        stream = controller;
        init.signal!.addEventListener('abort', () => controller.error(new Error('disconnected')), {once:true});
      },
    }));
  }));
  const client = new GitLiveClient({repository:'https://github.com/org/room',issue:1},
    {origin: location.origin, since: new Date().toISOString(), legacy:false}, 'fixture');
  client.resume(5);
  const listening = client.listen(stop.signal, changed, connection);
  await vi.advanceTimersByTimeAsync(0);
  expect(connection).not.toHaveBeenCalled();
  await frame(': connected');
  await frame('event: batches\ndata: [{"seq":6}]');
  expect(await client.messages(5, stop.signal)).toEqual([{seq:6}]);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(20_000);
  await frame(': keepalive');
  await vi.advanceTimersByTimeAsync(59_999);
  expect(connection.mock.calls).toEqual([['connected']]);
  await vi.advanceTimersByTimeAsync(1);
  expect(connection).toHaveBeenLastCalledWith('reconnecting');
  expect(await client.messages(6, stop.signal)).toEqual([{seq:7}]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(subscriptions).toEqual([5,7]);
  await frame('event: catchup\ndata: {}');
  expect(connection).toHaveBeenLastCalledWith('connected');
  // A full catch-up page does not prove that the live cursor is current.
  expect(await client.messages(7, stop.signal)).toHaveLength(100);
  expect(await client.messages(107, stop.signal)).toEqual([{seq:108}]);
  expect(await client.messages(108, stop.signal)).toEqual([]);
  stop.abort();
  await listening;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(subscriptions).toHaveLength(2);
  expect(connection).toHaveBeenCalledTimes(3);
});

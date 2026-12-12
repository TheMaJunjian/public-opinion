import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { gitUsagePointMs, gitUsageReportMs } from '@gonglun/core';
import { useGitUsageClock } from '../hooks/useGitUsageClock';
import { GitHistoryBehind, GitLiveClient } from '../utils/gitLiveClient';
import type { GitPointsView } from '../utils/gitRepositoryPoints';

afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();});

it('catches up while streams are full and reconnects with the updated cursor after the server cooldown',async()=>{
  vi.useFakeTimers();
  vi.spyOn(Math,'random').mockReturnValue(0);
  const stop=new AbortController(), state=vi.fn();
  const requests=vi.fn()
    .mockResolvedValueOnce(new Response(null,{status:429,headers:{'X-Gonglun-Stream-Mode':'poll','Retry-After':'180'}}))
    .mockResolvedValueOnce(Response.json([{seq:1}]))
    .mockResolvedValueOnce(Response.json([{seq:1},{seq:2}]))
    .mockImplementationOnce(async (_url:string,init:RequestInit)=>new Response(new ReadableStream({start(controller){
      controller.enqueue(new TextEncoder().encode(': connected\n\n'));
      init.signal!.addEventListener('abort',()=>controller.close(),{once:true});
    }})));
  vi.stubGlobal('fetch',requests);
  const client = new GitLiveClient({repository:'https://github.com/org/project',issue:2},
    {origin:location.origin,since:new Date().toISOString(),legacy:false},'');
  const listening=client.listen(stop.signal,vi.fn(),state);
  await vi.advanceTimersByTimeAsync(21_000);
  expect(state).toHaveBeenCalledWith('polling');
  expect(await client.messages(0,stop.signal)).toEqual([{seq:1}]);
  expect(requests.mock.calls[1][0]).toContain('&poll=1');
  expect(await client.messages(0,stop.signal,true)).toEqual([{seq:1},{seq:2}]);
  expect(requests.mock.calls[2][0]).not.toContain('poll=1');
  await vi.advanceTimersByTimeAsync(158_999);
  expect(requests).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(1);
  expect(requests.mock.calls[3][0]).toContain('events?after=2');
  expect(state).toHaveBeenLastCalledWith('connected');
  expect(await client.messages(2,stop.signal)).toEqual([]);
  requests.mockResolvedValueOnce(Response.json({code:'GIT_HISTORY_BEHIND',error:'缺少历史'},{status:409}));
  await expect(client.messages(2,stop.signal,true)).rejects.toBeInstanceOf(GitHistoryBehind);
  stop.abort();
  await listening;
  expect(vi.getTimerCount()).toBe(0);
});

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

it('reuses a complete usage reply and keeps a new publication from being overwritten by an old tick',async()=>{
  const stop = new AbortController(), client = new GitLiveClient({repository:'https://github.com/org/project',issue:1},
    {origin:location.origin,since:new Date().toISOString(),legacy:false},'fixture');
  const requests = vi.fn().mockResolvedValueOnce(Response.json({duration:60001,available:5,count:4}));
  vi.stubGlobal('fetch',requests);
  await client.report('id','tick',stop.signal);
  expect(await client.balance(stop.signal)).toMatchObject({member:true,account:{available:5,count:4,locked:0}});
  expect(requests).toHaveBeenCalledOnce();
  requests.mockResolvedValueOnce(Response.json({duration:120000,available:6,count:4}))
    .mockResolvedValueOnce(Response.json({member:true,account:{available:3,count:5}}));
  const late=client.report('id','tick',stop.signal);
  client.refreshWallet();
  await late;
  expect((await client.balance(stop.signal)).account?.available).toBe(3);
});

it('retries a transient gateway failure with the same session and recovers an accepted post from its receipt',async()=>{
  vi.useFakeTimers();
  const signal=new AbortController().signal;
  const client=new GitLiveClient({repository:'https://github.com/org/project',issue:2},
    {origin:location.origin,since:new Date().toISOString(),legacy:false},'fixture');
  const unavailable=()=>new Response('gateway failed',{status:502});
  const session=crypto.randomUUID(), post=crypto.randomUUID();
  const requests=vi.fn().mockResolvedValueOnce(unavailable())
    .mockResolvedValueOnce(Response.json({available:5,count:1,duration:300001}))
    .mockResolvedValueOnce(unavailable())
    .mockResolvedValueOnce(Response.json({accepted:true,balance:4}))
    .mockResolvedValueOnce(Response.json({code:'GIT_ARCHIVE_PAUSED',error:'已暂停'},{status:503}));
  vi.stubGlobal('fetch',requests);
  const pending=client.report(session,'tick',signal);
  await vi.advanceTimersByTimeAsync(2000);
  expect(await pending).toMatchObject({available:5});
  expect(requests.mock.calls[0][1].body).toEqual(requests.mock.calls[1][1].body);
  const publishing=client.publish({format:'gonglun-meeting-delta',version:1,meetingId:'test',baseHash:'test',
    entries:[{id:'local:'+post,at:new Date().toISOString(),speaker:'user',speakerId:'id',type:'text',text:'hello'}]},1,signal);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await publishing).toMatchObject({accepted:true,balance:4});
  expect(requests.mock.calls[3][0]).toContain('/receipt?id=publish-'+post);
  await expect(client.report(session,'tick',signal)).rejects.toThrow('已暂停');
  expect(requests).toHaveBeenCalledTimes(5);
});

it('releases a hidden stream, resumes on return and does not reconnect while cached in the background',async()=>{
  vi.useFakeTimers();
  let hidden = false;
  vi.spyOn(document,'hidden','get').mockImplementation(()=>hidden);
  const stop=new AbortController(), signals: AbortSignal[]=[], changed=vi.fn();
  vi.stubGlobal('fetch',vi.fn(async (url:string,init:RequestInit) => {
    expect(url).toContain('compact=1');
    signals.push(init.signal!);
    return new Response(new ReadableStream({start(controller){
      controller.enqueue(new TextEncoder().encode(': connected\n\n'));
      init.signal!.addEventListener('abort',()=>controller.close(),{once:true});
    }}));
  }));
  const client = new GitLiveClient({repository:'https://github.com/org/project',issue:2},
    {origin:location.origin,since:new Date().toISOString(),legacy:false},'');
  const listening=client.listen(stop.signal,changed,vi.fn());
  const visibility=(value:boolean)=>{hidden=value;document.dispatchEvent(new Event('visibilitychange'));};
  await vi.advanceTimersByTimeAsync(0);
  visibility(true);
  await vi.advanceTimersByTimeAsync(5_000);
  visibility(false);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(signals[0].aborted).toBe(false);
  visibility(true);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(signals[0].aborted).toBe(true);
  expect(signals).toHaveLength(1);
  visibility(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(signals).toHaveLength(2);
  expect(changed).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event('pagehide'));
  await vi.advanceTimersByTimeAsync(120_000);
  expect(signals[1].aborted).toBe(true);
  expect(signals).toHaveLength(2);
  window.dispatchEvent(new Event('pageshow'));
  await vi.advanceTimersByTimeAsync(0);
  expect(signals).toHaveLength(3);
  visibility(true);
  await vi.advanceTimersByTimeAsync(20_000);
  stop.abort();
  await listening;
  visibility(false);
  expect(signals).toHaveLength(3);
  expect(vi.getTimerCount()).toBe(0);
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

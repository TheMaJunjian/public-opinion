import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { gunzipSync } from 'node:zlib';
import type { Response } from 'express';
import { afterEach, expect, it, vi } from 'vitest';
import type { CentralGitPolicy } from '@gonglun/core';
import { GitRoomStreams } from './git-live-stream.js';
import { GitDisplayPages } from './git-live-pages.js';
import { GitLiveStore, type LiveBatch, type RoomChange } from './git-live-store.js';
import { cleanupTestDatabases, createTestStore } from './test-database.js';

afterEach(async () => { vi.useRealTimers(); await cleanupTestDatabases(); });

function response() {
  const events = new EventEmitter(), frames: string[] = [];
  return Object.assign(events, {
    frames, destroyed: false, writableLength: 0,
    set() {}, flushHeaders() {}, write(frame: Buffer | string) { frames.push(frame.toString()); return true; },
    end: () => events.emit('close'),
    destroy() { if (!this.destroyed) { this.destroyed = true; events.emit('close'); } },
  }) as unknown as Response & { frames: string[] };
}

it('bounds long-lived connections across rooms and immediately reuses a detached slot',async()=>{
  const hub=new GitRoomStreams(async()=>[],async()=>0,undefined,1);
  const first=response(), overflow=response(), later=response();
  const status=vi.fn(()=>overflow), headers=vi.fn();
  Object.assign(overflow,{status,set:headers});
  const expires=Date.now()+20_000;
  hub.subscribe(1,1,0,expires,first);
  hub.subscribe(1,2,0,expires,overflow);
  expect(status).toHaveBeenCalledWith(429);
  expect(headers).toHaveBeenCalledWith({'Retry-After':'180','X-Gonglun-Stream-Mode':'poll'});
  first.destroy();
  hub.subscribe(2,1,0,expires,later);
  await Promise.resolve();
  expect(later.frames).toContain(': connected\n\n');
  await hub.close();
});

it('deduplicates timed catch-up pages and refuses a cursor past the server history',async()=>{
  vi.useFakeTimers();
  const messages=vi.fn<GitLiveStore['messages']>().mockResolvedValue([]);
  const pages=new GitDisplayPages({messages,tail:async()=>7});
  await Promise.all(Array.from({length:1000},()=>pages.get(1,2,7,true)));
  expect(messages).toHaveBeenCalledOnce();
  await pages.get(1,2,7,false);
  await pages.get(1,3,7,true);
  await pages.get(2,2,7,true);
  expect(messages).toHaveBeenCalledTimes(4);
  pages.invalidate(1,2);
  await pages.get(1,2,7,true);
  await pages.get(1,3,7,true);
  expect(messages).toHaveBeenCalledTimes(5);
  await vi.advanceTimersByTimeAsync(1001);
  await pages.get(1,2,7,true);
  expect(messages).toHaveBeenCalledTimes(6);
  await expect(pages.get(1,2,8,true)).rejects.toMatchObject({status:409,code:'GIT_HISTORY_BEHIND'});
  await expect(pages.get(1,2,8,true)).rejects.toThrow('超过');
  expect(messages).toHaveBeenCalledTimes(8);
});

it('shares complete display pages across readers and appends but always refreshes the last partial page',async()=>{
  vi.useFakeTimers();
  const full: LiveBatch[]=Array.from({length:100},(_,i)=>({
    seq:i+1,actor:1,login:'member',comment:0,
    delta:{format:'gonglun-meeting-delta',version:1,meetingId:'fixture',baseHash:'base',entries:[],receipts:[]},
  }));
  const messages=vi.fn<GitLiveStore['messages']>().mockResolvedValue(full);
  const pages=new GitDisplayPages({messages,tail:async()=>100});
  const [page]=await Promise.all(Array.from({length:1000},()=>pages.get(1,2,0,false)));
  expect(JSON.parse(page!.buffer.toString())).toHaveLength(100);
  expect(page!.buffer.toString()).not.toContain('receipts');
  const compressed=await Promise.all(Array.from({length:100},()=>pages.get(1,2,0,false,true)));
  expect(compressed.every(item=>item.gzip && item===compressed[0])).toBe(true);
  expect(gunzipSync(compressed[0]!.buffer)).toEqual(page!.buffer);
  pages.invalidate(1,2);
  await vi.advanceTimersByTimeAsync(1500);
  expect(await pages.get(1,2,0,true)).toBe(page);
  expect(await pages.get(1,2,0,false)).toBe(page);
  expect(await pages.get(1,2,0,false,true)).toBe(compressed[0]);
  expect(messages).toHaveBeenCalledOnce();
  await pages.get(1,3,0,false);
  await pages.get(2,2,0,false);
  await vi.advanceTimersByTimeAsync(13501);
  await pages.get(1,2,0,false);
  expect(messages).toHaveBeenCalledTimes(4);
  messages.mockResolvedValue([]);
  await pages.get(1,2,100,false);
  await pages.get(1,2,100,false);
  expect(messages).toHaveBeenCalledTimes(6);
  messages.mockResolvedValue(full.map(row=>({...row,login:'x'.repeat(2800)})));
  await pages.get(2,3,0,false);
  await pages.get(2,3,0,false);
  expect(messages).toHaveBeenCalledTimes(8);
});

it('cannot restore an outdated page after an in-flight read was invalidated',async()=>{
  let finish!: (rows:LiveBatch[])=>void;
  const messages=vi.fn<GitLiveStore['messages']>().mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}))
    .mockResolvedValue([]);
  const pages=new GitDisplayPages({messages,tail:async()=>0});
  const old=pages.get(1,2,0,true);
  pages.invalidate(1,2);
  const current=await pages.get(1,2,0,true);
  finish([]);
  expect(await old).not.toBe(current);
  expect(await pages.get(1,2,0,true)).toBe(current);
  expect(messages).toHaveBeenCalledTimes(2);
});

it('skips viewers who hung up during authorization and stops idle work on a missed close', async () => {
  vi.useFakeTimers();
  const read = vi.fn(async () => []), tail = vi.fn(async () => 0);
  const listen = vi.fn(() => ({ connected: () => true, close: vi.fn(async () => {}) }));
  const hub = new GitRoomStreams(read, tail, { listen, changedRooms: async () => [] });
  const viewer = response();
  viewer.destroy();
  hub.subscribe(1, 2, 0, Date.now() + 400_000, viewer);
  expect(tail).not.toHaveBeenCalled();
  expect(listen).not.toHaveBeenCalled();
  const stale = response();
  hub.subscribe(1, 3, 0, Date.now() + 400_000, stale);
  await vi.advanceTimersByTimeAsync(0);
  stale.destroyed = true;
  await vi.advanceTimersByTimeAsync(45_000);
  hub.wake(1,3);
  expect(read).toHaveBeenCalledTimes(1);
  expect(listen.mock.results[0]!.value.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  await hub.close();
});

it('reconciles a thousand quiet rooms in a batch and recovers a missed publication without polling every room', async () => {
  vi.useFakeTimers();
  let listening = true, ready!: () => void, publish!: (room: RoomChange) => void;
  const changedRooms = vi.fn<GitLiveStore['changedRooms']>().mockResolvedValue([]);
  const read = vi.fn<GitLiveStore['messages']>().mockResolvedValue([]);
  const hub = new GitRoomStreams(read, async () => 0, {
    listen(change, connected) {
      publish = change; ready = connected;
      return { connected: () => listening, close: async () => {} };
    },
    changedRooms,
  });
  for (let i = 1; i <= 1000; i++) hub.subscribe(1, i, 0, Date.now()+100_000, response());
  await vi.advanceTimersByTimeAsync(0);
  read.mockClear();
  ready();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(changedRooms).toHaveBeenCalledOnce();
  expect(changedRooms.mock.calls[0]![0]).toHaveLength(1000);
  expect(read).not.toHaveBeenCalled();
  publish({repo:1, issue:37, tail:1});
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledWith(1,37,0);
  listening = false;
  changedRooms.mockResolvedValueOnce([{repo:1,issue:97,tail:1}]);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(read).toHaveBeenCalledWith(1,97,0);
  expect(read).toHaveBeenCalledTimes(2);
  await hub.close();
});

it('does not evict a new room from a stale history comparison but closes readers on a confirmed rollback', async () => {
  vi.useFakeTimers();
  let resolve!: (rows:RoomChange[])=>void;
  const changedRooms = vi.fn<GitLiveStore['changedRooms']>()
    .mockImplementationOnce(()=>new Promise(done=>{resolve=done;}))
    .mockResolvedValue([{repo:1,issue:2,tail:1}]);
  const hub=new GitRoomStreams(async()=>[], async()=>3, {
    listen:()=>({connected:()=>false,close:async()=>{}}),changedRooms,
  });
  const old=response(), next=response();
  hub.subscribe(1,2,3,Date.now()+60_000,old);
  await vi.advanceTimersByTimeAsync(2000);
  old.destroy();
  hub.subscribe(1,2,3,Date.now()+60_000,next);
  await vi.advanceTimersByTimeAsync(0);
  resolve([{repo:1,issue:2,tail:1}]);
  await vi.advanceTimersByTimeAsync(0);
  expect(next.destroyed).toBe(false);
  await vi.advanceTimersByTimeAsync(2000);
  expect(next.destroyed).toBe(true);
  await hub.close();
});

it('renews a shared public read lease once per room and drops readers when visibility cannot be confirmed', async () => {
  vi.useFakeTimers();
  const hub = new GitRoomStreams(async()=>[],async()=>0);
  const viewers = Array.from({length:100},response);
  const renew = vi.fn<() => Promise<number>>().mockResolvedValueOnce(Date.now()+300_000).mockRejectedValue(Error('private'));
  for (const viewer of viewers) hub.subscribe(1,2,0,Date.now()+40_000,viewer,true,renew);
  const privateViewer = response();
  hub.subscribe(1,2,0,Date.now()+40_000,privateViewer,true);
  await vi.advanceTimersByTimeAsync(50_000);
  expect(renew).toHaveBeenCalledOnce();
  expect(privateViewer.destroyed).toBe(true);
  expect(viewers.every(peer=>!peer.destroyed)).toBe(true);
  await vi.advanceTimersByTimeAsync(260_000);
  expect(viewers.every(peer=>peer.destroyed)).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  await hub.close();
});

it('publishes committed rows across PostgreSQL connections and keeps full receipts off the display stream', async () => {
  const store = await createTestStore(), db = new GitLiveStore(store);
  const since = new Date().toISOString(), at = Date.parse(since);
  const policy: CentralGitPolicy = {repositoryId:1,journal:1,journalId:12,activatedAt:since,version:4,fee:1,
    service:{origin:'http://localhost',since,legacy:false}};
  const session = randomUUID();
  await db.initialize(policy, async () => {throw Error('unexpected legacy import');});
  await db.usage(policy,1,session,'start',() => at);
  await db.usage(policy,1,session,'tick',() => at+120_000);
  const row: LiveBatch = {seq:1, actor:1,login:'member',comment:0,delta:{format:'gonglun-meeting-delta',version:1,
    meetingId:randomUUID(),baseHash:'base',entries:[{type:'text',id:'local:'+randomUUID(),at:since,speakerId:'local:user:'+randomUUID(),speaker:'member',text:'hello'}],
    receipts:[]}};
  const listen = vi.spyOn(db,'listen');
  const hub = new GitRoomStreams(db.messages.bind(db),db.tail.bind(db),db);
  const small = response(), full = response();
  try {
    hub.subscribe(1,2,0,Date.now()+10000,small,true);
    hub.subscribe(1,2,0,Date.now()+10000,full);
    await vi.waitFor(() => expect(listen.mock.results[0]?.value.connected()).toBe(true));
    await vi.waitFor(() => expect(full.frames).toContain(': connected\n\n'));
    const send = () => db.settle(policy,2,{actor:1,login:row.login,comment:0,delta:row.delta},since);
    await expect(store.db.session(async () => {await send();throw Error('rollback');})).rejects.toThrow('rollback');
    await send();
    await vi.waitFor(() => expect(small.frames.some(f => f.startsWith('event: batches'))).toBe(true));
    expect(small.frames.join('')).toContain('hello');
    expect(small.frames.join('')).not.toContain('receipts');
    const batches = full.frames.filter(f => f.startsWith('event: batches'));
    expect(batches).toHaveLength(1);
    expect(JSON.parse(batches[0]!.split('data: ')[1]!)).toEqual([row]);
    expect(await db.changedRooms([{repo:1,issue:2,after:0},{repo:1,issue:3,after:0}])).toEqual([{repo:1,issue:2,tail:1}]);
    expect(await db.changedRooms([{repo:1,issue:2,after:1}])).toEqual([]);
  } finally { await hub.close(); }
});

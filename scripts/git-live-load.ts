import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Agent, get, request, type ClientRequest } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import 'fake-indexeddb/auto';
import { centralJournalBody, githubSpeakerId, meetingHash, type CentralGitPolicy } from '@gonglun/core';
import { createTestApp, cleanupTestDatabases } from '../apps/server/src/test-database.js';
import { GitLiveStore, type LiveBatch } from '../apps/server/src/git-live-store.js';
import { signDeviceBatch } from '../frontend/src/utils/meetingDevice.js';

const nativeFetch = globalThis.fetch, origin = 'http://127.0.0.1';
const messages = Number(process.env.GIT_LIVE_LOAD_MESSAGES ?? 120);
const burst = Number(process.env.GIT_LIVE_LOAD_BURST ?? 5);
const period = Number(process.env.GIT_LIVE_LOAD_INTERVAL_MS ?? 1000);
const warmWriters = process.env.GIT_LIVE_LOAD_COLD_WRITERS !== '1';
for (const n of [messages, burst, period]) assert.ok(Number.isSafeInteger(n) && n > 0);
async function parallel(n:number, width:number, work:(index:number) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({length:Math.min(width,n)}, async () => {
    while (next < n) await work(next++);
  }));
}
async function run(n:number, rooms:number) {
  const app = await createTestApp(), ledger = new GitLiveStore(app.store);
  const at = Date.now() - 300_000, since = new Date(at).toISOString();
  const policy:CentralGitPolicy = {version:4, repositoryId:1, journal:1, journalId:21, activatedAt:since, fee:1,
    service:{origin,since,legacy:false}};
  const scopes = await Promise.all(Array.from({length:rooms}, async () => {
    const meetingId = randomUUID();
    return {meetingId, baseHash:await meetingHash(JSON.stringify([meetingId,[]]))};
  }));
  await ledger.initialize(policy, () => { throw Error('unexpected legacy import'); });
  const sessions = Array.from({length:n}, () => randomUUID());
  let phase = performance.now();
  await parallel(n,32,async i => {await ledger.usage(policy,i+1,sessions[i],'start',() => at);});
  const startMs = performance.now()-phase;
  phase = performance.now();
  await parallel(n,32,async i => {assert.equal((await ledger.usage(policy,i+1,sessions[i],'tick',() => at+300_000)).available,5);});
  const tickMs = performance.now()-phase;

  // Only GitHub identity and repository metadata are fixtures. Subscribers and writers
  // use the production HTTP routes, signatures, PostgreSQL transactions and event stream.
  const provider = 'https://api.github.com/repos/fixture/room';
  let upstreamReads = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    assert.ok(url.startsWith('https://api.github.com/'));
    assert.equal(init?.method,'GET');
    upstreamReads++;
    const actor = Number(new Headers(init?.headers).get('Authorization')?.split('-')[1]);
    assert.ok(actor >= 1 && actor <= n);
    if (url === 'https://api.github.com/user') return Response.json({id:actor,login:'user'+actor});
    if (url === provider) return Response.json({id:1,full_name:'fixture/room',private:false,permissions:{push:true}});
    if (url.startsWith(provider+'/issues?')) return Response.json([{number:1,id:21,user:{type:'Bot',login:'github-actions[bot]'},
      body:centralJournalBody(1,policy.service),created_at:since}]);
    const match = /^\/issues\/(\d+)$/.exec(url.slice(provider.length));
    assert.ok(match);
    const issue = Number(match[1]);
    return Response.json({number:issue, author_association:'OWNER', body:'<!-- gonglun-git-discussion-v1 -->\n'+
      JSON.stringify({meetingId:scopes[issue-2].meetingId, title:'测试讨论', createdAt:since})});
  };
  const server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const {port} = server.address() as {port:number};
  const clients:ClientRequest[] = [], latency:number[] = [], times = new Map<string,number>();
  const writers = Array.from({length:Math.min(messages,burst,n)}, () => new Agent({keepAlive:true,maxSockets:1}));
  function send(actor:number, issue:number, method:'GET'|'POST', payload?:object):Promise<{accepted?:boolean}> {
    return new Promise((resolve,reject) => {
      const path = '/api/git-live/fixture/room/' + issue + (method === 'POST' ? '/messages' : '/wallet');
      const body = payload === undefined ? undefined : JSON.stringify(payload);
      const req = request({hostname:'127.0.0.1',port,path,method,agent:writers[(actor-1)%writers.length],
        headers:{Authorization:'Bearer person-'+actor, ...(body && {Origin:origin+':'+port,'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)})}}, res => {
        let result = '';
        res.setEncoding('utf8');
        res.on('data',chunk => {result += chunk;});
        res.on('error',reject);
        res.on('end',() => {
          try {
            assert.equal(res.statusCode,200);
            resolve(JSON.parse(result));
          } catch (error) { reject(error); }
        });
      });
      req.on('error',reject);
      req.end(body);
    });
  }
  let deliveries = 0, disconnected = 0, badSequence = 0, expected = 0, frameBytes = 0, closing = false;
  try {
    phase = performance.now();
    await parallel(n,64,i => new Promise<void>((resolve,reject) => {
      const issue = 2+i%rooms;
      const req = get({hostname:'127.0.0.1',port,path:'/api/git-live/fixture/room/'+issue+'/events?compact=1',agent:false,headers:{Authorization:'Bearer person-'+(i+1)}}, res => {
        if (res.statusCode !== 200) return reject(Error('stream HTTP '+res.statusCode));
        let pending = '', last = 0;
        res.setEncoding('utf8');
        res.on('data',(chunk:string) => {
          pending+=chunk;
          let end;
          while ((end=pending.indexOf('\n\n')) >= 0) {
            const frame = pending.slice(0,end);
            pending = pending.slice(end+2);
            if (!frame.startsWith('event: batches\n')) continue;
            frameBytes+=Buffer.byteLength(frame)+2;
            const rows = JSON.parse(frame.slice(frame.indexOf('data: ')+6)) as LiveBatch[];
            for (const row of rows) {
              if (row.seq !== ++last || row.delta.meetingId !== scopes[i%rooms].meetingId) badSequence++;
              const started = times.get(row.delta.entries[0].id);
              assert.notEqual(started,undefined);
              deliveries++; latency.push(performance.now()-started!);
            }
          }
        });
        res.on('error',() => {}); res.on('close',() => {if (!closing) disconnected++;});
        resolve();
      });
      clients.push(req); req.on('error',reject);
    }));
    const joinMs = performance.now()-phase;
    // Online readers have already joined. Give simultaneous writers established HTTP connections
    // so their test measures concurrent signed requests separately from a TCP connection storm.
    if (warmWriters) await parallel(writers.length,32,async i => {await send(i+1,2+i%rooms,'GET');});
    const readsBeforePosts = upstreamReads;
    const sendStarted = performance.now();
    for (let first=0;first<messages;first+=burst) {
      const tick = performance.now();
      const wave = await Promise.all(Array.from({length:Math.min(burst,messages-first)},async (_,j) => {
        const index = first+j, actor = index%n+1, room = index%rooms, issue = room+2;
        const id = 'local:'+randomUUID(), login = 'user'+actor;
        const delta = await signDeviceBatch({format:'gonglun-meeting-delta',version:1,...scopes[room],
          entries:[{id,speakerId:await githubSpeakerId(actor),speaker:login,at:new Date().toISOString(),type:'text',text:'测试发言 '+index}]},
          'https://github.com/fixture/room/issues/'+issue,actor);
        return {actor,room,issue,delta};
      }));
      await Promise.all(wave.map(async ({actor,room,issue,delta}) => {
        expected += Math.floor((n-1-room)/rooms)+1;
        times.set(delta.entries[0].id,performance.now());
        assert.equal((await send(actor,issue,'POST',{fee:1,delta})).accepted,true);
      }));
      if (first+burst<messages) await delay(Math.max(0,period-(performance.now()-tick)));
    }
    const deadline = Date.now()+90_000;
    while (deliveries<expected && !disconnected && Date.now()<deadline) await delay(50);
    const seconds = (performance.now()-sendStarted)/1000;
    latency.sort((a,b)=>a-b);
    const percentile = (p:number) => Math.round(latency[Math.ceil(p*latency.length)-1] ?? 0);
    console.log(JSON.stringify({connections:n,rooms,messages,burst,period,warmWriters,deliveries,expected,badSequence,disconnected,
      bytesPerDelivery:Math.round(frameBytes/deliveries),
      seconds:+seconds.toFixed(2),joinSeconds:+(joinMs/1000).toFixed(2),authFixtureReads:readsBeforePosts,
      upstreamReadsDuringPublishing:upstreamReads-readsBeforePosts,usageStartPerSecond:Math.round(n*1000/startMs),
      usageTickPerSecond:Math.round(n*1000/tickMs),p50ms:percentile(.5),p95ms:percentile(.95),p99ms:percentile(.99),maxMs:percentile(1)}));
    assert.equal(badSequence,0);assert.equal(disconnected,0);assert.equal(deliveries,expected);
    assert.equal(upstreamReads,readsBeforePosts);
  } finally {
    closing=true; for(const client of clients) client.destroy();
    for (const writer of writers) writer.destroy();
    app.locals.stop(); await new Promise<void>(done => server.close(() => done()));
    globalThis.fetch = nativeFetch;
  }
}
const previousOrigin = process.env.GONGLUN_PUBLIC_ORIGIN;
process.env.GONGLUN_PUBLIC_ORIGIN = origin;
try {
  const sizes = process.argv.slice(2);
  for (const size of sizes.length ? sizes : ['100','1000','10000','10000x10']) {
    const [n, rooms=1] = size.split('x').map(Number);
    assert.ok(Number.isSafeInteger(n) && n>=12 && n<=10000 && Number.isSafeInteger(rooms) && rooms>0 && rooms<=n);
    await run(n,rooms);
  }
} finally {
  if(previousOrigin===undefined)delete process.env.GONGLUN_PUBLIC_ORIGIN;else process.env.GONGLUN_PUBLIC_ORIGIN=previousOrigin;
  await cleanupTestDatabases();
}

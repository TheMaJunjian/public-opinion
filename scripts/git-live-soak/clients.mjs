import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { connect } from 'node:http2';
import { gunzipSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import 'fake-indexeddb/auto';
import { githubSpeakerId, gitUsageReportMs, gitUsagePointMs } from '@gonglun/core';
import { signDeviceBatch } from '../../frontend/src/utils/meetingDevice.ts';
import { gitCatchUpDelay } from '../../frontend/src/utils/gitLiveClient.ts';
import { initialBalance, scope, origin, options } from './fixture.mjs';

const path = issue=>'/api/git-live/fixture/room/'+issue;
const driver = options.users+1, started = performance.now(), sessions = [], sent = new Map();
const historyIds=[], writers=[], departures=[];
let historyBytes=0, restored=0, stoppedUsage=0, receipts=0, joinSeconds=0;
let joined=0, active=0, disconnected=0, bad=0, delivered=0, expected=0, startedUsage=0, ticks=0, failures=0;
let frames=0, closing=false, halted, highWater=0, maxLatency=0;
let polling=0, polls=0, retries=0, polledBytes=0, warmupBytes=0, compressedPolls=0;
const latency = new Uint32Array(120001);
const settlement = new Uint32Array(120001);
const now = () => performance.now();
const seconds = () => +((now()-started)/1000).toFixed(2);
function fail(error) {
  if(closing) return;
  if(!halted) console.error('failure',String(error).slice(0,300));
  failures++;
  halted??=error;
}
async function link() {
  const session = connect(origin,{host:'127.0.0.1',servername:'localhost',rejectUnauthorized:false});
  sessions.push(session);
  session.on('error',fail);
  await once(session,'connect',{signal:AbortSignal.timeout(30000)});
  return session;
}
function request(session,actor,url,body) {
  const payload = body && JSON.stringify(body);
  const stream=session.request({':authority':'localhost',':path':url,':method':payload?'POST':'GET','accept-encoding':options.gzip?'gzip':'identity',
    ...(actor && {authorization:'Bearer person-'+actor}),...(payload && {origin,'content-type':'application/json'})});
  stream.on('error',fail);
  if(payload) stream.end(payload);
  return stream;
}
async function json(session,actor,url,body) {
  const req = request(session,actor,url,body);
  req.setTimeout(30000,()=>req.destroy(Error('HTTP timeout '+url)));
  const [headers]=await once(req,'response',{signal:AbortSignal.timeout(30000)});
  const chunks=[];
  for await (const chunk of req) chunks.push(chunk);
  const bytes=Buffer.concat(chunks), gzip=headers['content-encoding']==='gzip';
  const text=(gzip?gunzipSync(bytes):bytes).toString('utf8');
  if (headers[':status']!==200) throw Error(url+' '+headers[':status']+' '+text.slice(0,160));
  if (url.includes('&poll=1')) {
    polledBytes+=bytes.length;
    if(gzip) compressedPolls++;
  } else if (url.includes('/messages?after=')) historyBytes+=bytes.length;
  return JSON.parse(text);
}
function observe(row,viewer) {
  const post=sent.get(row.delta.entries[0].id);
  if (!post) {bad++;return;}
  post.seq??=row.seq;
  if (row.seq!==++viewer.last || row.seq!==post.seq || row.actor!==post.actor || row.delta.meetingId!==viewer.meetingId || row.delta.receipts) bad++;
  const ms=Math.max(0,Math.round(now()-post.time));
  latency[Math.min(ms,latency.length-1)]++;
  maxLatency=Math.max(ms,maxLatency);
  delivered++;
}
async function join(i) {
  const session=await link(), actor=i<options.members?i+1:0, issue=2+i%options.rooms;
  const base=path(issue), viewer={last:0,meetingId:scope(issue).meetingId};
  const wallet=await json(session,actor,base+'/wallet');
  assert.equal(wallet.member,!!actor);
  if(actor) {
    if(options.memberWrites) {
      assert.equal(wallet.account.available,initialBalance);
      writers[i]=session;
    }
    const id=randomUUID();
    let leaving=false, pending;
    const report=action=>json(session,actor,base+'/usage',{session:id,action});
    await report('start');
    startedUsage++;
    if(options.leave) departures.push(async()=>{
      leaving=true;
      await pending;
      const before=now(), account=await report('stop');
      assert.ok(Number.isSafeInteger(account.duration) && now()-before<8000,'Usage stop failed or exceeded the client deadline');
      if(options.memberWrites) {
        const charges=Math.floor((sent.size-1-i)/options.writers)+1;
        assert.equal(account.available,initialBalance+Math.floor(account.duration/gitUsagePointMs)-charges);
      }
      stoppedUsage++;
    });
    async function tick() {
      if(closing || halted || leaving) return;
      try {
        const before=now();
        pending=report('tick');
        const account=await pending;
        if(!Number.isSafeInteger(account.duration)) throw Error('Invalid usage response');
        ticks++;
        setTimeout(tick,Math.max(0,gitUsageReportMs+Math.random()*10000-(now()-before))).unref();
      } catch(error){ fail(error); }
    }
    setTimeout(tick,gitUsagePointMs+150+Math.random()*1500).unref();
  }
  for (;;) {
    const rows=await json(session,actor,base+'/messages?after='+viewer.last+'&compact=1');
    assert.ok(Array.isArray(rows) && rows.length<=100);
    for (const row of rows) {
      assert.equal(row.seq,++viewer.last);
      assert.equal(row.delta.meetingId,viewer.meetingId);
      assert.equal(row.delta.entries[0].id,historyIds[issue-2+(row.seq-1)*options.rooms]);
      assert.ok(!row.delta.receipts);
      restored++;
    }
    if(rows.length<100)break;
  }
  assert.equal(viewer.last,Math.floor((options.history-1-i%options.rooms)/options.rooms)+1);
  const stream=request(session,actor,base+'/events?after='+viewer.last+'&compact=1');
  const [headers]=await once(stream,'response',{signal:AbortSignal.timeout(30000)});
  if (headers[':status']===429 && headers['x-gonglun-stream-mode']==='poll') {
    stream.resume();
    polling++;
    joined++;
    let retry=now()+Number(headers['retry-after'])*1000*(1+Math.random()*.5);
    async function pull(){
      if (closing || halted) return;
      try {
        const rows=await json(session,actor,base+'/messages?compact=1&poll=1&after='+viewer.last);
        for(const row of rows)observe(row,viewer);
        polls++;
        if (now()>retry) {
          // No test reader releases a slot until teardown. A retry must still receive the fallback signal.
          const attempt=request(session,actor,base+'/events?compact=1&after='+viewer.last);
          const [answer]=await once(attempt,'response',{signal:AbortSignal.timeout(30000)});
          attempt.resume();
          assert.equal(answer[':status'],429);
          retries++;
          retry=now()+Number(answer['retry-after'])*1000*(1+Math.random()*.5);
        }
        setTimeout(pull,rows.length===100?0:gitCatchUpDelay()).unref();
      } catch(error){fail(error);}
    }
    setTimeout(pull,gitCatchUpDelay()).unref();
    return;
  }
  if(headers[':status']!==200) throw Error('events '+headers[':status']);
  assert.ok(!headers['content-encoding'],'SSE must be unbuffered and uncompressed');
  stream.setEncoding('utf8');
  stream.on('close',()=>{active--;if(!closing){disconnected++;fail(Error('stream closed'));}});
  await new Promise((ok,reject)=>{
    const timer=setTimeout(()=>reject(Error('SSE timeout')),30000);
    let pending='';
    stream.on('data',chunk=>{
      pending+=chunk;
      let end;
      while((end=pending.indexOf('\n\n'))>=0){
        const frame=pending.slice(0,end);
        pending=pending.slice(end+2);
        if(frame===': connected') {clearTimeout(timer);joined++;active++;ok();}
        else if(frame.startsWith('event: batches\n')){
          frames+=Buffer.byteLength(frame)+2;
          for(const row of JSON.parse(frame.slice(frame.indexOf('data: ')+6)))observe(row,viewer);
        } else if(frame!==': keepalive')fail(Error('Unexpected SSE frame'));
      }
    });
  });
}
async function publish(index,seed=false) {
  const room=index%options.rooms, issue=room+2, id='local:'+randomUUID();
  const slot=seed?0:index%options.writers, actor=options.memberWrites && !seed ? slot+1 : driver+slot;
  // A writer's idle connection can expire between turns or during a long ramp.
  let session=writers[slot];
  if(options.memberWrites && !seed) assert.ok(session && !session.closed && !session.destroyed,'Reader connection unavailable');
  if (!session || session.closed || session.destroyed) writers[slot]=session=await link();
  const delta=await signDeviceBatch({format:'gonglun-meeting-delta',version:1,...scope(issue),
    entries:[{id,speakerId:await githubSpeakerId(actor),speaker:'user'+actor,at:new Date().toISOString(),type:'text',text:'测试发言 '+index}]},
    'https://github.com/fixture/room/issues/'+issue,actor);
  const time=now();
  if(seed) historyIds.push(delta.entries[0].id);
  else {
    sent.set(delta.entries[0].id,{time,actor});
    expected+=Math.floor((options.users-1-room)/options.rooms)+1;
  }
  const receipt=await json(session,actor,path(issue)+'/messages',{fee:1,delta});
  assert.ok(receipt.accepted && receipt.actor===actor && receipt.amount===-1 && receipt.issue===issue);
  if(!seed) {
    receipts++;
    settlement[Math.min(Math.round(now()-time),settlement.length-1)]++;
  }
}

function percentile(p, histogram=latency, count=delivered) {
  let sum=0;
  for(let i=0;i<histogram.length;i++){sum+=histogram[i];if(sum>=count*p)return i;}
}
async function measure(stage) {
  const r=await fetch('http://127.0.0.1:3001/',{signal:AbortSignal.timeout(10000)});
  const stats=await r.json();
  highWater=Math.max(stats.active,highWater);
  const summary={stage,seconds:seconds(),joined,active,polling,polls,retries,startedUsage,ticks,posted:sent.size,delivered,expected,
    bad,failures,disconnected,p50:percentile(.5),p95:percentile(.95),p99:percentile(.99),maxLatency,highWater,
    bytesPerDelivery:delivered?Math.round((frames+polledBytes-warmupBytes)/delivered):0,polledBytes,compressedPolls,
    joinSeconds,restored,historyBytes,stoppedUsage,receipts,receiptP95:percentile(.95,settlement,receipts),stats};
  console.log(JSON.stringify(summary));
  if (!closing && (stats.ooms || stats.active>stats.limit*options.guard/100)) fail(Error('Memory budget exceeded'));
  return summary;
}
async function run(){
  writers[0]=await link();
  await json(writers[0],driver,path(2)+'/wallet');
  for(let i=0;i<options.history;i++)await publish(i,true);
  const timer=setInterval(()=>void measure('sample').catch(fail),10000);
  let next=0, mark=0;
  const rampStart=now();
  await Promise.all(Array.from({length:Math.min(64,options.users)},async()=>{
    while(!halted && next<options.users) {
      const i=next++, until=rampStart+i*1000*options.ramp/options.users-now();
      if(until>0)await delay(until);
      try {
        await join(i);
        if (joined>=mark+500) {mark=joined; await measure('join');}
      } catch(error){fail(error);}
    }
  }));
  joinSeconds=+((now()-rampStart)/1000).toFixed(2);
  const baseline=await measure('ready');
  if(!halted)assert.equal(joined,options.users);
  if(!halted)assert.equal(active,Math.min(options.users,options.streams));
  if(!halted)assert.equal(active+polling,options.users);
  warmupBytes=polledBytes;
  const start=now(), until=start+1000*options.seconds;
  const target=Math.ceil(options.seconds*1000/options.publishMs)*options.burst;
  while(!halted && sent.size<target && now()<until) {
    const first=sent.size;
    await Promise.all(Array.from({length:options.burst},(_,i)=>publish(first+i)));
    await delay(Math.max(0,Math.min(until,start+sent.size/options.burst*options.publishMs)-now()));
  }
  if (!halted && now()<until) await delay(until-now());
  while(!halted && delivered!==expected && now()<until+30000)await delay(50);
  const result=await measure('finished');
  const elapsed=(now()-start)/1000;
  console.log(JSON.stringify({elapsed:+elapsed.toFixed(2),cpuPercent:+((result.stats.cpuSec-baseline.stats.cpuSec)*100/elapsed).toFixed(1),
    deliveryMbps:+((frames+polledBytes-warmupBytes)*8/1e6/elapsed).toFixed(2)}));
  if(!halted && departures.length) {
    // Stop the clocks before dropping the sockets so readers keep their assigned delivery mode.
    const start=now();
    let next=0;
    await Promise.all(Array.from({length:Math.min(64,departures.length)},async()=>{
      while(!halted && next<departures.length) {
        const i=next++, until=start+i*1000*options.leave/departures.length-now();
        if(until>0)await delay(until);
        await departures[i]();
      }
    }));
    await measure('stopped');
  }
  clearInterval(timer);
  closing=true;
  for(const session of sessions)session.destroy();
  await delay(2000);
  let end=await measure('released');
  for(let i=0;end.stats.openStreams && i<8;i++){await delay(1000);end=await measure('released');}
  if(halted)throw halted;
  assert.equal(end.stats.openStreams,0);
  assert.equal(failures+disconnected+bad,0);
  assert.equal(delivered,expected);
  assert.equal(startedUsage,options.members);
  if(options.leave) assert.equal(stoppedUsage,options.members);
  assert.equal(receipts,target);
  assert.equal(sent.size,target);
}
// Bound hangs when the kernel kills a test process while HTTP/2 streams are still open.
setTimeout(()=>{console.error('Load exceeded its time budget');process.exit(1);},
  (options.ramp+options.seconds+options.leave+180)*1000+options.history*50).unref();
try{await run();process.exit(0);}catch(error){console.error(error);process.exit(1);}

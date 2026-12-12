import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { centralJournalBody } from '@gonglun/core';
import { createApp } from '../../apps/server/src/app.ts';
import { GitLiveStore } from '../../apps/server/src/git-live-store.ts';
import { initialBalance, options, origin, scope } from './fixture.mjs';

assert.equal(process.env.DATABASE_URL,'postgresql://fixture:fixture@127.0.0.1:5432/fixture');
const since = new Date(Date.now()-3600000).toISOString(), name = 'fixture/room';
const prefix = 'https://api.github.com/repos/'+name;
const reads = {user:0,repo:0,journal:0,issue:0};
// Replace only GitHub. Authentication, room checks, signatures, charging and delivery use production code.
globalThis.fetch = async (input, init) => {
  const url = String(input);
  assert.equal(init.method, 'GET');
  const token = new Headers(init.headers).get('authorization');
  const actor = token && Number(token.split('-')[1]);
  if (options.githubMs) await delay(options.githubMs,undefined,{signal:init.signal});
  if (url === 'https://api.github.com/user') {
    assert.ok(actor>0);
    reads.user++;
    return Response.json({id:actor, login:'user'+actor});
  }
  if (url === prefix) {
    reads.repo++;
    return Response.json({id:1,full_name:name,private:false,permissions:{push:!!actor}});
  }
  if (url.startsWith(prefix+'/issues?')) {
    reads.journal++;
    return Response.json([{id:21,number:1,user:{type:'Bot',login:'github-actions[bot]'},
      body:centralJournalBody(1,{origin,since,legacy:false}), created_at:since}]);
  }
  assert.ok(url.startsWith(prefix+'/issues/'));
  const issue = Number(url.slice(prefix.length+8));
  assert.ok(Number.isSafeInteger(issue) && issue>=2 && issue<options.rooms+2);
  reads.issue++;
  return Response.json({number:issue,author_association:'OWNER',created_at:since,
    body:'<!-- gonglun-git-discussion-v1 -->\n'+JSON.stringify({meetingId:scope(issue).meetingId,title:'本地负载验证',createdAt:since})});
};

let messageQueries=0;
const readMessages=GitLiveStore.prototype.messages;
GitLiveStore.prototype.messages=function(...args){
  messageQueries++;
  return readMessages.apply(this,args);
};
const app = await createApp();
// Seed history always uses a separate author. Live writers can reuse the readers' own accounts.
await app.store.db.prepare(`INSERT INTO git_live_accounts(repo,actor,balance)
  SELECT 1,actor,$3 FROM generate_series($1::int,$2::int) AS actor`)
  .run(options.memberWrites ? 1 : options.users+1,options.memberWrites ? options.members : options.users+options.writers,initialBalance);
if (options.memberWrites) await app.store.db.prepare('INSERT INTO git_live_accounts(repo,actor,balance) VALUES (1,$1,$2)')
  .run(options.users+1,initialBalance);
const api = app.listen(3000,'127.0.0.1');
let openStreams=0;
api.on('request',(req,res)=>{
  if (!req.url.includes('/events?')) return;
  openStreams++;
  res.once('close',()=>openStreams--);
});
const read = path => readFileSync(path,'utf8');
const stat = path => Object.fromEntries(read('/sys/fs/cgroup/'+path).trim().split('\n').map(row=>row.split(' ')));
const mib = value => +(value/1048576).toFixed(1);
function metrics() {
  const mem = stat('memory.stat'), active = Number(read('/sys/fs/cgroup/memory.current')) - mem.inactive_file;
  let edge = 0;
  for (const pid of readdirSync('/proc').filter(v=>/^\d+$/.test(v))) {
    try {
      const info=read('/proc/'+pid+'/status');
      if (/^Name:\s+(caddy|nginx)$/m.test(info)) edge+=Number(info.match(/VmRSS:\s+(\d+)/)?.[1]??0);
    } catch { /* process has exited */ }
  }
  const loopback = read('/proc/net/dev').split('\n').find(row=>row.includes('lo:')).trim().split(/\s+/);
  return {active:mib(active),total:mib(Number(read('/sys/fs/cgroup/memory.current'))),limit:mib(Number(read('/sys/fs/cgroup/memory.max'))),
    anon:mib(mem.anon),kernel:mib(mem.kernel),node:mib(process.memoryUsage().rss),[options.proxy]:mib(edge*1024),
    cpuSec:+(stat('cpu.stat').usage_usec/1e6).toFixed(3),ooms:Number(stat('memory.events').oom_kill),
    // Includes the proxy-to-app hop. The client separately counts application payloads.
    loopbackBytes:Number(loopback[9]),reads,openStreams,messageQueries};
}
// Test-only observer in the isolated network namespace, absent from the actual application.
createServer((req,res)=>res.end(JSON.stringify(metrics()))).listen(3001,'127.0.0.1',()=>console.log('soak-ready'));

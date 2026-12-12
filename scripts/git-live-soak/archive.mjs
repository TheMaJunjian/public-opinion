// Offline integration exercise. Use a local test schema and a disposable Git
// checkout, with the real signing, HTTP, accounting, Actions and recovery code.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { centralJournalBody, githubSpeakerId, meetingHash } from '@gonglun/core';
import { maintainGitArchive } from '../../apps/migrate/src/git-archive-maintenance.ts';
import { cleanupTestDatabases, createTestApp, testDatabaseUrl } from '../../apps/server/src/test-database.ts';
import { GitLiveStore } from '../../apps/server/src/git-live-store.ts';
import { signDeviceBatch, readDeviceBatch } from '../../frontend/src/utils/meetingDevice.ts';
import { archiveGitDiscussions } from '../git-points/live-archive.ts';

const {values} = parseArgs({options:{messages:{type:'string'},perRun:{type:'string'},writers:{type:'string'},devices:{type:'string'}}});
const messages=Number(values.messages??600), perRun=Number(values.perRun??300), writers=Number(values.writers??50);
for(const [key,value,max] of [['messages',messages,100000],['perRun',perRun,100000],['writers',writers,10000]]) {
  assert.ok(Number.isSafeInteger(value) && value>0 && value<=max,'Invalid --'+key);
}
assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(testDatabaseUrl()).hostname),'Use an isolated local test database');
assert.ok(['shared','writers'].includes(values.devices??'shared'),'Use --devices=shared or --devices=writers');
// Give each simulated browser its own IndexedDB without changing the production signer.
const profile=new AsyncLocalStorage(), shared=globalThis.indexedDB, profiles=new Map();
if(values.devices==='writers') Object.defineProperty(globalThis,'indexedDB',{
  configurable:true,get:()=>profile.getStore()??shared,
});
const base='fixture/archives', endpoint='https://api.github.com/repos/'+base, branch='codex/archive-lab';
const carrier='https://github.com/'+base+'/issues/2', since=new Date(Date.now()-3600000).toISOString();
const meetingId=randomUUID(), baseHash=await meetingHash(JSON.stringify([meetingId,[]]));
const nativeFetch=globalThis.fetch;
const root=resolve(tmpdir()), checkout=mkdtempSync(join(root,'gonglun-git-lab-'));
assert.equal(dirname(checkout),root);
const live=join(checkout,'gonglun','live');
const gitEnv=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^GIT_/i.test(name)));
Object.assign(gitEnv,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(checkout,'no-user-config')});
function git(args,input) {
  return execFileSync('git',['-c','user.name=Local fixture','-c','user.email=fixture@example.invalid',
    '-c','core.autocrlf=false','-c','core.hooksPath='+join(checkout,'no-hooks'),...args],
    {cwd:checkout,env:gitEnv,input,windowsHide:true,maxBuffer:128*1024*1024});
}
const sha=(...args)=>git(args).toString().trim();
let commits=0, head, tree, parent, origin, server;
// Only the GitHub HTTP adapter is simulated. No remote, credentials or user
// working directory are ever used. Write the worker's exact paths and bytes.
function gitData(path,init) {
  const data=init.body && JSON.parse(init.body);
  if(path==='/git/ref/heads/'+branch)return Response.json({object:{sha:head}});
  if(path==='/contents/gonglun/live/index.json?ref='+head && commits) {
    return Response.json({type:'file',encoding:'base64',content:git(['show',head+':gonglun/live/index.json']).toString('base64')});
  }
  if(!commits && path.startsWith('/contents/gonglun/live'))return new Response(null,{status:404});
  if(path==='/git/commits/'+head)return Response.json({tree:{sha:tree}});
  if(path==='/git/trees') {
    assert.equal(data.base_tree,tree);
    for(const file of data.tree) {
      assert.ok(/^gonglun\/live\/(index\.json|2\/(?:parts-\d+\/\d{1,3}\/)?[1-9]\d*-[1-9]\d*\.jsonl)$/.test(file.path));
      if(file.path.endsWith('.jsonl'))assert.ok(Buffer.byteLength(file.content)<=1_000_000);
      const target=join(checkout,file.path);
      mkdirSync(dirname(target),{recursive:true});
      writeFileSync(target,file.content,{flag:file.path.endsWith('.jsonl')?'wx':'w'});
    }
    git(['add','--','gonglun/live']);
    tree=sha('write-tree');
    return Response.json({sha:tree});
  }
  if(path==='/git/commits') {
    assert.deepEqual(data.parents,[head]);
    assert.equal(data.tree,tree);
    parent=head;
    const commit=sha('commit-tree',tree,'-p',parent,'-m',data.message);
    return Response.json({sha:commit});
  }
  if(path==='/git/refs/heads/'+branch) {
    assert.equal(init.method,'PATCH');
    assert.equal(data.force,false);
    assert.match(data.sha,/^[a-f0-9]{40,64}$/);
    git(['update-ref','refs/heads/'+branch,data.sha,parent]);
    head=data.sha;
    commits++;
    return Response.json({});
  }
  throw Error('Unexpected Git operation');
}
async function fixture(url,init) {
  assert.equal(typeof url,'string');
  const token=new Headers(init.headers).get('authorization');
  if(url.startsWith(origin+'/api/git-live/'+base+'/')) {
    assert.equal(token,null);
    return nativeFetch(url,init);
  }
  if(token==='Bearer lab-git') {
    assert.ok(url.startsWith(endpoint+'/'));
    return gitData(url.slice(endpoint.length),init);
  }
  assert.equal(init.method,'GET');
  const actor=Number(token?.split('-').at(-1));
  if(url==='https://api.github.com/user') {
    assert.ok(actor>=1 && actor<=writers);
    return Response.json({id:actor,login:'user'+actor});
  }
  if(url===endpoint)return Response.json({id:1,full_name:base,private:false,permissions:{push:!!actor}});
  if(url.startsWith(endpoint+'/issues?'))return Response.json([{id:21,number:1,user:{type:'Bot',login:'github-actions[bot]'},
    body:centralJournalBody(1,{origin,since,legacy:false}),created_at:since}]);
  assert.equal(url,endpoint+'/issues/2');
  return Response.json({number:2,author_association:'OWNER',created_at:since,
    body:'<!-- gonglun-git-discussion-v1 -->\n'+JSON.stringify({meetingId,title:'本地归档核验',createdAt:since})});
}
async function post(index) {
  const actor=index%writers+1;
  const device=values.devices==='writers' ? profiles.get(actor)??new IDBFactory() : shared;
  if(index+writers<messages) profiles.set(actor,device);
  else profiles.delete(actor);
  const delta=await profile.run(device,async()=>signDeviceBatch({format:'gonglun-meeting-delta',version:1,meetingId,baseHash,
    entries:[{type:'text',id:'local:'+randomUUID(),speakerId:await githubSpeakerId(actor),speaker:'user'+actor,
      at:new Date().toISOString(),text:'测试发言 '+index}]},carrier,actor));
  const res=await nativeFetch(origin+'/api/git-live/'+base+'/2/messages',{method:'POST',redirect:'error',
    headers:{Origin:origin,Authorization:'Bearer reader-'+actor,'Content-Type':'application/json'},body:JSON.stringify({delta,fee:1})});
  const receipt=await res.json();
  assert.equal(res.status,200,receipt.error);
  assert.ok(receipt.accepted && receipt.amount===-1 && receipt.actor===actor);
}
try {
  git(['init','--quiet','--template=','--initial-branch='+branch]);
  git(['commit','--quiet','--allow-empty','-m','Local archive fixture']);
  head=sha('rev-parse','HEAD');
  tree=sha('rev-parse','HEAD^{tree}');
  delete process.env.GONGLUN_GITHUB_PUBLIC_READ_TOKEN;
  const app=await createTestApp(), db=app.store.db;
  server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  process.env.GONGLUN_PUBLIC_ORIGIN=origin;
  globalThis.fetch=fixture;
  await db.prepare('INSERT INTO git_live_accounts(repo,actor,balance) SELECT 1,id,$1 FROM generate_series(1,$2::int) AS id').run(messages,writers);
  const run=()=>archiveGitDiscussions(base,1,branch,origin,'lab-git');
  for(let from=0;from<messages;from+=perRun) {
    const end=Math.min(messages,from+perRun);
    for(let i=from;i<end;i+=10)await Promise.all(Array.from({length:Math.min(10,end-i)},(_,j)=>post(i+j)));
    await run();
    console.log(JSON.stringify({archived:end,commits}));
  }
  const before=head;
  await run();
  assert.equal(head,before,'An unchanged archive must not create a commit');
  assert.equal(sha('rev-parse','HEAD'),head);
  assert.equal(sha('status','--porcelain'),'');
  git(['fsck','--strict','--no-dangling']);
  const packBytes=git(['pack-objects','--revs','--stdout'],'HEAD\n').length;
  const segments=readdirSync(join(live,'2'),{recursive:true}).filter(path=>path.endsWith('.jsonl'));
  const jsonlBytes=segments.reduce((sum,file)=>sum+statSync(join(live,'2',file)).size,0);
  assert.equal(JSON.parse(readFileSync(join(live,'index.json'),'utf8')).rooms[2],messages);
  const compact=await maintainGitArchive(app.store,live,'compact',0);
  assert.equal(compact.compacted,messages);
  const check=await maintainGitArchive(app.store,live,'check');
  assert.equal(check.verified,messages);
  assert.equal(check.pending,0);
  const ledger=new GitLiveStore(app.store);
  const keys=new Map();
  let verified=0;
  while(verified<messages) {
    const page=await ledger.messages(1,2,verified);
    assert.ok(page.length);
    for(const row of page) {
      assert.equal(row.seq,++verified);
      const checked=await readDeviceBatch(row.delta,{meetingId,baseHash},carrier,row.actor);
      assert.deepEqual(checked.entries,row.delta.entries);
      const key=row.delta.receipts[0].device;
      if(keys.has(row.actor)) assert.equal(keys.get(row.actor),key);
      keys.set(row.actor,key);
    }
  }
  const totals=await db.prepare(`SELECT SUM(balance)::bigint AS balance,SUM(count)::bigint AS charges,
    COUNT(*) FILTER (WHERE count>0) AS authors,
    COUNT(*) FILTER (WHERE balance+count<>$1 OR count<>(($1::bigint-actor+$2::bigint)/$2)) AS mismatches
    FROM git_live_accounts WHERE repo=1`).get(messages,writers);
  assert.equal(totals.mismatches,0);
  assert.equal(totals.authors,Math.min(messages,writers));
  assert.equal(totals.charges,messages);
  assert.equal(totals.balance,writers*messages-messages);
  const devices=new Set(keys.values()).size;
  assert.equal(keys.size,totals.authors);
  assert.equal(devices,values.devices==='writers'?totals.authors:1);
  console.log(JSON.stringify({messages,writers,perRun,commits,segments:segments.length,jsonlBytes,packBytes,
    verified,authors:totals.authors,devices,charges:totals.charges,coldBytes:compact.gzipBytes,pending:check.pending}));
} finally {
  globalThis.fetch=nativeFetch;
  server?.close();
  server?.closeAllConnections();
  try {await cleanupTestDatabases();} finally {
    if(dirname(checkout)===root && checkout.startsWith(join(root,'gonglun-git-lab-')))rmSync(checkout,{recursive:true,force:true});
  }
}

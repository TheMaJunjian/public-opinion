import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Response as ExpressResponse } from 'express';
import request from 'supertest';
import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { centralJournalBody, githubSpeakerId, meetingHash, observeGitUsage, gitUsageLeaseMs, RepositoryPointBook, type CentralGitPolicy } from '@gonglun/core';
import { readDeviceBatch, signDeviceBatch } from '../../../frontend/src/utils/meetingDevice';
import { createTestApp, createTestStore, cleanupTestDatabases } from './test-database.js';
import { GitLiveStore, type LiveBatch } from './git-live-store.js';
import { GitRoomStreams } from './git-live-stream.js';

afterEach(async()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs();await cleanupTestDatabases();});
it('counts the union of observed intervals and keeps fractional minutes across sessions',()=>{
  const a=randomUUID(),b=randomUUID();
  let state:Parameters<typeof observeGitUsage>[0]={sessions:{},intervals:[]}, total=0;
  function report(id:string,action:'start'|'tick'|'stop',at:number){const result=observeGitUsage(state,id,action,at);state=result.state;total+=result.elapsed;}
  report(a,'start',0);report(a,'start',1000);report(b,'start',2000);report(a,'stop',10000);
  report(b,'tick',20000);report(a,'start',23000);report(a,'stop',27000);report(b,'stop',30000);
  expect(total).toBe(30000);report(b,'stop',31000);report(a,'start',50000);
  report(a,'tick',50000+gitUsageLeaseMs+1);expect(total).toBe(30000);
});

it('settles one signed publication across simultaneous readers, charges once and scopes private data',async()=>{
  const app=await createTestApp(),base='/api/git-live/team/room/',provider='https://api.github.com/repos/team/room';
  const since='2026-12-11T02:00:00.000Z',start=Date.parse(since),meetingId=randomUUID(),account={id:17,login:'speaker',type:'User'};
  vi.stubEnv('GONGLUN_PUBLIC_ORIGIN','http://localhost');
  vi.stubEnv('GONGLUN_GITHUB_PUBLIC_READ_TOKEN','service-reader');
  const now=vi.spyOn(Date,'now').mockReturnValue(start+10000);
  const room=(n:number)=>({number:n,author_association:'OWNER',body:'<!-- gonglun-git-discussion-v1 -->\n'+JSON.stringify({meetingId,title:'会议',createdAt:since})});

  const remote=vi.fn(async(url:string,init:RequestInit)=>{
    const auth=new Headers(init.headers).get('Authorization');
    if(auth==='Bearer service-reader' && url===provider)return Response.json({id:33,full_name:'team/room',private:true});
    if(auth!=='Bearer speaker'&&auth!=='Bearer reader')return Response.json({},{status:404});
    if(url==='https://api.github.com/user')return Response.json(auth==='Bearer speaker'?account:{id:99,login:'guest',type:'User'});
    if(url===provider)return Response.json({id:33,full_name:'team/room',owner:{id:17},permissions:{push:auth==='Bearer speaker'}});
    if(url.startsWith('https://api.github.com/user/repos?'))return Response.json([]);
    if(url.startsWith(provider+'/issues?state='))return Response.json([{number:1,id:101,user:{type:'Bot',login:'github-actions[bot]'},
      body:centralJournalBody(33,{origin:'http://localhost',since,legacy:false}),created_at:since}]);
    if(url===provider+'/issues/2'||url===provider+'/issues/3')return Response.json(room(Number(url.at(-1))));
    if(url.startsWith(provider+'/issues/comments?'))return Response.json([]);

    throw Error('Unexpected fixture path '+url);
  });
  vi.stubGlobal('fetch',remote);
  const call=(issue:number,action:string,session:string)=>request(app).post(base+issue+'/usage').set('Authorization','Bearer speaker').send({action,session});
  const a=randomUUID(),b=randomUUID();
  // Reject unsupported session versions before the ledger starts a transaction.
  await call(2,'start','invalid').expect(400);
  await call(2,'start','12345678-1234-1234-9234-123456789012').expect(400);
  await call(2,'start',a).expect(200);now.mockReturnValue(start+30000);await call(3,'start',b).expect(200);
  now.mockReturnValue(start+70000);expect((await call(2,'tick',a).expect(200)).body.available).toBe(1);
  now.mockReturnValue(start+100000);await call(3,'stop',b).expect(200);
  now.mockReturnValue(start+130000);expect((await call(2,'stop',a).expect(200)).body).toEqual({available:2,duration:120000,count:1});
  const grants=await request(app).get(base+'2/history?page=1').set('Authorization','Bearer speaker').expect(200);
  expect(grants.body).toMatchObject([{kind:'usage',ruleVersion:4,amount:2}]);
  await request(app).post(base+'2/usage').set('Authorization','Bearer reader').send({action:'start',session:a}).expect(403);
  await request(app).get(base+'2/messages?after=0').expect(404);
  const text='同步发言'.repeat(60);
  const delta=await signDeviceBatch({format:'gonglun-meeting-delta',version:1,meetingId,baseHash:await meetingHash(JSON.stringify([meetingId,[]])),
    entries:[{type:'text',id:'local:'+randomUUID(),speakerId:await githubSpeakerId(17),speaker:'speaker',at:since,text}]},
    'https://github.com/team/room/issues/2',17);
  const write=(issue:number,token:string,body:object)=>request(app).post(base+issue+'/messages').set('Authorization','Bearer '+token).send(body);
  const body={fee:1,delta};
  await write(3,'speaker',body).expect(400);
  await write(2,'reader',body).expect(403);
  await write(2,'speaker',{...body,fee:0}).expect(400);
  const confirm=()=>write(2,'speaker',body).expect(200);
  const results=await Promise.all([confirm(),confirm()]);
  expect(results[0].body).toEqual(results[1].body);expect(results[0].body).toMatchObject({balance:1,accepted:true});
  const replyId = 'local:' + randomUUID();
  const author = { speaker:'speaker', speakerId:await githubSpeakerId(17), at:since };
  const reply = await signDeviceBatch({format:delta.format,version:delta.version,meetingId,baseHash:delta.baseHash,entries:[
    { ...author, type:'text', id:replyId, text:'回复也需要支付关系费用' },
    { ...author, type:'reply', id:'local:'+randomUUID(), source:replyId, targets:[delta.entries[0].id] },
  ]}, 'https://github.com/team/room/issues/2',17);
  await write(2,'speaker',{delta:reply,fee:1}).expect(400);
  const rejected = await write(2,'speaker',{delta:reply,fee:2}).expect(200);
  expect(rejected.body).toMatchObject({accepted:false,reason:'可用贡献点不足',balance:1,amount:0});
  const read=(issue:number,after:number)=>request(app).get(base+issue+'/messages?after='+after).set('Authorization','Bearer reader').expect(200);
  expect((await read(2,0)).body).toMatchObject([{seq:1,comment:0,delta:{entries:[{text}]}}]);
  const compact=await request(app).get(base+'2/messages?after=0&compact=1').set('Authorization','Bearer reader').expect(200);
  expect(compact.body[0].delta.receipts).toBeUndefined();
  expect(compact.body[0].delta.entries).toEqual(delta.entries);
  const pollUrl=base+'2/messages?after=0&compact=1&poll=1';
  const gzip=await request(app).get(pollUrl).set('Authorization','Bearer reader').set('Accept-Encoding','gzip').expect(200);
  expect(gzip.headers['content-encoding']).toBe('gzip');
  expect(gzip.headers.vary).toContain('Accept-Encoding');
  expect(gzip.body).toEqual(compact.body);
  const plain=await request(app).get(pollUrl).set('Authorization','Bearer speaker').set('Accept-Encoding','gzip;q=0, identity').expect(200);
  expect(plain.headers['content-encoding']).toBeUndefined();
  expect(plain.body).toEqual(compact.body);
  await request(app).get(pollUrl).set('Accept-Encoding','gzip').expect(404);
  const behind=await request(app).get(base+'2/messages?after=2&compact=1').set('Authorization','Bearer reader').expect(409);
  expect(behind.body.code).toBe('GIT_HISTORY_BEHIND');
  expect((await read(2,0)).body[0].delta.receipts).toEqual(delta.receipts);
  expect((await read(2,1)).body).toEqual([]);expect((await read(3,0)).body).toEqual([]);
  expect((await request(app).get(base+'3/wallet').set('Authorization','Bearer speaker').expect(200)).body.account.available).toBe(1);
  await request(app).get('/api/git-live/team/room/archive-index').expect(404);
  const archive=await request(app).get('/api/git-live/team/room/archive-index').set('Authorization','Bearer reader').expect(200);
  expect(archive.body).toEqual({repositoryId:33,since,rooms:[{issue:2,tail:1}]});
  const index=await request(app).get(base+'archive-index?after=0&proofs=1').set('Authorization','Bearer reader').expect(200);
  const proof=index.body.rooms[0].proof;
  expect(proof).toMatchObject({tail:1,digest:expect.stringMatching(/^[a-f0-9]{64}$/),seal:expect.stringMatching(/^[a-f0-9]{64}$/)});
  await request(app).get(base+'2/archive-proof?at=1').expect(404);
  await request(app).get(base+'2/archive-proof?at=1').set('Authorization','Bearer reader').expect(200,proof);
  await request(app).post(base+'2/archive-conflict').set('Authorization','Bearer reader')
    .send({...proof,seal:'0'.repeat(64)}).expect(409);
  await request(app).post(base+'2/archive-conflict').set('Authorization','Bearer reader').send(proof).expect(200,{paused:false});
  await request(app).get(base+'2/messages?after=2&compact=1&poll=1').set('Authorization','Bearer reader')
    .expect(409).expect(res=>expect(res.body.code).toBe('GIT_HISTORY_BEHIND'));
  expect((await request(app).get(base+'2/archive?after=0').set('Authorization','Bearer reader').expect(200)).body).toEqual((await read(2,0)).body);
  expect(remote.mock.calls.some(([url])=>url.includes('/issues/comments'))).toBe(false);
  expect(remote.mock.calls.every(([,init])=>!init.method||init.method==='GET')).toBe(true);
});

it('does not initialize a new repository from an archive read during read-only rehearsal',async()=>{
  const store=await createTestStore();
  await store.set('access-mode','read-only');
  const app=await createTestApp({databaseSchema:store.db.schema});
  const origin='http://localhost', since='2026-12-11T02:00:00.000Z';
  vi.stubEnv('GONGLUN_PUBLIC_ORIGIN',origin);
  vi.stubGlobal('fetch',vi.fn(async (url:string)=>{
    if (url==='https://api.github.com/repos/team/room')
      return Response.json({id:33,full_name:'team/room',private:false});
    if (url.includes('/issues?state='))
      return Response.json([{number:1,id:101,user:{type:'Bot',login:'github-actions[bot]'},
        body:centralJournalBody(33,{origin,since,legacy:false}),created_at:since}]);
    throw Error('Unexpected fixture path '+url);
  }));
  await request(app).get('/api/git-live/team/room/archive-index').expect(503);
  expect(await store.db.prepare('SELECT repo FROM git_live_repositories').all()).toEqual([]);
});

it('imports the old balance, receipts and accepted posts once across two replicas',async()=>{
  const store=await createTestStore(), first=new GitLiveStore(store), second=new GitLiveStore(store);
  const since='2026-12-11T02:00:00.000Z', at=Date.parse(since)-10_000;
  const policy:CentralGitPolicy={repositoryId:71,journal:1,journalId:100,activatedAt:new Date(at).toISOString(),version:4,
    fee:1,service:{origin:'http://localhost',since,legacy:true}};
  const book=new RepositoryPointBook();
  const actor=42, issue=1;
  book.apply({kind:'beat',actor,issue,comment:1,at,nonce:randomUUID(),round:null});
  book.apply({kind:'beat',actor,issue,comment:2,at:at+1000,nonce:randomUUID(),round:1});
  book.apply({kind:'beat',actor,issue,comment:3,at:at+3000,nonce:randomUUID(),round:2});
  const delta={format:'gonglun-meeting-delta' as const,version:1 as const,meetingId:randomUUID(),baseHash:'old',
    entries:[{type:'text' as const,id:'local:'+randomUUID(),speakerId:await githubSpeakerId(actor),speaker:'member',at:since,text:'已入账发言'}]};
  book.apply({kind:'publish',actor,issue:7,comment:4,at:at+4000,login:'member',delta});
  const load=vi.fn(async()=>book);
  await Promise.all([first.initialize(policy,load),second.initialize(policy,load)]);
  await second.initialize(policy,load);
  expect(load).toHaveBeenCalledOnce();
  expect(await second.account(71,actor)).toMatchObject({available:1,count:3,duration:0});
  expect(await second.history(71,actor,1)).toEqual(book.histories.get(actor));
  expect(await second.messages(71,7,0)).toEqual([{...book.paid.get(7)![0],seq:1}]);
  const spend=()=>({...delta,entries:[{...delta.entries[0],id:'local:'+randomUUID()}]});
  const receipts=await Promise.all([first,second].map((db,i)=>db.settle(policy,7+i,{actor,login:'member',comment:0,delta:spend()},since)));
  expect(receipts.filter(r=>r.accepted)).toHaveLength(1);
  expect((await first.account(71,actor)).available).toBe(0);
});

it('preserves signed native parts when importing and settling archive batches',async()=>{
  const ledger=new GitLiveStore(await createTestStore()), book=new RepositoryPointBook();
  const since='2026-12-11T02:00:00.000Z', at=Date.parse(since)-10_000;
  const policy:CentralGitPolicy={repositoryId:71,journal:1,journalId:100,activatedAt:new Date(at).toISOString(),version:4,
    fee:1,service:{origin:'http://localhost',since,legacy:true}};
  const actor=42, issue=7, login='member', carrier='https://github.com/team/room/issues/7';
  const scope={meetingId:randomUUID(),baseHash:'base'}, speakerId=await githubSpeakerId(actor);
  const sign=()=>signDeviceBatch({format:'gonglun-meeting-delta',version:1,...scope,entries:[{
    type:'native',id:'local:'+randomUUID(),speakerId,speaker:login,at:since,relationType:null,
    parts:[{id:'body',type:'text',text:'签名原文'}],
  }]},carrier,actor);
  book.apply({kind:'beat',actor,issue:1,comment:1,at,nonce:randomUUID(),round:null});
  book.apply({kind:'beat',actor,issue:1,comment:2,at:at+1000,nonce:randomUUID(),round:1});
  book.apply({kind:'beat',actor,issue:1,comment:3,at:at+3000,nonce:randomUUID(),round:2});
  book.apply({kind:'publish',actor,issue,comment:4,at:at+4000,login,delta:await sign()});
  await ledger.initialize(policy,async()=>book);
  await ledger.settle(policy,issue,{actor,login,comment:0,delta:await sign()},since);
  const batches=await ledger.messages(policy.repositoryId,issue,0);
  expect(batches).toHaveLength(2);
  for(const {delta} of batches){
    const checked=await readDeviceBatch(delta,scope,carrier,actor);
    expect(checked.entries).toEqual(delta.entries);
  }
});

it('gets the shared stream cursor from the database when the first viewer brings an outdated cursor',async()=>{
  const batch:LiveBatch={seq:4,actor:1,comment:0,login:'member',delta:{format:'gonglun-meeting-delta',version:1,meetingId:randomUUID(),baseHash:'fixture',entries:[]}};
  const read=vi.fn(async (_repo:number,_issue:number,after:number) => after===3 ? [batch] : []);
  const hub=new GitRoomStreams(read,async()=>3);
  function viewer(after:number) {
    const frames:string[]=[];
    const events=new EventEmitter();
    const res=Object.assign(events,{set(){},flushHeaders(){},write(frame:string|Buffer){frames.push(frame.toString());},
      end:()=>events.emit('close'),destroy:()=>events.emit('close')});
    hub.subscribe(1,7,after,Date.now()+10000,res as unknown as ExpressResponse);
    return frames;
  }
  try {
    const ahead=viewer(999), current=viewer(3);
    await vi.waitFor(()=>expect(current).toContain('event: batches\ndata: '+JSON.stringify([batch])+'\n\n'));
    expect(ahead[0]).toContain('catchup');
    expect(current[0]).toContain('connected');
    expect(viewer(2)[0]).toContain('catchup');
    expect(read.mock.calls.every(([, ,after])=>after===3)).toBe(true);
  } finally {hub.close();}
});

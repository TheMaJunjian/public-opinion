import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { githubSpeakerId, RepositoryPointBook, type CentralGitPolicy, type PaidBatch } from '@gonglun/core';
import { extendDigest, firstDigest, type ArchiveProof } from '../../../packages/core/src/git-archive.js';
import { signDeviceBatch, readDeviceBatch } from '../../../frontend/src/utils/meetingDevice.js';
import { createTestStore, cleanupTestDatabases } from '../../server/src/test-database.js';
import { GitLiveStore } from '../../server/src/git-live-store.js';
import { maintainGitArchive } from './git-archive-maintenance.js';
import { migrateGitArchive } from './git-archive.js';

afterEach(async () => {vi.restoreAllMocks();await cleanupTestDatabases();});
const since='2026-12-01T00:00:00.000Z',repo=7,issue=2,actor=8,login='author',carrier='https://github.com/team/discussions/issues/2';
const policy:CentralGitPolicy = {version:4,repositoryId:repo,journal:1,journalId:300,activatedAt:since,fee:1,
  service:{origin:'https://example.org',legacy:false,since}};
const scope={meetingId:randomUUID(),baseHash:'base'};
async function publication(text:string):Promise<PaidBatch> {
  const delta=await signDeviceBatch({format:'gonglun-meeting-delta',version:1,...scope,entries:[{
    type:'native',id:'local:'+randomUUID(),speakerId:await githubSpeakerId(actor),speaker:login,at:since,relationType:null,
    parts:[{id:'body',type:'text',text}],
  }]},carrier,actor);
  return {actor,login,comment:0,delta};
}

it('detects both a rollback and a reused sequence and never trusts a client-supplied freeze or a stale checkout',async()=>{
  const store=await createTestStore(), db=new GitLiveStore(store);
  await db.initialize(policy,async()=>new RepositoryPointBook());
  const session=randomUUID(), at=Date.parse(since);
  await db.usage(policy,actor,session,'start',()=>at);
  await db.usage(policy,actor,session,'tick',()=>at+300000);
  const send=async (text:string)=>db.settle(policy,issue,await publication(text),since);
  await send('A');
  const prefix=await db.archive.proof(repo,issue,1);
  expect(await db.archive.report(repo,issue,prefix)).toEqual({paused:false});
  let prior!:ArchiveProof;
  await expect(store.db.session(async()=>{
    await send('B');
    prior=await db.archive.proof(repo,issue,2);
    throw Error('back to A');
  })).rejects.toThrow('back to A');
  await expect(db.archive.report(repo,issue+1,prior)).rejects.toMatchObject({status:409});
  await expect(db.archive.report(repo,issue,{...prior,digest:'0'.repeat(64)})).rejects.toMatchObject({status:409});
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  await expect(store.db.session(async()=>{
    expect(await db.archive.report(repo,issue,prior)).toEqual({paused:true});
    throw Error('restore again');
  })).rejects.toThrow('restore again');
  expect((await send('C')).accepted).toBe(true);
  await send('D');
  expect(await db.archive.report(repo,issue,prior)).toEqual({paused:true});
  expect(log).toHaveBeenCalledTimes(2);
  await expect(send('E')).rejects.toMatchObject({code:'GIT_ARCHIVE_PAUSED'});
  await expect(db.usage(policy,actor,session,'tick')).rejects.toMatchObject({code:'GIT_ARCHIVE_PAUSED'});
  const rows=await db.messages(repo,issue,0);
  expect(rows).toHaveLength(3);
  const dir=await mkdtemp(join(tmpdir(),'gonglun-archive-stale-'));
  try {
    await writeFile(join(dir,'index.json'),JSON.stringify({repositoryId:repo,format:'gonglun-live-1',since,lastIssue:0,rooms:{}}));
    await expect(maintainGitArchive(store,dir,'resume')).rejects.toThrow('已确认的历史冲突');
  } finally {await rm(dir,{recursive:true,force:true});}
});

it('checks legacy prefixes, compacts only verified history, recovers across page boundaries and preserves signatures',async()=>{
  const store=await createTestStore(), db=new GitLiveStore(store), book=new RepositoryPointBook();
  const rows = await Promise.all(Array.from({length:205},(_,i)=>publication('讨论内容'+i)));
  book.paid.set(issue,rows);
  await db.initialize({...policy,service:{...policy.service,legacy:true}},async()=>book);
  const before=[...await db.messages(repo,issue,0),...await db.messages(repo,issue,100),...await db.messages(repo,issue,200)];
  let chain:Uint8Array=firstDigest();
  for (const row of before) chain=extendDigest(chain,row);
  const proof=await db.archive.proof(repo,issue,205);
  expect(proof.digest).toBe(Buffer.from(chain).toString('hex'));
  expect((await db.archive.rooms(repo,0))[0].proof).toEqual(proof);
  const dir=await mkdtemp(join(tmpdir(),'gonglun-archive-verified-'));
  try {
    await mkdir(join(dir,String(issue)));
    const manifest={format:'gonglun-live-1',repositoryId:repo,since,lastIssue:issue,rooms:{[issue]:205}};
    await writeFile(join(dir,'index.json'),JSON.stringify(manifest));
    const segment=join(dir,String(issue),'1-205.jsonl');
    const lines=before.map(b=>JSON.stringify(b)).join('\n')+'\n';
    await writeFile(segment,lines.replace('讨论内容0','被替换'));
    await expect(maintainGitArchive(store,dir,'compact',35)).rejects.toThrow('历史分叉');
    await writeFile(segment,lines);
    await store.db.exec('UPDATE git_live_repositories SET paused=TRUE');
    await writeFile(join(dir,'index.json'),JSON.stringify({...manifest,rooms:{[issue]:1}}));
    const {rename}=await import('node:fs/promises');
    await rename(segment,join(dir,'original'));
    await writeFile(join(dir,String(issue),'1-1.jsonl'),JSON.stringify(before[0])+'\n');
    expect(await maintainGitArchive(store,dir,'check')).toMatchObject({pending:204,paused:true});
    await expect(maintainGitArchive(store,dir,'resume')).rejects.toThrow('最新完整');
    await rm(join(dir,String(issue),'1-1.jsonl'));
    await rename(join(dir,'original'),segment);
    await writeFile(join(dir,'index.json'),JSON.stringify(manifest));
    expect((await maintainGitArchive(store,dir,'check')).paused).toBe(true);
    await expect(maintainGitArchive(store,dir,'compact',35)).rejects.toThrow('请先核对');
    expect((await maintainGitArchive(store,dir,'resume')).paused).toBe(false);
    const compact=await maintainGitArchive(store,dir,'compact',35);
    expect(compact).toMatchObject({verified:205,compacted:170,paused:false});
    expect(compact.gzipBytes).toBeLessThan(compact.rawBytes);
    expect((await maintainGitArchive(store,dir,'compact',35)).compacted).toBe(0);
    for (const n of [0,90,101,150,199,205]) expect(await db.messages(repo,issue,n)).toEqual(before.slice(n,n+100));
    for (const {delta} of await db.messages(repo,issue,90)) {
      expect((await readDeviceBatch(delta,scope,carrier,actor)).entries).toEqual(delta.entries);
    }
    expect(await db.archive.proof(repo,issue,205)).toEqual(proof);
    expect((await store.db.prepare('SELECT COUNT(*) n FROM git_live_entry_ids').get())?.n).toBe(205);
    await store.db.exec("UPDATE git_live_cold SET checksum=decode(repeat('00',32),'hex') WHERE first_seq=1");
    await expect(db.messages(repo,issue,0)).rejects.toThrow('校验失败');
  } finally {await rm(dir,{recursive:true,force:true});}
},30000);

it('backfills pre-upgrade JSON in order without touching the original text or charge records',async()=>{
  const store=await createTestStore(), db=new GitLiveStore(store);
  const first=await publication('old-1'), second=await publication('old-2');
  await db.initialize(policy,async()=>new RepositoryPointBook());
  await store.db.exec('ALTER TABLE git_live_batches DROP COLUMN digest;ALTER TABLE git_live_rooms DROP COLUMN digest');
  await store.db.prepare('INSERT INTO git_live_rooms(repo,issue,tail) VALUES($1,$2,2)').run(repo,issue);
  await store.db.prepare('INSERT INTO git_live_batches(repo,issue,seq,batch) VALUES($1,$2,1,$3::json),($1,$2,2,$4::json)')
    .run(repo,issue,JSON.stringify(first),JSON.stringify(second));
  await store.transaction(()=>migrateGitArchive(store.db));
  expect((await db.archive.proof(repo,issue,2)).digest).toBe(extendDigest(extendDigest(firstDigest(),first),second).toString('hex'));
  expect((await db.messages(repo,issue,0)).map(row=>JSON.stringify(row.delta))).toEqual([first,second].map(row=>JSON.stringify(row.delta)));
  expect(await db.history(repo,actor,1)).toEqual([]);
});

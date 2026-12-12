import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { archiveFiles, extendDigest, firstDigest, parseLiveManifest, verifySegments, type ArchiveRow } from '../../../packages/core/src/git-archive.js';
import type { Store } from '../../server/src/db.js';
import { GitLiveArchive, maxSegmentBytes, unpackSegment } from '../../server/src/git-live-archive.js';

const zip = promisify(gzip);
type Mode = 'check' | 'compact' | 'resume';

async function readLocal(path:string) {
  const stat=await lstat(path);
  if (!stat.isFile() || stat.size>32*1024*1024) throw new Error('归档文件无效或体积异常。');
  return readFile(path,'utf8');
}

/** Keep the complete verified bytes in PostgreSQL. Compact at most one bounded page per transaction.
 * A failed transaction leaves the JSON rows intact. Receipts, balances and entry IDs never move. */
async function compact(store:Store, repo:number, issue:number, through:number) {
  let after=0, count=0, before=0, compressed=0;
  while (after < through) {
    const result = await store.db.session(async () => {
      const owner = await store.db.prepare('SELECT paused FROM git_live_repositories WHERE repo=$1 FOR SHARE')
        .get<{paused:boolean}>(repo);
      if (!owner || owner.paused) throw new Error('仓库已暂停，停止压缩。');
      const page = await store.db.prepare(`SELECT seq,batch,digest FROM git_live_batches
        WHERE repo=$1 AND issue=$2 AND seq>$3 AND seq<=$4 AND batch IS NOT NULL ORDER BY seq LIMIT 100 FOR UPDATE`)
        .all<{seq:number;batch:Omit<ArchiveRow,'seq'>;digest:Buffer}>(repo,issue,after,through);
      if (!page.length) return;
      const first=page[0].seq;
      const previous=first===1 ? firstDigest() : (await store.db.prepare('SELECT digest FROM git_live_batches WHERE repo=$1 AND issue=$2 AND seq=$3')
        .get<{digest:Buffer}>(repo,issue,first-1))?.digest;
      if (!previous) throw new Error('归档前一批的摘要缺失。');
      let digest:Uint8Array=previous, bytes=2;
      const rows:string[]=[];
      for (const {seq,batch,digest:expected} of page) {
        if (seq !== first+rows.length) break;
        const text=JSON.stringify({...batch,seq});
        bytes+=Buffer.byteLength(text)+1;
        if (bytes>maxSegmentBytes) break;
        digest=extendDigest(digest,batch);
        if (!expected.equals(digest)) throw new Error('待压缩记录校验未通过。');
        rows.push(text);
      }
      if (!rows.length) throw new Error('单条归档超过分段限制。');
      const last=first+rows.length-1, raw=Buffer.from('['+rows.join(',')+']');
      const payload=await zip(raw), checksum=createHash('sha256').update(raw).digest();
      const block={first_seq:first,last_seq:last,payload,checksum};
      if (JSON.stringify(await unpackSegment(block))!==raw.toString('utf8')) throw new Error('压缩分段回读失败。');
      await store.db.prepare('INSERT INTO git_live_cold(repo,issue,first_seq,last_seq,payload,checksum) VALUES($1,$2,$3,$4,$5,$6)')
        .run(repo,issue,first,last,payload,checksum);
      const updated=await store.db.prepare('UPDATE git_live_batches SET batch=NULL,cold_start=$3 WHERE repo=$1 AND issue=$2 AND seq BETWEEN $3 AND $4 AND batch IS NOT NULL')
        .run(repo,issue,first,last);
      if (updated.rowCount!==rows.length) throw new Error('归档期间记录发生变化。');
      return {last,count:rows.length,before:raw.length,compressed:payload.length};
    });
    if (!result) break;
    after=result.last;
    count+=result.count;
    before+=result.before;
    compressed+=result.compressed;
  }
  return {count,before,compressed};
}

export async function maintainGitArchive(store:Store, directory:string, mode:Mode, keepHot=1000) {
  if (!Number.isSafeInteger(keepHot) || keepHot < 0) throw new Error('保留批次数必须是非负整数。');
  if (mode !== 'check' && await store.setting<string>('access-mode') !== 'read-write') throw new Error('只读数据库不允许修改归档。');
  const state=parseLiveManifest(await readLocal(join(directory,'index.json')));
  const repo=state.repositoryId, archive=new GitLiveArchive(store.db);
  const registered=await store.db.prepare('SELECT since,paused FROM git_live_repositories WHERE repo=$1').get<{since:string;paused:boolean}>(repo);
  if (!registered || registered.since!==state.since) throw new Error('仓库编号或服务登记时间不一致。');
  const verified:Array<{issue:number; tail:number; digest:string; through:number}>=[];
  const dirs=await readdir(directory,{withFileTypes:true});
  if (dirs.some(d=>/^\d+$/.test(d.name) && (!d.isDirectory() || !Object.hasOwn(state.rooms,d.name))))
    throw new Error('归档目录与进度表不匹配。');
  for (const [id,tail] of Object.entries(state.rooms)) {
    const issue=Number(id), dir=join(directory,id);
    const files=await archiveFiles(dir,async path=>(await readdir(path,{withFileTypes:true})).map(entry=>({
      name:entry.name,ref:join(path,entry.name),kind:entry.isDirectory()?'directory':entry.isFile()?'file':'other',
    })));
    const git=await verifySegments([...files.keys()],tail,path=>readLocal(files.get(path)!));
    const proof=state.proofs?.[id];
    if (proof?.tail===tail && proof.digest!==git) throw new Error('Git 文件与归档摘要不一致，讨论 #'+issue);
    const room=await store.db.prepare('SELECT tail FROM git_live_rooms WHERE repo=$1 AND issue=$2').get<{tail:number}>(repo,issue);
    if (!room || room.tail<tail || (await archive.proof(repo,issue,tail)).digest!==git)
      throw new Error('数据库落后或历史分叉，讨论 #'+issue+'，请恢复含完整账目的备份。');
    let digest:Uint8Array=firstDigest();
    for (let cursor=0;cursor<tail;) {
      const page=await archive.page(repo,issue,cursor);
      if (!page.length) throw new Error('缺少数据库历史批次。');
      for (const row of page) {
        if (row.seq>tail) break;
        digest=extendDigest(digest,row);
        cursor=row.seq;
      }
    }
    if (Buffer.from(digest).toString('hex')!==git) throw new Error('数据库原文与归档不一致，讨论 #'+issue);
    verified.push({issue,tail,digest:git,through:Math.min(tail,room.tail-keepHot)});
  }
  const archived=verified.reduce((n,v)=>n+v.tail,0);
  const total=await store.db.prepare('SELECT COALESCE(SUM(tail),0)::bigint AS n FROM git_live_rooms WHERE repo=$1')
    .get<{n:number}>(repo);
  const result={repo,verified:archived,pending:(total?.n??0)-archived,paused:registered.paused,compacted:0,rawBytes:0,gzipBytes:0};
  if (mode === 'resume') {
    await store.db.session(async()=>{
      const owner=await store.db.prepare('SELECT since FROM git_live_repositories WHERE repo=$1 FOR UPDATE')
        .get<{since:string}>(repo);
      if (owner?.since!==state.since) throw new Error('恢复期间仓库登记已改变。');
      const conflicts=await store.db.prepare('SELECT issue,seq,digest FROM git_live_conflicts WHERE repo=$1')
        .all<{issue:number;seq:number;digest:Buffer}>(repo);
      for (const {issue,seq,digest} of conflicts) {
        if ((state.rooms[issue]??0)<seq || (await archive.proof(repo,issue,seq)).digest!==digest.toString('hex'))
          throw new Error('恢复库或归档尚未覆盖已确认的历史冲突，不能恢复写入。');
      }
      // Checking or compressing a verified prefix is safe, but resuming writes
      // requires a complete checkout, including all rooms absent from a stale index.
      const rooms=await store.db.prepare('SELECT issue,tail,digest FROM git_live_rooms WHERE repo=$1 AND tail>0')
        .all<{issue:number;tail:number;digest:Buffer}>(repo);
      const byIssue=new Map(verified.map(item=>[item.issue,item]));
      if (rooms.length!==verified.length || rooms.some(({issue,tail,digest})=>{
        const item=byIssue.get(issue);
        return !item || item.tail!==tail || item.digest!==digest.toString('hex');
      })) {
        throw new Error('恢复写入前请用最新完整的 Git 归档核对每场讨论。');
      }
      await store.db.prepare('DELETE FROM git_live_conflicts WHERE repo=$1').run(repo);
      await store.db.prepare('UPDATE git_live_repositories SET paused=FALSE WHERE repo=$1').run(repo);
    });
    result.paused=false;
  }
  if (mode === 'compact') {
    if (registered.paused) throw new Error('请先核对恢复库，再执行归档压缩。');
    for (const {issue,through} of verified) {
      const page=await compact(store,repo,issue,through);
      result.compacted+=page.count; result.rawBytes+=page.before; result.gzipBytes+=page.compressed;
    }
  }
  return result;
}

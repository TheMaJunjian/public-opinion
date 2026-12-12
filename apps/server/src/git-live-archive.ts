import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import type { PaidBatch } from '@gonglun/core';
import type { ArchiveProof, ArchiveRow } from '../../../packages/core/src/git-archive.js';
import { DomainError } from './db.js';
import type { Postgres } from './postgres.js';

const unzip = promisify(gunzip);
export const maxSegmentBytes = 4 * 1024 * 1024;
type Checkpoint = {issue:number; tail:number; digest:Buffer; proof_key:string};
type Segment = {first_seq:number; last_seq:number; payload:Buffer; checksum:Buffer};
type StoredRow = {seq:number; batch:PaidBatch|null; cold_start:number|null};

function seal(key:string, repo:number, issue:number, tail:number, digest:string) {
  return createHmac('sha256',key).update(JSON.stringify([repo,issue,tail,digest])).digest();
}

function prove(repo:number, row:Checkpoint): ArchiveProof {
  const digest = row.digest.toString('hex');
  return {tail:row.tail,digest,seal:seal(row.proof_key,repo,row.issue,row.tail,digest).toString('hex')};
}

/** Both the browser and the archival worker read the original JSON, including signed key order. */
export async function unpackSegment(block:Segment) {
  const bytes = await unzip(block.payload,{maxOutputLength:maxSegmentBytes});
  if (!createHash('sha256').update(bytes).digest().equals(block.checksum)) throw new Error('Git 归档分段校验失败。');
  const rows = JSON.parse(bytes.toString('utf8')) as ArchiveRow[];
  if (!Array.isArray(rows) || rows.length !== block.last_seq-block.first_seq+1 ||
      rows.some((row,i) => row.seq !== block.first_seq+i)) throw new Error('Git 归档分段不连续。');
  return rows;
}

export class GitLiveArchive {
  constructor(private db: Postgres) {}

  async page(repo:number,issue:number,after:number):Promise<ArchiveRow[]> {
    const rows = await this.db.prepare('SELECT seq,batch,cold_start FROM git_live_batches WHERE repo=$1 AND issue=$2 AND seq>$3 ORDER BY seq LIMIT 100')
      .all<StoredRow>(repo,issue,after);
    const starts = new Set<number>();
    for (const row of rows) if (row.cold_start !== null) starts.add(row.cold_start);
    const cold = new Map<number,ArchiveRow>();
    if (starts.size) {
      const blocks = await this.db.prepare('SELECT first_seq,last_seq,payload,checksum FROM git_live_cold WHERE repo=$1 AND issue=$2 AND first_seq=ANY($3::bigint[])')
        .all<Segment>(repo,issue,[...starts]);
      for (const block of blocks) for (const row of await unpackSegment(block)) cold.set(row.seq,row);
    }
    return rows.map(({seq,batch},i) => {
      if (seq !== after+i+1) throw new DomainError('讨论消息游标不连续，请核对备份。',409);
      const row = batch ? {...batch,seq} : cold.get(seq);
      if (!row) throw new DomainError('讨论消息归档缺少分段，请核对备份。',409);
      return row;
    });
  }

  async rooms(repo:number, after:number) {
    const rows = await this.db.prepare('SELECT issue,tail,digest,proof_key FROM git_live_rooms JOIN git_live_repositories USING(repo) WHERE repo=$1 AND issue>$2 ORDER BY issue LIMIT 200')
      .all<Checkpoint>(repo,after);
    return rows.map(row=>({issue:row.issue,tail:row.tail,proof:prove(repo,row)}));
  }

  async proof(repo:number, issue:number, seq:number) {
    const row = await this.db.prepare('SELECT issue,seq AS tail,digest,proof_key FROM git_live_batches JOIN git_live_repositories USING(repo) WHERE repo=$1 AND issue=$2 AND seq=$3')
      .get<Checkpoint>(repo,issue,seq);
    if (!row) throw new DomainError('未找到归档进度。',404);
    return prove(repo,row);
  }

  /** Untrusted readers can report a fork only with a checkpoint previously sealed by this repository.
   * A false claim, a different repository or an ordinary retry must never freeze writes. */
  async report(repo:number, issue:number, prior:ArchiveProof) {
    return this.db.session(async () => {
      const row=await this.db.prepare('SELECT proof_key FROM git_live_repositories WHERE repo=$1 FOR UPDATE')
        .get<{proof_key:string}>(repo);
      if (!row || !timingSafeEqual(seal(row.proof_key,repo,issue,prior.tail,prior.digest),Buffer.from(prior.seal,'hex')))
        throw new DomainError('无法确认归档凭据，请管理员核对恢复库。',409);
      const saved=await this.db.prepare('SELECT digest FROM git_live_batches WHERE repo=$1 AND issue=$2 AND seq=$3')
        .get<{digest:Buffer}>(repo,issue,prior.tail);
      if (saved?.digest.toString('hex') === prior.digest) return {paused:false};
      await this.db.prepare("INSERT INTO git_live_conflicts(repo,issue,seq,digest) VALUES($1,$2,$3,decode($4,'hex')) ON CONFLICT DO NOTHING")
        .run(repo,issue,prior.tail,prior.digest);
      const change=await this.db.prepare('UPDATE git_live_repositories SET paused=TRUE WHERE repo=$1 AND NOT paused').run(repo);
      if (change.rowCount) console.error('Git 归档与数据库历史不一致，已暂停仓库写入和计时。', {repo,issue,tail:prior.tail});
      return {paused:true};
    });
  }
}

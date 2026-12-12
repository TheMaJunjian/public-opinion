import { createHash } from 'node:crypto';
import { emptyPointsAccount, gitUsagePointMs, historyPageSize, observeGitUsage, publicationId, usageDay,
  type CentralGitPolicy, type DurationState, type PaidBatch, type PointReceipt, type RepositoryPointBook, type UsageAction } from '@gonglun/core';
import { DomainError, type Store } from './db.js';
import { batchDigest, extendDigest, firstDigest } from '../../../packages/core/src/git-archive.js';
import { GitLiveArchive } from './git-live-archive.js';

export type LiveBatch = PaidBatch & { seq: number };
export type RoomCursor = { repo: number; issue: number; after: number };
export type RoomChange = { repo: number; issue: number; tail: number };
type Account = {balance:number; duration:number; count:number; presence:DurationState};
const usedEntry = Symbol('entry already published');

export class GitLiveStore {
  private readonly channel: string;
  readonly archive: GitLiveArchive;
  constructor(private readonly store: Store, private readonly readOnlyRehearsal = false) {
    this.channel = 'gonglun_live_' + createHash('sha256').update(store.db.schema).digest('hex').slice(0,32);
    this.archive = new GitLiveArchive(store.db);
  }
  private get db() { return this.store.db; }
  private requireWritable() {
    if (this.readOnlyRehearsal) throw new DomainError('当前数据库为只读模式，业务写入和结算已禁用',503);
  }

  // Import once, under a repository-scoped lock. Readers can never observe a partial upgrade.
  async initialize(policy: CentralGitPolicy, legacy: () => Promise<RepositoryPointBook>) {
    const repo = policy.repositoryId;
    const existing = () => this.db.prepare('SELECT journal,since FROM git_live_repositories WHERE repo=$1').get<{journal:number;since:string}>(repo);
    const check = (row: {journal:number;since:string}) => {
      if (row.journal !== policy.journalId || row.since !== policy.service.since)
        throw new DomainError('仓库贡献点登记与服务端账目不一致。',409);
    };
    const known = await existing();
    if (known) return check(known);
    // GET requests can also trigger a first import.
    this.requireWritable();
    await this.db.session(async () => {
      await this.db.prepare("SELECT pg_advisory_xact_lock(hashtext('git-live-init'),hashtext($1))").get(String(repo));
      const row = await existing();
      if (row) return check(row);
      if (policy.service.legacy) {
        const book = await legacy();
        for (const [actor,account] of book.accounts)
          await this.db.prepare('INSERT INTO git_live_accounts(repo,actor,balance,count) VALUES($1,$2,$3,$4)').run(repo,actor,account.available,account.count);
        for (const [actor,receipts] of book.histories)
          for (let i=0;i<receipts.length;i+=200) await this.db.prepare(`INSERT INTO git_live_history(repo,actor,number,id,receipt)
            SELECT $1,$2,$3::bigint+n,item->>'id',item FROM jsonb_array_elements($4::jsonb) WITH ORDINALITY r(item,n)`)
            .run(repo,actor,i,JSON.stringify(receipts.slice(i,i+200)));
        for (const [issue,batches] of book.paid) {
          let digest: Uint8Array = firstDigest();
          for (let i=0;i<batches.length;i+=100) {
            const page=batches.slice(i,i+100);
            const hashes=page.map(batch=>{
              digest=extendDigest(digest,batch);
              return Buffer.from(digest).toString('hex');
            });
            await this.db.prepare(`INSERT INTO git_live_batches(repo,issue,seq,batch,digest)
              SELECT $1,$2,$3::bigint+n,item,decode(($5::text[])[n],'hex') FROM json_array_elements($4::json) WITH ORDINALITY r(item,n)`)
              .run(repo,issue,i,JSON.stringify(page),hashes);
            await this.db.prepare('INSERT INTO git_live_entry_ids(repo,id) SELECT $1,unnest($2::text[])')
              .run(repo,page.flatMap(batch=>batch.delta.entries.map(entry=>entry.id)));
          }
          await this.db.prepare('INSERT INTO git_live_rooms(repo,issue,tail,digest) VALUES($1,$2,$3,$4)').run(repo,issue,batches.length,Buffer.from(digest));
        }
      }
      await this.db.prepare('INSERT INTO git_live_repositories(repo,journal,since) VALUES($1,$2,$3)')
        .run(repo,policy.journalId,policy.service.since);
    });
  }
  private async lockedAccount(repo:number,actor:number) {
    this.requireWritable();
    await this.db.prepare('INSERT INTO git_live_accounts(repo,actor) VALUES($1,$2) ON CONFLICT DO NOTHING').run(repo,actor);
    const row=await this.db.prepare(`SELECT a.*,r.paused FROM git_live_accounts a JOIN git_live_repositories r USING(repo)
      WHERE repo=$1 AND actor=$2 FOR UPDATE OF a FOR SHARE OF r`).get<Account & {paused:boolean}>(repo,actor);
    if (!row || row.paused) throw new DomainError('仓库正在核对归档，已暂停发言和计时，请联系管理员。',503,'GIT_ARCHIVE_PAUSED');
    return row;
  }
  private async record(repo:number, account:Account, receipt:PointReceipt) {
    await this.db.prepare('INSERT INTO git_live_history(repo,actor,number,id,receipt) VALUES($1,$2,$3,$4,$5::jsonb)')
      .run(repo,receipt.actor,account.count+1,receipt.id,JSON.stringify(receipt));
    await this.db.prepare('UPDATE git_live_accounts SET count=count+1,balance=$3 WHERE repo=$1 AND actor=$2').run(repo,receipt.actor,receipt.balance);
  }
  async usage(policy:CentralGitPolicy,actor:number,session:string,action:UsageAction,now=Date.now) {
    const repo=policy.repositoryId;
    return this.db.session(async () => {
      const account=await this.lockedAccount(repo,actor), at=now();
      const {state,elapsed}=observeGitUsage(account.presence,session,action,at);
      if (Object.keys(state.sessions).length>64) throw new DomainError('此账号有过多同时打开的计时页面。',429);
      const duration=account.duration+elapsed, award=Math.floor(duration/gitUsagePointMs)-Math.floor(account.duration/gitUsagePointMs);
      await this.db.prepare('UPDATE git_live_accounts SET duration=$3,presence=$4::jsonb WHERE repo=$1 AND actor=$2').run(repo,actor,duration,JSON.stringify(state));
      let count=account.count;
      if (award) {
        const id = 'usage-v4-' + usageDay(at), prior = await this.receipt(repo,actor,id);
        const daily:PointReceipt = {id,kind:'usage',actor,user:actor,issue:policy.journal,comment:0,
          at:new Date(at).toISOString(),amount:(prior?.amount ?? 0)+award,accepted:true,balance:account.balance+award,
          ruleVersion:4,reason:'当日使用时长合计'};
        if (prior) {
          await this.db.prepare('UPDATE git_live_history SET receipt=$4::jsonb WHERE repo=$1 AND actor=$2 AND id=$3')
            .run(repo,actor,id,JSON.stringify(daily));
          await this.db.prepare('UPDATE git_live_accounts SET balance=$3 WHERE repo=$1 AND actor=$2').run(repo,actor,daily.balance);
        } else { await this.record(repo,account,daily); count++; }
      }
      return {available:account.balance+award,duration,count};
    });
  }
  async account(repo:number,actor:number) {
    const row=await this.db.prepare('SELECT balance,count,duration FROM git_live_accounts WHERE repo=$1 AND actor=$2').get<Account>(repo,actor);
    return {...emptyPointsAccount(),available:row?.balance??0,count:row?.count??0,duration:row?.duration??0};
  }
  async history(repo:number,actor:number,page:number) {
    return (await this.db.prepare('SELECT receipt FROM git_live_history WHERE repo=$1 AND actor=$2 AND number>$3 ORDER BY number LIMIT $4')
      .all<{receipt:PointReceipt}>(repo,actor,(page-1)*historyPageSize,historyPageSize)).map(row=>row.receipt);
  }
  async receipt(repo:number,actor:number,id:string) {
    return (await this.db.prepare('SELECT receipt FROM git_live_history WHERE repo=$1 AND actor=$2 AND id=$3')
      .get<{receipt:PointReceipt}>(repo,actor,id))?.receipt;
  }
  async settle(policy:CentralGitPolicy,issue:number,batch:PaidBatch,at:string) {
    const repo=policy.repositoryId, {actor,delta}=batch, id=publicationId(delta), entries=delta.entries.map(e=>e.id);
    return this.db.session(async () => {
      const account=await this.lockedAccount(repo,actor);
      const previous=await this.receipt(repo,actor,id);
      if (previous) {
        if (previous.issue!==issue || JSON.stringify(previous.entries)!==JSON.stringify(entries)) throw new DomainError('发言请求编号冲突。',409);
        return previous;
      }
      const fee=entries.length*policy.fee;
      let reason=account.balance<fee?'可用贡献点不足':undefined;
      if (!reason) {
        try {
          await this.db.session(async()=>{
            const result=await this.db.prepare('INSERT INTO git_live_entry_ids(repo,id) SELECT $1,unnest($2::text[]) ORDER BY 2 ON CONFLICT DO NOTHING')
              .run(repo,[...entries].sort());
            if (result.rowCount!==entries.length) throw usedEntry;
          });
        } catch(error) { if(error!==usedEntry)throw error; reason='发言已在其他批次入账'; }
      }
      if (!reason) {
        // The row lock serializes prefix extension even for simultaneous authors on different replicas.
        const room=await this.db.prepare(`INSERT INTO git_live_rooms(repo,issue,tail,digest) VALUES($1,$2,1,sha256($4::bytea || $3::bytea))
          ON CONFLICT(repo,issue) DO UPDATE SET tail=git_live_rooms.tail+1,digest=sha256(git_live_rooms.digest || $3::bytea)
          RETURNING tail,digest`).get<{tail:number;digest:Buffer}>(repo,issue,batchDigest(batch),firstDigest());
        // The notification becomes visible only after the charge and the publication commit.
        await this.db.prepare(`INSERT INTO git_live_batches(repo,issue,seq,batch,digest) VALUES($1,$2,$3,$4::json,$6)
          RETURNING pg_notify($5,repo || '/' || issue || '/' || seq)`)
          .run(repo,issue,room!.tail,JSON.stringify(batch),this.channel,room!.digest);
      }
      const receipt:PointReceipt={id,kind:'publish',actor,user:actor,issue,comment:batch.comment,at,amount:reason?0:-fee,
        accepted:!reason,balance:account.balance-(reason?0:fee),ruleVersion:4,entries,reason};
      await this.record(repo,account,receipt);
      return receipt;
    });
  }
  async messages(repo:number,issue:number,after:number) {
    return this.archive.page(repo,issue,after);
  }
  async tail(repo:number,issue:number) {
    const row=await this.db.prepare('SELECT tail FROM git_live_rooms WHERE repo=$1 AND issue=$2').get<{tail:number}>(repo,issue);
    return row?.tail ?? 0;
  }
  listen(changed:(change: RoomChange) => void, ready:() => void) {
    return this.db.listen(this.channel, payload => {
      const values = payload.split('/').map(Number);
      if (values.length !== 3 || values.some(n => !Number.isSafeInteger(n) || n <= 0)) return;
      const [repo,issue,tail] = values;
      changed({repo, issue, tail});
    }, ready);
  }
  /** One bounded query per set of rooms, including during a LISTEN outage. */
  async changedRooms(cursors: RoomCursor[]) {
    const changes: RoomChange[] = [];
    for (let i = 0; i < cursors.length; i += 2000) {
      const rows = cursors.slice(i,i+2000);
      changes.push(...await this.db.prepare(`SELECT v.repo,v.issue,COALESCE(r.tail,0) AS tail
        FROM unnest($1::bigint[],$2::bigint[],$3::bigint[]) AS v(repo,issue,cursor)
        LEFT JOIN git_live_rooms r USING(repo,issue) WHERE COALESCE(r.tail,0) <> v.cursor`)
        .all<RoomChange>(rows.map(r => r.repo),rows.map(r => r.issue),rows.map(r => r.after)));
    }
    return changes;
  }
  archiveRooms(repo: number, after: number) {
    return this.db.prepare('SELECT issue,tail FROM git_live_rooms WHERE repo=$1 AND issue>$2 ORDER BY issue LIMIT 200')
      .all<{issue:number;tail:number}>(repo, after);
  }
}

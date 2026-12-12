import { emptyPointsAccount, gitUsagePointMs, historyPageSize, observeGitUsage, publicationId, usageDay,
  type CentralGitPolicy, type DurationState, type PaidBatch, type PointReceipt, type RepositoryPointBook, type UsageAction } from '@gonglun/core';
import { DomainError, type Store } from './db.js';

export type LiveBatch = PaidBatch & { seq: number };
type Account = {balance:number; duration:number; count:number; presence:DurationState};
const usedEntry = Symbol('entry already published');

export class GitLiveStore {
  constructor(private readonly store: Store, private readonly readOnlyRehearsal = false) {}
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
          await this.db.prepare('INSERT INTO git_live_rooms(repo,issue,tail) VALUES($1,$2,$3)').run(repo,issue,batches.length);
          for (let i=0;i<batches.length;i+=100) {
            const page=batches.slice(i,i+100);
            await this.db.prepare(`INSERT INTO git_live_batches(repo,issue,seq,batch)
              SELECT $1,$2,$3::bigint+n,item FROM json_array_elements($4::json) WITH ORDINALITY r(item,n)`)
              .run(repo,issue,i,JSON.stringify(page));
            await this.db.prepare('INSERT INTO git_live_entry_ids(repo,id) SELECT $1,unnest($2::text[])')
              .run(repo,page.flatMap(batch=>batch.delta.entries.map(entry=>entry.id)));
          }
        }
      }
      await this.db.prepare('INSERT INTO git_live_repositories(repo,journal,since) VALUES($1,$2,$3)')
        .run(repo,policy.journalId,policy.service.since);
    });
  }
  private async lockedAccount(repo:number,actor:number) {
    this.requireWritable();
    await this.db.prepare('INSERT INTO git_live_accounts(repo,actor) VALUES($1,$2) ON CONFLICT DO NOTHING').run(repo,actor);
    return (await this.db.prepare('SELECT * FROM git_live_accounts WHERE repo=$1 AND actor=$2 FOR UPDATE').get<Account>(repo,actor))!;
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
      if (award) {
        const id = 'usage-v4-' + usageDay(at), prior = await this.receipt(repo,actor,id);
        const daily:PointReceipt = {id,kind:'usage',actor,user:actor,issue:policy.journal,comment:0,
          at:new Date(at).toISOString(),amount:(prior?.amount ?? 0)+award,accepted:true,balance:account.balance+award,
          ruleVersion:4,reason:'当日使用时长合计'};
        if (prior) {
          await this.db.prepare('UPDATE git_live_history SET receipt=$4::jsonb WHERE repo=$1 AND actor=$2 AND id=$3')
            .run(repo,actor,id,JSON.stringify(daily));
          await this.db.prepare('UPDATE git_live_accounts SET balance=$3 WHERE repo=$1 AND actor=$2').run(repo,actor,daily.balance);
        } else await this.record(repo,account,daily);
      }
      return {available:account.balance+award,duration};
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
        const room=await this.db.prepare(`INSERT INTO git_live_rooms(repo,issue,tail) VALUES($1,$2,1)
          ON CONFLICT(repo,issue) DO UPDATE SET tail=git_live_rooms.tail+1 RETURNING tail`).get<{tail:number}>(repo,issue);
        await this.db.prepare('INSERT INTO git_live_batches(repo,issue,seq,batch) VALUES($1,$2,$3,$4::json)')
          .run(repo,issue,room!.tail,JSON.stringify(batch));
      }
      const receipt:PointReceipt={id,kind:'publish',actor,user:actor,issue,comment:batch.comment,at,amount:reason?0:-fee,
        accepted:!reason,balance:account.balance-(reason?0:fee),ruleVersion:4,entries,reason};
      await this.record(repo,account,receipt);
      return receipt;
    });
  }
  async messages(repo:number,issue:number,after:number) {
    return (await this.db.prepare('SELECT seq,batch FROM git_live_batches WHERE repo=$1 AND issue=$2 AND seq>$3 ORDER BY seq LIMIT 100')
      .all<{seq:number;batch:PaidBatch}>(repo,issue,after)).map(({seq,batch})=>({...batch,seq}));
  }
  async tail(repo:number,issue:number) {
    const row=await this.db.prepare('SELECT tail FROM git_live_rooms WHERE repo=$1 AND issue=$2').get<{tail:number}>(repo,issue);
    return row?.tail ?? 0;
  }
  archiveRooms(repo: number, after: number) {
    return this.db.prepare('SELECT issue,tail FROM git_live_rooms WHERE repo=$1 AND issue>$2 ORDER BY issue LIMIT 200')
      .all<{issue:number;tail:number}>(repo, after);
  }
}

import { DomainError } from './db.js';
import type { GitLiveStore } from './git-live-store.js';
import { displayBatch } from './git-live-stream.js';

type Page = {until:number; bytes:number; result:Promise<Buffer>};

/** Request authorization always runs before this cache. Only the public display
 * format can be shared, scoped by the verified numeric repository and Issue.
 * Archive clients must get the original JSON and receipts. */
export class GitDisplayPages {
  private pages = new Map<string,Page>();
  private bytes = 0;

  constructor(private ledger: Pick<GitLiveStore,'messages'|'tail'>) {}

  private async load(repo:number, issue:number, after:number) {
    const rows = await this.ledger.messages(repo,issue,after);
    if (!rows.length && after>0 && after>await this.ledger.tail(repo,issue)) {
      throw new DomainError('本机的讨论进度超过了服务器，请联系管理员核对归档。',409,'GIT_HISTORY_BEHIND');
    }
    return Buffer.from(JSON.stringify(rows.map(displayBatch)));
  }

  private remove(key:string) {
    const item=this.pages.get(key);
    if(item) this.bytes-=item.bytes;
    this.pages.delete(key);
  }
  invalidate(repo:number, issue:number) {
    const prefix=repo+'/'+issue+'/';
    for(const key of this.pages.keys()) if(key.startsWith(prefix))this.remove(key);
  }
  get(repo:number, issue:number, after:number, poll:boolean) {
    // The initial read and explicit catch-up always ask PostgreSQL directly.
    if(!poll)return this.load(repo,issue,after);
    const key=repo+'/'+issue+'/'+after, now=Date.now(), old=this.pages.get(key);
    if(old && old.until>now)return old.result;
    if(old)this.remove(key);
    const result=this.load(repo,issue,after);
    const entry={until:now+1000,bytes:0,result};
    this.pages.set(key,entry);
    if(this.pages.size>1024)this.remove(this.pages.keys().next().value!);
    void result.then(buffer=>{
      if(this.pages.get(key)!==entry)return;
      if(buffer.byteLength>256*1024){this.remove(key);return;}
      entry.bytes=buffer.byteLength;
      this.bytes+=entry.bytes;
      while(this.bytes>8*1024*1024)this.remove(this.pages.keys().next().value!);
    },()=>{if(this.pages.get(key)===entry)this.remove(key);});
    return result;
  }
}

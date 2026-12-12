import type { ExportData } from '../api/client';
import { meetingAppendParent } from './meetingAppend';

// Fixed offsets keep a chronological append local to the last page. All keys are
// owned by one view identity and are read/written inside the head's IDB transaction.
const fields = ['messages','relations','users'] as const;
type Field = typeof fields[number];
export type GitPages = {messages:number;relations:number;users?:number};
export const gitPagePrefix = '__git_page__:';
const width=128;
const key = (view:string,field:Field,page:number) => gitPagePrefix+view+':'+field+':'+page;

export function writeGitPages(store: IDBObjectStore, view:string, data:ExportData, baseline:ExportData, previous?:GitPages) {
  const pages:GitPages={messages:data.messages.length,relations:data.relations.length,users:data.users?.length};
  const appended=meetingAppendParent(data)===baseline;
  for (const field of fields) {
    const rows=data[field] ?? [], old=baseline[field] ?? [];
    const count=previous?.[field] ?? 0;
    if (rows===old && count===rows.length) continue;
    // Ordered append shares all old messages and relations. Author names can
    // still change in an earlier page, so keep checking the user list.
    const start=appended && field!=='users' && count===old.length && count<=rows.length
      ? Math.floor(count/width)*width : 0;
    for (let i=start;i<rows.length;i+=width) {
      const end=Math.min(i+width,rows.length);
      let same=Math.min(i+width,count)===end;
      for (let n=i;same && n<end;n++) if (rows[n]!==old[n]) same=false;
      if (!same) store.put(rows.slice(i,end),key(view,field,i/width));
    }
    for (let i=Math.ceil(rows.length/width); i<Math.ceil(count/width); i++) store.delete(key(view,field,i));
  }
  return pages;
}

export function removeGitPages(store:IDBObjectStore, view:string, pages?:GitPages) {
  if (!pages) return;
  for (const field of fields) for (let i=0;i<(pages[field]??0);i+=width) store.delete(key(view,field,i/width));
}

export function readGitPages(store:IDBObjectStore, view:string, data:ExportData, pages:GitPages) {
  for (const field of fields) {
    const size=pages[field];
    if (field==='users' && size===undefined) continue;
    const rows:unknown[]|undefined=data[field];
    if (!rows || rows.length || size===undefined || !Number.isSafeInteger(size) || size<0) {
      store.transaction.abort();
      return;
    }
    for (let i=0;i<size;i+=width) {
      const request=store.get(key(view,field,i/width));
      request.onsuccess=()=>{
        const values=request.result;
        if (!Array.isArray(values) || values.length!==Math.min(width,size-i) || rows.length!==i) {
          // Never attach a saved cursor to an incomplete discussion.
          store.transaction.abort();
          return;
        }
        rows.push(...values);
      };
    }
  }
}

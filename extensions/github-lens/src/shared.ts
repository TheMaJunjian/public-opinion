import type {Thread} from './capture'
import type {Fingerprints} from './reuse'
import type {Notes,Note} from './batches'
import {validRows,vocabulary} from '../helper/graph.mjs'

export type Row=[string,number,number,number]
export interface Channel {scope:string;origin:string}
export interface Discovery {channel?:Channel;rows?:Row[];source?:'sample'|'channel';failed?:boolean;auto?:boolean}
export interface Lookup extends Discovery {packaged?:Row[];open?:boolean;provider?:Channel;enabled?:boolean}

// In a threaded discussion, proximity is not evidence for a link across two
// branches. Keep explicit quotes. A flat issue has no native branches to check.
export function withinBranch(t:Thread,n:Note):Note{
  const p=t.posts[n.id-1],to=t.posts[n.target-1]
  if(!n.target||!p||!to||p.quotes.includes(n.target)||!['discussions','item'].includes(t.kind))return n
  if(n.target===1&&!p.parent&&!p.outsideParent)return n
  const branch=(id:number)=>{
    let parent=t.posts[id-1].parent
    while(parent&&parent<id){id=parent;parent=t.posts[id-1].parent}
    return id
  }
  if(branch(p.id)===branch(to.id))return n
  return {...n,target:0,relation:'未判定'}
}

// Retrying is a separate, explicit action. Never offer a local edit, an
// imported file, or another author's already-matched records for publication.
export function unpublished(notes:Notes,remote:Notes):Notes{
  return Object.fromEntries(Object.values(notes).filter(n=>n.verifiedLocal&&!n.edited&&!n.reviewed&&
    !n.shared&&!n.imported&&!remote[n.id]).map(n=>[n.id,n]))
}

// Only pass this run (or explicit verified retry) and records from the same
// live directory. Local history, drafts, other channels and edits stay private.
export function encodeRows(t:Thread,i:Fingerprints,fresh:Notes,previous:Notes={}):Row[]{
  const rows:Row[]=[],numbers=new Map<number,number>()
  const needed=new Set<number>()
  // Keep a topic anchor for discovery when all accepted relations are on later pages.
  if(t.whole&&t.posts.length)needed.add(1)
  const accepted:Notes={}
  for(const p of t.posts){
    const n=fresh[p.id]??previous[p.id]
    if(!n||n.id!==p.id||n.imported||n.edited||n.reviewed||(!fresh[p.id]&&!n.shared))continue
    if((i.lines.get(n.id)?.indexOf(n.evidence)??-1)<0)continue
    const safe=withinBranch(t,n)
    accepted[n.id]=safe
    needed.add(n.id)
    if(safe.target)needed.add(safe.target)
  }
  for(const p of t.posts){
    if(!needed.has(p.id))continue
    const n=accepted[p.id],key=i.byId.get(p.id)
    const line=n?i.lines.get(p.id)?.indexOf(n.evidence):-1
    const target=n?.target?numbers.get(n.target):0
    if(!key||line===undefined||target===undefined)throw Error('无法核对共享关系，请重新读取。')
    rows.push([key,line,n?vocabulary.indexOf(n.relation):0,target])
    numbers.set(p.id,rows.length)
  }
  if(!validRows(rows))throw Error('没有适合共享的本次整理结果。')
  return rows
}

// Rehydrate at the reader, never use the ordering in a shared file as a page ID.
// A missing, changed or now later target invalidates just the affected reading.
export function matchRows(t:Thread,i:Fingerprints,rows?:Row[]):Notes{
  const notes:Notes={}
  if(!rows||!validRows(rows))return notes
  for(const [fingerprint,line,tag,to] of rows){
    if(line<0)continue
    const id=i.byHash.get(fingerprint)
    const target=to?i.byHash.get(rows[to-1][0]):0
    if(!id||target===undefined||target>=id)continue
    const evidence=i.lines.get(id)?.[line]
    if(!evidence)continue
    const n:Note={id,target,relation:vocabulary[tag],evidence,
      shared:true,model:'local-extract',truncated:i.limited.has(id)}
    notes[id]=withinBranch(t,n)
  }
  return notes
}

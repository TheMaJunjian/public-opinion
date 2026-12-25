import type {Thread} from './capture'
import {sectionUrl} from './pages'
import {hash,maxRows} from '../helper/graph.mjs'
import {splitBody,type Notes,type Note} from './batches'
import {labels} from '../helper/engine.mjs'

import {publicPostPartId} from '../../../frontend/src/utils/publicPostSource'
export const dataId=publicPostPartId
export interface Fingerprints {
  url:string
  byId:Map<number,string>
  byHash:Map<string,number>
  lines:Map<number,string[]>
  limited:Set<number>
}
interface Stored {
  verifiedLocal?:boolean
  fingerprint:string
  line:number
  relation:string
  target:string
  model:string
  reviewed:boolean
  edited:boolean
  imported:boolean
}
export interface Saved {whole?:boolean;url:string;version:1;title:string;updated:string;items:Stored[]}
const digest=(value:unknown)=>hash(JSON.stringify(value))

// Stable across insertions. A changed parent, quotation source or semantic target
// invalidates the dependent reading, including when a GitHub post is edited in place.
export async function identify(thread:Thread):Promise<Fingerprints>{
  const part=thread.section?.number??1
  const url=sectionUrl(thread.url,part)
  const byId=new Map<number,string>(),byHash=new Map<string,number>()
  const lines=new Map<number,string[]>(),limited=new Set<number>()
  // CSS and GitHub's copy button can insert an extra blank row after a
  // preformatted block. Keep all code blocks separately, byte for byte.
  const prose=(s:string)=>s.replace(/\r\n/g,'\n').replace(/\n(?:[ \t]*\n)+/g,'\n\n')
  const base=new Map(await Promise.all(thread.posts.map(async p=>[p.id,await digest(
    [dataId,url,thread.title,p.anchor,p.author,prose(p.text),prose(p.own),p.code??[]])] as const)))
  await Promise.all(thread.posts.map(async p=>{
    const fingerprint=await digest([base.get(p.id),p.parent?base.get(p.parent):null,p.quotes.map(id=>base.get(id))])
    byId.set(p.id,fingerprint);byHash.set(fingerprint,p.id)
    const input=splitBody(p)
    // A repeated first post is context only. Do not accept a second reading
    // for it, even if a shared file explicitly provides one.
    lines.set(p.id,p.contextOnly?[]:input.lines)
    if(input.cut)limited.add(p.id)
  }))
  return {url,byId,byHash,lines,limited}
}

export function encodeNote(index:Fingerprints,note:Note):Stored{
  const {id,relation,model}=note
  const line=index.lines.get(id)?.indexOf(note.evidence)??-1
  const fingerprint=index.byId.get(id)
  const target=note.target?index.byId.get(note.target):''
  if(line<0||!fingerprint||target===undefined)throw Error('关系与当前发言不匹配，请重新读取。')
  return {fingerprint,line,relation,target,model,reviewed:!!note.reviewed,edited:!!note.edited,imported:!!note.imported}
}

export function pack(thread:Thread,index:Fingerprints,notes:Notes):Saved{
  return {url:index.url,version:1,...(thread.whole?{whole:true}:{}),title:thread.title+(thread.section?' · 第 '+thread.section.number+' 段':''),updated:new Date().toISOString(),items:Object.values(notes).filter(n=>!n.shared).map(n=>({...encodeNote(index,n),...(n.verifiedLocal?{verifiedLocal:true}:{})}))}
}

// Never trust supplied IDs, excerpts, URLs, review status, or executable content.
// Legacy summaries are ignored. All source text is read from the current page.
export function restore(index:Fingerprints,record:Saved,importing=false):Notes{
  if(record?.version!==1||record.url!==index.url||!Array.isArray(record.items)||record.items.length>150)
    throw Error('该文件不属于当前讨论，或不是兼容的公论整理文件。')
  const result:Notes={}
  for(const item of record.items){
    const id=index.byHash.get(item?.fingerprint)
    if(!id||result[id]||!Number.isInteger(item.line)||item.line<0)continue
    const target=item.target===''?0:index.byHash.get(item.target)
    const evidence=index.lines.get(id)?.[item.line]
    if(target===undefined||target>=id||!evidence||!labels.includes(item.relation)||(target===0)!==(item.relation==='未判定')||
      typeof item.model!=='string'||item.model.includes('://')||!/^[\w.:/-]{1,128}$/.test(item.model))continue
    result[id]={id,evidence,relation:item.relation,target,model:item.model,
      ...(!importing&&!item.imported&&item.verifiedLocal===true?{verifiedLocal:true}:{}),
      reviewed:!importing&&item.reviewed===true,edited:item.edited===true,imported:importing||item.imported===true,truncated:index.limited.has(id)}
  }
  return result
}

// The browser's bounded local cache is separate from imported documents and
// shared channels. Decode batches through the same bounded row checks.
export function restoreLocal(index:Fingerprints,record:Saved):Notes{
  if(!record?.whole)return restore(index,record)
  if(record.version!==1||record.url!==index.url||!Array.isArray(record.items)||record.items.length>maxRows)
    throw Error('本机整帖索引格式无效。')
  const notes:Notes={}
  for(let i=0;i<record.items.length;i+=150)
    Object.assign(notes,restore(index,{...record,items:record.items.slice(i,i+150)}))
  return notes
}

export function readShared(data:unknown,index:Fingerprints):Notes{
  const file=data as {format?:string;formatVersion?:number;messages?:Array<{parts?:Array<{id?:string;type?:string;value?:{source?:string;note?:Stored}}>}>}
  if(file?.format!=='gonglun-view-3'||file.formatVersion!==5||!Array.isArray(file.messages)||file.messages.length>10000)
    throw Error('请选择本插件导出的公论文档。')
  const items:Stored[]=[]
  let source=''
  for(const message of file.messages){
    if(!Array.isArray(message?.parts))continue
    const entry=message.parts.find(part=>part?.id===dataId&&part.type==='data')?.value
    if(!entry)continue
    if(entry.source!==index.url)throw Error('请在导出文件对应的讨论页和分段打开。')
    source=index.url
    if(entry.note)items.push(entry.note)
  }
  if(!source||!items.length)throw Error('未找到可复用的关系索引，请选择带有整理结果的公论文档。')
  if(items.length>maxRows)throw Error('整理文件超过 1,000 条记录。')
  const accepted:Notes={}
  for(let start=0;start<items.length;start+=150){
    const batch=restore(index,{version:1,url:source,items:items.slice(start,start+150),title:'',updated:''},true)
    for(const r of Object.values(batch))accepted[r.id]??=r
  }
  return accepted
}

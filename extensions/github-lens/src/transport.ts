import type {Thread,ExtraPost} from './capture'
import type {Channel,Lookup,Row} from './shared'
import type {Batch,Note} from './batches'
import {validateResult} from '../helper/engine.mjs'
import {auditVerdict} from '../helper/audit.mjs'
import {sameCapture,type Packet,type Review} from './quality'

export interface Status {relationsOnly?:boolean;captureAudit?:boolean;writer?:Channel;online:boolean;models:string[];configured:boolean;apiModel:string;busy:boolean}
export interface Result {records:Omit<Note,'model'|'truncated'>[];usage:{input:number;output:number;model:string};time:number;errors:number[]}
export type Model={provider:'openai'|'local';model:string}
export const close=()=>chrome.runtime.sendMessage({op:'close',key:location.hash.slice(1)})
export const locate=(anchor:string,excerpt?:string)=>chrome.runtime.sendMessage({op:'locate',anchor,excerpt,key:location.hash.slice(1)})
export async function read(section?:number,fresh=false,expand=false,supplement?:ExtraPost[],whole=false,carryLookup=false){
  const answer=await chrome.runtime.sendMessage({op:expand?'expand':'read',section,fresh,supplement,whole,carryLookup,key:location.hash.slice(1)}) as {thread?:Thread;lookup:Lookup;error?:string}|null
  if(!answer?.thread)throw Error(answer?.error||'页面已变化。请在原页重新打开公论。')
  return {thread:answer.thread,lookup:answer.lookup??{}}
}
async function request<T>(path:string,data:unknown,signal?:AbortSignal):Promise<T>{
  let response
  try{
    response=await fetch('http://127.0.0.1:18947/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
      credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
      body:JSON.stringify(data),signal:signal??AbortSignal.timeout(5000)})
  }catch{throw Error('无法连接本机服务。请打开 Start.cmd 后刷新模型。')}
  const result=await response.json()
  if(!response.ok)throw Error(typeof result?.error==='string'?result.error:'整理失败。')
  return result
}
export async function verifyCapture(t:Thread,signal:AbortSignal){
  signal.throwIfAborted()
  const answer=await chrome.runtime.sendMessage({op:'verify',whole:t.whole===true,section:t.section?.number??1,key:location.hash.slice(1)}) as
    {thread?:Thread}|null
  signal.throwIfAborted()
  if(!answer?.thread||!sameCapture(t,answer.thread))throw Error('原页在读取后发生变化，已停止。请重新读取后再审核。')
}
export async function reviewCapture(thread:Thread,packet:Packet,options:Model,signal:AbortSignal,confirmed:boolean):Promise<Review>{
  if(options.provider==='openai'&&(!thread.publicSource||!confirmed))throw Error('云端审核需要确认公开页面和本次发送范围。')
  const r=await request<Pick<Review,'time'|'usage'|'verdict'>>('audit',{...options,packet,auditConfirmed:confirmed},signal)
  const verdict=auditVerdict(packet,r?.verdict)
  return {thread,packet,options,time:r.time,usage:r.usage,verdict}
}
export const publish=(channel:Channel,key:string,rows:Row[],previous:string|null)=>request<{ok:boolean}>('publish',{channel,key,rows,previous},AbortSignal.timeout(16500))
export const check=()=>request<Status>('status',{})
export async function organize(options:Model,batch:Batch,signal:AbortSignal,confirmed:boolean){
  const result=await request<Result>('analyze',{...options,batch,confirmed,relationsOnly:true},signal)
  if(!Array.isArray(result?.records))throw Error('服务返回无效。')
  // Check the local helper output against the exact data displayed in this frame.
  const answer:Record<string,unknown>={}
  for(const r of result.records){
    const p=batch.posts.find(post=>post.id===r.id)
    if(p)answer['m'+r.id]={target:r.target,relation:r.relation,evidence:p.lines.indexOf(r.evidence)+1}
  }
  return {...result,...validateResult(batch,answer)} as Result
}

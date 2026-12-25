import type {Thread,Post} from './capture'
export interface Input {id:number;parent?:number;quotes:number[];lines:string[]}
export interface Batch {title:string;posts:Input[];context:Input[]}
export interface Note {verifiedLocal?:boolean;shared?:boolean;id:number;evidence:string;target:number;relation:string;reviewed?:boolean;imported?:boolean;edited?:boolean;model:string;truncated:boolean}
export type Notes = Record<number,Note>
export const batchLimit=8
// Closing keywords are instructions attached to a proposed change. By
// themselves they cannot establish that the problem has already been fixed.
export const issueLinkOnly=(text:string)=>/^(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)\s*:?\s*(?:[\w.-]+\/[\w.-]+)?#\d+[.。!]?$/i.test(text.trim())
export function splitBody(post:Post) {
  const content = post.own
  if(issueLinkOnly(content))return {lines:[],cut:false}
  // Exact, contiguous excerpts. Retain beginning and end when the budget runs out.
  const chunks=content.split(/\n+|(?<=[。！？])|(?<=[.!?])\s+(?=[A-Z]|[a-z][a-z-]+\s)/u).map(v=>v.trim()).filter(Boolean)
  const lines=chunks.flatMap(v=>v.match(/[\s\S]{1,540}(?:\s+|$)|[\s\S]{1,540}/gu)??[]).map(v=>v.trim()).filter(Boolean)
  const budget=2360
  const cut=lines.length>56||lines.join('').length>budget
  if(!cut)return {lines,cut}
  const last=lines.slice(-2)
  const first:string[]=[]
  let remaining=budget-last.join('').length
  for(const l of lines.slice(0,-last.length)){
    if(l.length>remaining||first.length>=54)break
    first.push(l);remaining-=l.length
  }
  return {lines:[...first,...last],cut}
}
export function batchesFor(thread:Thread,skip:ReadonlySet<number>=new Set(),limit=batchLimit){
  const inputs=new Map<number,Input>()
  const cut=new Set<number>()
  const batches:Batch[]=[]
  let posts:Input[]=[],length=0
  function flush(){
    if(!posts.length)return
    const seen=new Set(posts.map(p=>p.id))
    const want=new Set([1,...posts.flatMap(p=>[...p.quotes,p.parent]),posts[0].id-1])
    const context:Input[]=[]
    for(const n of want) {
      if(!n||seen.has(n)||n>=posts[0].id||context.length>=8)continue
      const other=inputs.get(n)
      if(other)context.push({...other,lines:[other.lines.join(' ').slice(0,240)]})
    }
    batches.push({title:thread.title,posts,context});posts=[];length=0
  }
  for(const p of thread.posts) {
    const {lines,cut:truncated}=splitBody(p)
    if(!lines.length)continue
    if(truncated&&!p.contextOnly)cut.add(p.id)
    const input={id:p.id,quotes:p.quotes.slice(0,6),parent:p.parent,lines}
    const size=lines.join('').length
    inputs.set(input.id,input)
    if(p.contextOnly||skip.has(p.id))continue
    if(posts.length>=limit||length+size>6600)flush()
    posts.push(input);length+=size
  }
  flush()
  return {batches,cut}
}

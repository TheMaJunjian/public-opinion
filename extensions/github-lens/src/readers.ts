import {pageBatch} from './document'
import {sectionUrl} from './pages'
import {parseSource,readSourceFile,type SourceBatch} from './inputs'
import type {Thread} from './capture'
import type {PageBinding} from './ingest'

export interface InputSnapshot {
  batch: SourceBatch
  page?: PageBinding
  partial?: boolean
  acknowledge?: () => void
  afterDisplay?: () => void
}
export interface InputReader {
  name: string
  read: (signal:AbortSignal) => Promise<InputSnapshot|undefined>
  expand?: (signal:AbortSignal) => Promise<InputSnapshot>
}

export function fileInput(handle:FileSystemFileHandle):InputReader {
  let source:string|undefined
  let offset=0,guard:Uint8Array=new Uint8Array()
  const lines=/\.jsonl$/i.test(handle.name)
  const bytes=async(file:File,from:number,to:number)=>new Uint8Array(await file.slice(from,to).arrayBuffer())
  return {name:handle.name, async read(signal) {
    const file=await handle.getFile()
    signal.throwIfAborted()
    if(lines){
      // A growing stream is not a sequence of complete JSON files. Only
      // advance past complete lines that the workbench has actually saved,
      // or that the private queue has room for. Retrying is idempotent.
      if(file.size<offset||guard.length&&
        (await bytes(file,offset-guard.length,offset)).some((v,i)=>v!==guard[i]))
        throw Error('跟读文件已被截断或覆盖，请重新选择。')
      if(offset===file.size)return
      const limit=512*1024
      const block=await bytes(file,offset,offset+limit)
      let count=0,end=0
      for(let i=0;i<block.length;i++){
        if(block[i]!==10)continue
        end=i+1
        if(++count>=128)break
      }
      if(!end){
        if(block.length===limit)throw Error('单行超过 512 KiB，请检查 JSONL 文件。')
        return
      }
      const text=new TextDecoder('utf-8',{fatal:true}).decode(block.subarray(0,end))
      const start=offset, next=start+end
      const tail=await bytes(file,Math.max(0,next-512),next)
      const commit=()=>{
        if(offset!==start)return
        offset=next
        guard=tail
      }
      signal.throwIfAborted()
      if(!text.trim()){commit();return}
      const batch=parseSource(text,true,source)
      return {batch,acknowledge:()=>{source=batch.source;commit()}}
    }
    const batch = await readSourceFile(file)
    signal.throwIfAborted()
    if (source && batch.source !== source) throw Error('文件的来源编号已改变，已停止跟读。')
    return {batch,acknowledge:()=>{source=batch.source}}
  }}
}

export function pageInput(thread:Thread, expected:string, onRead:(t:Thread)=>void):InputReader {
  const section = thread.section?.number ?? 1
  const whole = !!thread.whole || (!thread.section && section === 1)
  const refresh=async(signal:AbortSignal,expand=false)=>{
    const key=location.hash.slice(1)
    const halt=()=>void chrome.runtime.sendMessage({op:'halt',key}).catch(()=>{})
    if(expand)signal.addEventListener('abort',halt,{once:true})
    const result = await chrome.runtime.sendMessage({op:'refresh',key,section,whole,expand})
      .finally(()=>signal.removeEventListener('abort',halt)) as
      {thread?:Thread;error?:string}|null
    signal.throwIfAborted()
    const t = result?.thread
    if (!t?.publicSource || sectionUrl(t.url,t.section?.number) !== expected ||
        thread.posts[0].anchor !== t.posts[0]?.anchor)
      throw Error(result?.error || '原帖已变化，请回到原页重新打开公论。')
    return {...pageBatch(t,{url:expected}),partial:!!t.partial||!!t.section,afterDisplay:()=>onRead(t)}
  }
  return {name:'原帖',read:refresh,expand:thread.kind==='item'?undefined:signal=>refresh(signal,true)}
}

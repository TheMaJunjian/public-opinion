import type {ExportData} from '../../../frontend/src/api/client'
import {validateExportForViewing} from '../../../frontend/src/utils/exportArchive'
import type {Saved} from './reuse'

// One compressed current reading per page. Workbooks are user edits, never eviction candidates.
export const MAX_CACHE=32*1024*1024
export interface Meta {
  key:string;url:string;kind:'cache'|'work';title:string;count:number
  version:string;bytes:number;used:number;updated:number
}
type Pending=Omit<Meta,'version'|'bytes'|'used'|'updated'>
const keyFor=(url:string)=>'cache:'+url
let db:Promise<IDBDatabase>|undefined
function open(){
  if(!db)db=new Promise<IDBDatabase>((resolve,reject)=>{
    const r=indexedDB.open('gonglun-github-documents-v1',1)
    r.onupgradeneeded=()=>{
      const meta=r.result.createObjectStore('catalog',{keyPath:'key'})
      meta.createIndex('byKindAndUse',['kind','used'])
      meta.createIndex('byPage','url')
      r.result.createObjectStore('bodies')
      r.result.createObjectStore('usage')
    }
    r.onsuccess=()=>resolve(r.result)
    r.onerror=()=>{db=undefined;reject(r.error)}
  })
  return db
}
async function gzip(data:unknown){
  const stream=new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Response(stream).arrayBuffer()
}
async function decode(bytes:ArrayBuffer){
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return JSON.parse(await new Response(stream).text())
}

type Commit<T>=(tx:IDBTransaction,done:(value:T)=>void,cancel:(e:Error)=>void)=>void
async function atomic<T>(write:boolean,run:Commit<T>):Promise<T>{
  const database=await open()
  return new Promise<T>((resolve,reject)=>{
    const tx=database.transaction(['catalog','bodies','usage'],write?'readwrite':'readonly')
    let result:T,failure:Error|undefined
    tx.oncomplete=()=>resolve(result)
    tx.onabort=()=>reject(failure??tx.error??Error('浏览器未完成保存。'))
    try{run(tx,value=>{result=value},e=>{failure=e;tx.abort()})}
    catch(e){failure=e as Error;tx.abort()}
  })
}
async function store(meta:Pending,body:unknown,expected?:string,cap=MAX_CACHE){
  const bytes=await gzip(body)
  const now=Date.now()
  const current:Meta={...meta,version:crypto.randomUUID(),bytes:bytes.byteLength,used:now,updated:now}
  if(meta.kind==='cache'&&current.bytes>cap)throw Error('当前页超出缓存上限。')
  return atomic<Meta>(true,(tx,done,cancel)=>{
    const catalog=tx.objectStore('catalog'),bodies=tx.objectStore('bodies'),usage=tx.objectStore('usage')
    const old=catalog.get(meta.key)
    old.onsuccess=()=>{
      const previous=old.result as Meta|undefined
      if(meta.kind==='work'&&expected!==previous?.version)
        return cancel(Error('另一页面已经改动了工作稿。请先下载当前阅览文件，再重开最新工作稿。'))
      if(meta.kind==='work'){
        bodies.put(bytes,meta.key);catalog.put(current);done(current);return
      }
      const size=usage.get('cache')
      size.onsuccess=()=>{
        let used=Math.max(0,(size.result??0)-(previous?.bytes??0))+current.bytes
        const finish=()=>{
          bodies.put(bytes,meta.key);catalog.put(current);usage.put(used,'cache');done(current)
        }
        if(used<=cap)return finish()
        const rows=catalog.index('byKindAndUse').openCursor(IDBKeyRange.bound(['cache',0],['cache',Number.MAX_SAFE_INTEGER]))
        rows.onsuccess=()=>{
          const cursor=rows.result
          if(!cursor)return cancel(Error('缓存统计异常，请清理缓存后再试。'))
          const candidate=cursor.value as Meta
          if(candidate.key!==meta.key){
            used-=candidate.bytes
            cursor.delete();bodies.delete(candidate.key)
          }
          if(used<=cap)finish()
          else cursor.continue()
        }
      }
    }
  })
}

async function read(key:string){
  const row=await atomic<{meta:Meta;data:ArrayBuffer}|undefined>(true,(tx,done)=>{
    const catalog=tx.objectStore('catalog'),meta=catalog.get(key)
    const bytes=tx.objectStore('bodies').get(key)
    bytes.onsuccess=()=>{
      if(!bytes.result||!meta.result)return done(undefined)
      const record={...meta.result,used:Date.now()}
      catalog.put(record)
      done({meta:record,data:bytes.result})
    }
  })
  if(row)return {meta:row.meta,data:await decode(row.data)}
}
export async function getSaved(url:string):Promise<Saved|undefined>{
  return (await read(keyFor(url)))?.data
}
export function save(record:Saved,cap=MAX_CACHE){
  return store({url:record.url,title:record.title,key:keyFor(record.url),kind:'cache',count:record.items.length},record,undefined,cap)
}
export function getHistory(url?:string){
  return atomic<Meta[]>(false,(tx,done)=>{
    const catalog=tx.objectStore('catalog')
    const q=url?catalog.index('byPage').getAll(url):catalog.getAll()
    q.onsuccess=()=>done(q.result.sort((a,b)=>b.updated-a.updated))
  })
}
export function forget(key:string,version:string){
  return atomic<void>(true,(tx,done,cancel)=>{
    const catalog=tx.objectStore('catalog'),lookup=catalog.get(key)
    lookup.onsuccess=()=>{
      const row=lookup.result as Meta|undefined
      if(!row)return done()
      if(row.version!==version)return cancel(Error('该记录刚被修改，请刷新后重试。'))
      if(row.kind==='cache'){
        const usage=tx.objectStore('usage'),sum=usage.get('cache')
        sum.onsuccess=()=>{usage.put(Math.max(0,(sum.result??0)-row.bytes),'cache')}
      }
      catalog.delete(key);tx.objectStore('bodies').delete(key);done()
    }
  })
}
export async function readWork(meta:Meta):Promise<{meta:Meta;data:ExportData}>{
  const row=await read(meta.key)
  if(!row||row.meta.kind!=='work'||row.meta.url!==meta.url)throw Error('工作稿已删除。')
  return {meta:row.meta,data:validateExportForViewing(row.data).data}
}
export function workWriter(url:string,commit:(meta:Meta)=>void,previous?:Meta){
  const key=previous?.key??'work:'+crypto.randomUUID()
  let version=previous?.version
  return async(next:ExportData)=>{
    const meta=await store({url,key,kind:'work',title:next.scope.title,count:next.messages.length},next,version)
    version=meta.version
    commit(meta)
  }
}

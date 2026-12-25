import {pageKey,validRows,validList,validParts,covers,maxBytes,maxGraphs} from '../helper/graph.mjs'
import {sectionUrl} from './pages.ts'

// Discovery never sends the URL. Large directories optionally split by the
// first byte of the page key. Only confirmed hits request a full-key file.
export async function limitedJSON(response,limit){
  if(!response.ok||!response.body||Number(response.headers.get('Content-Length'))>limit)throw Error('索引不可用')
  const stream=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true})
  let text='',length=0
  try{
    while(true){
      const {value,done}=await stream.read()
      if(done)break
      length+=value.length
      if(length>limit)throw Error('索引过大')
      text+=decoder.decode(value,{stream:true})
    }
    return JSON.parse(text+decoder.decode())
  }finally{await stream.cancel().catch(()=>{})}
}
const pending=new Map()
// Slow first connections are common when the extension worker has just
// started. Bound the whole lookup and retry a transport failure once. The
// request wrapper checks consent again. HTTP failures (including 429), invalid
// data, explicit cancellation and publication requests are never retried here.
async function readIndex(url,limit,request,deadline){
  for(let attempt=0;attempt<2;attempt++){
    const remaining=deadline-Date.now()
    if(remaining<=0)throw Error('目录查询超时')
    const signal=AbortSignal.timeout(Math.min(8000,remaining))
    let response
    try{
      response=await request(url,{method:'GET',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',
        cache:'no-cache',signal})
      return await limitedJSON(response,limit)
    }catch(error){
      const transient=signal.aborted||(!response&&(error instanceof TypeError||error?.name==='TimeoutError'))
      if(attempt||!transient||error?.name==='AbortError'&&!signal.aborted||Date.now()+300>=deadline)throw error
      await new Promise(resolve=>setTimeout(resolve,250))
    }
  }
}
function getJSON(url,limit,request,fresh,deadline){
  const id=(fresh?'refresh ':'')+url
  if(pending.has(id))return pending.get(id)
  const task=readIndex(url,limit,request,deadline).finally(()=>pending.delete(id))
  pending.set(id,task)
  return task
}

export async function discover(page,part,samples,config,request=fetch,fresh=false,readBundled){
  const key=await pageKey(sectionUrl(page.url,part))
  // A packaged set has no directory permissions. The resource name comes
  // from the local page hash, never from page data or an operator URL.
  if(config?.bundled&&validList(config.bundled)&&config.bundled.includes(key)&&readBundled){
    try{
      const rows=await limitedJSON(await readBundled('v1/'+key+'.json'),maxBytes)
      if(validRows(rows))return {rows,source:'sample'}
    }catch{/* New or missing file. Fall back to a built-in example if present. */}
  }
  // Single-community installations are authoritative. The public reader
  // keeps its reviewed offline examples separate, without a network lookup.
  if(!covers(config,page.scope)||(config.scope==='public'&&validRows(samples[key]))){
    const rows=samples[key]
    return validRows(rows)?{rows,source:'sample'}:{}
  }
  const channel=config
  try{
    const base=channel.origin+'/v1/',deadline=Date.now()+19000
    let list=await getJSON(base+'list.json',maxGraphs*70,request,fresh,deadline)
    if(validParts(list)){
      const prefix=key.slice(0,2)
      if(list.parts[parseInt(prefix,16)]!=='1')return {channel}
      list=await getJSON(base+'b'+prefix+'.json',maxGraphs*70,request,fresh,deadline)
      if(!validList(list)||!list.every(id=>id.startsWith(prefix)))throw Error()
    }else if(!validList(list))throw Error()
    if(!list.includes(key))return {channel}
    const rows=await getJSON(base+key+'.json',maxBytes,request,fresh,deadline)
    if(!validRows(rows))throw Error()
    return {rows,source:'channel',channel}
  }catch{return {channel,failed:true}}
}

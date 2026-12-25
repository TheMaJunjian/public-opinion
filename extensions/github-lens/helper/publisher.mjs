import {validChannel,sameChannel,isKey,validRows,hash} from './graph.mjs'

export const validToken=token=>typeof token==='string'&&/^[a-zA-Z0-9_-]{32,128}$/.test(token)
export function writerOptions(env=process.env){
  const channel={scope:env.GONGLUN_INDEX_SCOPE,origin:env.GONGLUN_INDEX_ORIGIN}
  const token=env.GONGLUN_INDEX_TOKEN
  return validChannel(channel)&&validToken(token)?{channel,token}:undefined
}

// Only these local, fixed messages may be shown to the browser. In
// particular, never return upstream response bodies or authorization errors.
export class PublicationError extends Error {}
const errors={
  400:'目录拒绝了关系格式，请重新读取原帖。',
  403:'目录没有授予写入权限，请核对本机的整理者配置。',
  412:'该页已有更新，请先重新读取。',
  413:'该帖的共享索引超过目录上限。',
  429:'目录当前请求较多，请稍后用本机记录重试。',
  507:'共享目录已满，请联系维护者。'
}

// Only the local helper holds the operator credential. All fields except the
// numeric recipe are consumed here. A fixed origin, no redirects or retries.
export async function publishGraph(options,input,request=fetch){
  if(!options||!validToken(options.token)||!sameChannel(options.channel,input?.channel)||!isKey(input?.key)||
    !validRows(input?.rows)||(input?.previous!==null&&!isKey(input?.previous))||Object.keys(input).length!==4)
    throw Error('未授权的社区或无效索引。')
  const headers={'Content-Type':'application/json',Authorization:'Bearer '+options.token}
  if(input.previous===null)headers['If-None-Match']='*'
  else headers['If-Match']='"'+input.previous+'"'
  const url=options.channel.origin+'/v1/'+input.key+'.json'
  const body=JSON.stringify(input.rows)
  const common={redirect:'error',referrerPolicy:'no-referrer',credentials:'omit'}
  let status
  try{
    const response=await request(url,{...common,method:'PUT',body,headers,signal:AbortSignal.timeout(9500)})
    status=response.status
    await response.body?.cancel().catch(()=>{})
  }catch{/* An interrupted response may still have committed the write. */}
  if(status===201||status===204)return {ok:true}
  if(errors[status])throw new PublicationError(errors[status])
  if(status===undefined||status>=500){
    // Never repeat the write. A read-only check can recover a lost acknowledgement.
    // An edge may have weakened an ETag when applying transfer compression.
    try{
      const checked=await request(url,{...common,method:'HEAD',cache:'no-store',signal:AbortSignal.timeout(4000)})
      const etag=checked.headers.get('etag')?.replace(/^W\//,'')
      await checked.body?.cancel().catch(()=>{})
      if(checked.ok&&etag==='"'+await hash(body)+'"')return {ok:true}
    }catch{/* Offline or revoked. Keep the local result available for an explicit retry. */}
  }
  throw new PublicationError(status?'目录暂时无法确认共享（HTTP '+status+'）。':'未收到目录确认，请检查网络后重试。')
}

import {communityEnabled,contributionHeaders,publicDirectory} from '../helper/contributions.mjs'
import {hash,isKey,validRows} from '../helper/graph.mjs'

const messages={
  400:'目录无法核对这些关系，请重新读取原帖。',
  403:'目录暂未开放投稿。可保留本机结果，稍后重试。',
  409:'已有关系受到保护，只能补充新发言。',
  410:'此页的共享索引已被撤下。',
  412:'该页刚刚有新的整理结果，重新打开即可核对。',
  413:'索引超过目录上限。',
  429:'目录暂时限流，请稍后从本机记录重试。',
  507:'共享目录已满。'
}

// No model service, account or operator key is involved in contribution.
// Check an ambiguous acknowledgement with one read, never a second write.
export async function contribute(channel,key,rows,previous,signal,request=fetch){
  if(!communityEnabled(channel)||!isKey(key)||!validRows(rows))throw Error('来源或关系无效。')
  const url=publicDirectory.origin+'/v1/'
  const headers=contributionHeaders(previous)
  const body=JSON.stringify(rows)
  const options={credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store'}
  let code
  signal.throwIfAborted()
  try{
    const res=await request(url+'contribute/'+key+'.json',{...options,method:'POST',headers,body,
      signal:AbortSignal.any([signal,AbortSignal.timeout(11000)])})
    code=res.status
    await res.body?.cancel().catch(()=>{})
  }catch{signal.throwIfAborted()}
  if(code===201||code===204)return
  if(code===undefined||code===412||code>=500){
    signal.throwIfAborted()
    try{
      const res=await request(url+key+'.json',{...options,method:'HEAD',
        signal:AbortSignal.any([signal,AbortSignal.timeout(4500)])})
      if(res.ok&&res.headers.get('ETag')?.replace(/^W\//,'')==='"'+await hash(body)+'"')return
    }catch{signal.throwIfAborted()}
  }
  throw Error(messages[code]||'暂时无法确认目录状态，请在网络恢复后重试。')
}

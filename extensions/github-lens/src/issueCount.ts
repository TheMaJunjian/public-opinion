import type {Thread,ExtraPost} from './capture'

// Optional, explicit comparison on a public Issue only. Review timelines and
// Discussions are different datasets. No body, token or rel=last navigation.
export function issueEndpoint(t:Thread){
  if(t.kind!=='issues'||!t.publicSource||!/^[a-zA-Z0-9-]{1,39}\/[\w.-]{1,100}$/.test(t.repository)||
     !/^[1-9]\d{0,12}$/.test(t.number)||/\/\.{1,2}$/.test(t.repository)||
     t.url!=='https://github.com/'+t.repository+'/issues/'+t.number)return
  return 'https://api.github.com/repos/'+t.repository+'/issues/'+t.number+'/comments?per_page=1'
}

export function publicTotal(link:string|null,t:Thread){
  const endpoint=issueEndpoint(t)
  if(!endpoint||!link||link.length>5000)return
  const evidence=Array.from(link.matchAll(/<([^<>]+)>\s*;\s*rel="last"/gi))
  if(evidence.length!==1)return
  try{
    const url=new URL(evidence[0][1])
    if(url.origin!=='https://api.github.com'||url.username||url.password||url.hash||
       url.pathname!==new URL(endpoint).pathname&&
        !new RegExp('^/repositories/[1-9][0-9]*/issues/'+t.number+'/comments$').test(url.pathname))return
    const last=url.searchParams.get('page')||''
    if(Array.from(url.searchParams).length!==2||url.searchParams.get('per_page')!=='1'||
       !/^[1-9]\d{0,7}$/.test(last)||Number(last)<2)return
    return 1+Number(last) // The opening post is not a comment.
  }catch{return}
}
export async function compareIssue(t:Thread,signal:AbortSignal,request=fetch){
  const url=issueEndpoint(t)
  if(!url)throw Error('只支持已确认公开的 GitHub Issue。')
  let result:Response
  try{
    result=await request(url,{method:'HEAD',credentials:'omit',referrerPolicy:'no-referrer',
      cache:'no-store',redirect:'error',signal})
  }catch{throw Error('无法连接 GitHub 公开评论列表。没有重试。')}
  if(!result.ok)throw Error('GitHub 未提供可用的分页信息（HTTP '+result.status+'）。没有重试。')
  const total=publicTotal(result.headers.get('link'),t)
  if(!total)throw Error('GitHub 未返回可核实的末页，无法推算总数。')
  return {total,at:new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})}
}
// Fill ordinary gaps from the public GitHub text representation only. A
// moderated row, blank body, or oversized record must not be worked around.
export async function missingPublicPosts(t:Thread,total:number,signal:AbortSignal,request=fetch){
  const url=issueEndpoint(t),x=t.audit
  const extra:ExtraPost[]=[]
  if(!url||!x?.issueIds||x.hidden||x.skipped||x.conflicts||t.oversized||x.recovered||
    !Number.isSafeInteger(total)||total<=x.loaded||x.loaded!==x.issueIds.length+1)return extra
  const seen=new Set(x.issueIds)
  const count=Math.min(8,Math.ceil((total-1)/100))
  const budget=Math.min(total-x.loaded,500)
  let bytes=0
  for(let page=1;page<=count;page++){
    signal.throwIfAborted()
    try{
      const response=await request(url.replace('?per_page=1','?per_page=100&page='+page),{
        method:'GET',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error',
        headers:{Accept:'application/vnd.github.text+json'},signal
      })
      if(!response.ok||Number(response.headers.get('content-length'))>12_000_000)break
      const items=await response.json()
      if(!Array.isArray(items)||items.length>100)break
      for(const item of items){
        if(!Number.isSafeInteger(item?.id)||item.id<1)continue
        const anchor='issuecomment-'+item.id
        if(seen.has(anchor)||typeof item.html_url!=='string'||
          item.html_url.toLowerCase()!==t.url.toLowerCase()+'#'+anchor||
          item.minimized||item.isMinimized||item.is_minimized||item.minimized_reason)continue
        const text=typeof item.body_text==='string'?item.body_text.trim():''
        if(!text||text.length>60000||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(item.created_at)||
          !Number.isFinite(Date.parse(item.created_at)))continue
        if(bytes+text.length>600000)return extra
        const login=item.user?.login
        const author=typeof login==='string'&&/^[-\w]{1,55}(?:\[bot\])?$/.test(login)?login:'GitHub'
        seen.add(anchor);bytes+=text.length
        extra.push({anchor,time:item.created_at,author,text})
        if(extra.length>=budget)return extra
      }
      if(items.length<100)break
    }catch{
      signal.throwIfAborted()
      break
    }
  }
  return extra
}

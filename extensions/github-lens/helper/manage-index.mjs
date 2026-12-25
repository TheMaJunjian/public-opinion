// Operator-only CLI. The browser and the model service do not expose deletion.
// A revision is pinned before asking, so a newly published revision is safe.
import {pathToFileURL} from 'node:url'
import {createInterface} from 'node:readline/promises'
import {stdin,stdout} from 'node:process'
import {covers,pageKey} from './graph.mjs'
import {validToken} from './publisher.mjs'
import {privateWriter} from './writer-key.mjs'

export function originalPage(input){
  const s=String(input).trim().split('#')[0]
  const gh=s.match(/^https:\/\/github\.com\/([a-zA-Z0-9-]+\/[\w.-]+)\/(issues|discussions|pull)\/([1-9]\d{0,15})\/?(?:\?[^#\s]*)?$/)
  if(gh&&!gh[1].match(/\/\.{1,2}$/)){
    return {url:'https://github.com/'+gh[1]+'/'+gh[2]+'/'+gh[3],scope:'github.com/'+gh[1].toLowerCase()}
  }
  if(/^https:\/\/news\.ycombinator\.com\/item\?id=[1-9]\d{0,13}$/.test(s))return {url:s,scope:'news.ycombinator.com'}
  throw Error('仅接受公开 GitHub 讨论、议题、拉取请求对话或 Hacker News 主题的网址。')
}
export async function manageIndex(writer,input,ask,request=fetch){
  const origin=writer?.channel?.origin
  const page=originalPage(input)
  if(!origin?.startsWith('https://')||!covers(writer.channel,page.scope)||!validToken(writer.token))
    throw Error('此账户没有相应目录的维护权限。')
  const address=origin+'/v1/'+await pageKey(page.url)+'.json'
  const send=(method,headers)=>request(address,{method,headers,credentials:'omit',redirect:'error',cache:'no-store',
    referrerPolicy:'no-referrer',signal:AbortSignal.timeout(9000)})
  const head=await send('HEAD')
  if(head.status===404)return '该讨论在此公共目录没有共享索引。'
  const etag=head.headers.get('etag')?.replace(/^W\//,'')
  if(head.status!==200||!/^"[0-9a-f]{64}"$/.test(etag))throw Error('暂时无法核对当前版本，未更改目录。')
  const decision=await ask('已找到 '+page.url+'\n所在目录 '+origin+'\n按 Enter 保留。输入 DELETE 将撤下这个版本，并阻止其他人再次发布此页。\n> ')
  if(decision!=='DELETE')return '已保留共享索引。'
  const reply=await send('DELETE',{Authorization:'Bearer '+writer.token,'If-Match':etag,'X-Gonglun-Hold':'1'})
  if(reply.status===412)throw Error('版本已变化，未撤下新版本。')
  if(reply.status!==204)throw Error('未能确认撤下，请重新查询。')
  if((await send('HEAD')).status!==404)throw Error('撤下后无法确认目录状态，请重新查询。')
  return '当前目录已确认撤下。原帖、内置示例、已下载的副本和本地工作稿保持原样。'
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const ui=createInterface({input:stdin,output:stdout})
  try{
    const writer=await privateWriter()
    if(!writer)throw Error('此账户未配置目录管理凭据。')
    const page=await ui.question('请粘贴需要查询的公开原帖网址，回车确认。\n> ')
    console.log(await manageIndex(writer,page,prompt=>ui.question(prompt)))
  }catch(err){console.error(err?.name==='Error'?err.message:'无法完成查询，请检查网络和凭据。');process.exitCode=1}
  finally{ui.close()}
}

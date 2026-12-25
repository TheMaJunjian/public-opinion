import http from 'node:http'
import {maxBytes} from './graph.mjs'
import {pathToFileURL} from 'node:url'
import {analyze,status,audit} from './providers.mjs'
import {writerOptions,publishGraph,PublicationError} from './publisher.mjs'

export const origin='chrome-extension://nkfihmkldbneheikmobgleihefdaclpo'
export const port=18947
export function buildServer(run=analyze,check=status,writer=writerOptions(),review=audit){
  let busy=false
  return http.createServer({maxHeaderSize:8192,requestTimeout:12000,headersTimeout:10000},async(req,res)=>{
    function send(code,body){
      if(res.destroyed)return
      if(!req.readableEnded)req.resume()
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
      res.end(JSON.stringify(body))
    }
    if(req.headers.host!=='127.0.0.1:'+port||req.headers.origin!==origin)return send(403,{error:'仅允许公论插件连接。'})
    if(req.url!=='/audit'&&req.url!=='/analyze'&&req.url!=='/status'&&req.url!=='/publish')return send(404,{error:'路径不可用。'})
    res.setHeader('Access-Control-Allow-Origin',origin)
    res.setHeader('Vary','Origin')
    res.setHeader('Access-Control-Allow-Methods','POST')
    res.setHeader('Access-Control-Allow-Headers','Content-Type')
    if(req.method==='OPTIONS')return send(204,{})
    if(req.method!=='POST'||req.headers['content-type']?.split(';')[0]!=='application/json')return send(405,{error:'仅接受 JSON POST。'})
    const limit=req.url==='/publish'?maxBytes+1024:64000
    const chunks=[]
    let size=0,input
    try {
      if(Number(req.headers['content-length'])>limit)return send(413,{error:'请求过大。'})
      for await(const chunk of req.iterator({destroyOnReturn:false})){
        size+=chunk.length
        if(size>limit)return send(413,{error:'请求过大。'})
        chunks.push(chunk)
      }
      input=JSON.parse(Buffer.concat(chunks).toString())
    }catch{return send(400,{error:'无效 JSON。'})}
    if(req.url==='/status')return send(200,{...await check(),busy,writer:writer?.channel})
    if(req.url==='/publish'){
      if(!writer)return send(403,{error:'本机没有配置社区发布权限。'})
      try{return send(200,await publishGraph(writer,input))}
      catch(e){return send(400,{error:e instanceof PublicationError?e.message:'无法发布，请核对社区配置与权限。'})}
    }
    if(busy)return send(409,{error:'另一个页面正在整理。请等本批完成。'})
    if(!input||typeof input!=='object')return send(400,{error:'缺少发言。'})
    busy=true
    const ac=new AbortController()
    const timer=setTimeout(()=>ac.abort(),150000)
    res.once('close',()=>ac.abort())
    try {send(200,await (req.url==='/audit'?review:run)(input,ac.signal))}
    catch(e){
      // Never serialize exception objects, response bodies, keys, source content or stack traces.
      const msg=ac.signal.aborted?'整理超时，未自动重试。':
        e?.constructor===Error&&/^[\u4e00-\u9fff]|^(?:OpenAI |Ollama )/.test(e.message)?e.message:
        '模型服务无法连接或未返回有效数据，请检查服务与网络。'
      send(400,{error:msg})
    }finally{clearTimeout(timer);busy=false}
  })
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  let writer=writerOptions()
  if(process.argv.includes('--shared')){
    try{writer=await (await import('./writer-key.mjs')).privateWriter()}
    catch{console.warn('未读取到私有目录凭据，公共目录的投稿由插件独立完成。')}
  }
  const service=buildServer(undefined,undefined,writer)
  if(writer)console.log('可以向 '+writer.channel.origin+' 共享关系索引。只有确认共享的整理任务才会上传。')
  service.on('error',e=>{
    console.error(e.code==='EADDRINUSE'?'端口 18947 已在使用。若已启动服务，无需重复运行。':'本机服务启动失败。')
    process.exitCode=1
  })
  service.listen(port,'127.0.0.1',()=>{
    console.log('公论 · 讨论消息图  |  127.0.0.1:'+port+'\n已启动。请保持此窗口打开，返回原讨论页。\n按 Ctrl+C 或关闭窗口退出。公开关系由插件根据共享设置提交，本机服务不需要公共目录密钥。')
  })
}

// Two independent test profiles. The second opens only after a successful
// local publication. The random credential and selected site stay in this process.
import {mkdirSync,readFileSync,existsSync} from 'node:fs'
import {createHash,randomBytes} from 'node:crypto'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawn} from 'node:child_process'
import {findTestChrome,flags,addon} from './preview.mjs'
const here=fileURLToPath(new URL('.',import.meta.url))
const helper=join(here,existsSync(join(here,'插件'))?'本机服务':'helper')
const load=file=>import(pathToFileURL(join(helper,file+'.mjs')).href)
const sample='https://github.com/curl/curl/discussions/22452'
const listen=(server,port)=>new Promise((ok,no)=>server.once('error',no).listen(port,'127.0.0.1',ok))
function stop(s){if(s.listening){s.closeAllConnections();s.close()}}

export async function sharePreview(root,open,collect=false){
  const {buildServer,port}=await load('server')
  const {analyze,status}=await load('providers')
  const {buildChannel}=await load('channel-server')
  const {linkChannel}=await load('link-channel')
  const {pageKey}=await load('graph')
  const key=await pageKey(sample)
  const token=randomBytes(32).toString('hex')
  const channel={origin:'http://127.0.0.1:18948',scope:collect?'public':'github.com/curl/curl'}
  const hasher=createHash('sha256')
  for(const f of ['entry.js','background.js','manifest.json','index.html'])hasher.update(readFileSync(join(addon,f)))
  mkdirSync(root,{recursive:true})
  const dir=join(root,(collect?'editor-':'lens-')+hasher.digest('hex').slice(0,16))
  if(!existsSync(dir))linkChannel(addon,dir,channel)
  const data=join(root,'static')
  const server=buildChannel({root:data,token,ttl:0})
  const helper=buildServer((input,signal)=>{
    if(input.provider!=='local')throw Error('本演示只使用本地模型。')
    return analyze(input,signal)
  },async()=>({...await status(),configured:false}),{channel,token})
  let reader
  function next(){
    if(collect||reader)return
    console.log('正在打开另一个独立的读者窗口。它只需读取刚刚生成的静态索引。')
    reader=Promise.resolve().then(()=>open(dir,join(root,'Reader'),sample))
    reader.catch(()=>{process.exitCode=1})
  }
  server.on('request',(req,res)=>{
    if(req.method==='PUT'&&req.url==='/v1/'+key+'.json')res.once('finish',()=>{
      if([201,204].includes(res.statusCode))next()
    })
  })
  try{
    await listen(server,18948)
    await listen(helper,port)
    console.log('首次使用请在各个独立浏览器中分别打开「公论」，核对本机地址后选「同意并开启查询」。')
    if(collect){
      console.log('本机整理模式。可在独立窗口打开其他 GitHub 或 Hacker News 公开讨论。')
      console.log('勾选共享并完成本地整理后，索引仅存于 '+data+'，不会上传。关闭试用浏览器后退出。')
      await open(dir,join(root,'Editor'),sample)
      return
    }
    const exists=existsSync(join(data,'v1',key+'.json'))
    console.log('两个服务仅在本机运行。试用结束时请关闭两个浏览器窗口。')
    if(!exists)console.log('请点右下角「公论」→「用模型整理」，勾选共享本次关系，再点「本地整理」。\n当前只在此电脑演示，不发布到外网。')
    else console.log('已有本机静态索引，两个窗口都能直接查看。')
    const first=open(dir,join(root,'Writer'),sample)
    if(exists)next()
    await first
    if(reader)await reader
  }finally{stop(helper);stop(server)}
}

if(process.argv[1]&&resolve(process.argv[1])===resolve(fileURLToPath(import.meta.url))){
  const chrome=findTestChrome()
  if(chrome&&process.env.LOCALAPPDATA){
    const env={...process.env}
    delete env.OPENAI_API_KEY
    delete env.GONGLUN_INDEX_TOKEN
    const launch=(dir,profile,url)=>new Promise((ok,no)=>{
      const child=spawn(chrome,[...flags(dir),'--user-data-dir='+profile,url],{env,stdio:'ignore'})
      child.once('error',no)
      child.once('exit',code=>code?no(Error()):ok())
    })
    const collect=process.argv[2]==='collect'
    try{await sharePreview(join(process.env.LOCALAPPDATA,'GonglunLens',collect?'Collection':'Relay'),launch,collect)}
    catch(e){
      console.error(e.code==='EADDRINUSE'?'请先关闭此前的试用窗口或本机服务，端口 18947 或 18948 已被使用。':'试用未能启动，请检查插件、Chrome for Testing 和数据目录。')
      process.exitCode=1
    }
  }else{console.error('双窗口试用需要 Windows 和 Chrome for Testing。');process.exitCode=1}
}

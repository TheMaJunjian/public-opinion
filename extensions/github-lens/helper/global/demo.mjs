// Run the reader using one read-only loopback origin and the regular discovery
// code. The three extracts are absent from the extension's built-in catalog.
import {createServer} from 'node:http'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {spawn} from 'node:child_process'
import {findTestChrome,flags,addon} from '../../preview.mjs'
import {linkChannel} from '../link-channel.mjs'
import {pageKey,validRows} from '../graph.mjs'

const urls=['https://news.ycombinator.com/item?id=27897211',
  'https://github.com/reactwg/react-18/discussions/128',
  'https://github.com/curl/curl/discussions/22452']
const origin='http://127.0.0.1:18948'
export async function demo(root,open){
  root=resolve(root)
  const records=JSON.parse(readFileSync(new URL('demo-data.json',import.meta.url),'utf8'))
  const keys=await Promise.all(urls.map(pageKey))
  if(!keys.every(key=>validRows(records[key]))||Object.keys(records).length!==keys.length)
    throw Error('试用索引无效。')
  const files=new Map([['/v1/list.json',JSON.stringify(keys)]])
  for(const key of keys)files.set('/v1/'+key+'.json',JSON.stringify(records[key]))
  const server=createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    if(req.headers.host!=='127.0.0.1:18948'){res.writeHead(403);res.end();return}
    if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);res.end();return}
    const data=files.get(req.url)
    if(!data){res.writeHead(404);res.end();return}
    res.setHeader('Content-Type','application/json')
    res.end(req.method==='GET'?data:undefined)
  })
  const version=createHash('sha256')
  for(const name of ['manifest.json','background.js','index.html','entry.js'])
    version.update(readFileSync(join(addon,name)))
  mkdirSync(root,{recursive:true})
  const dir=join(root,'cross-'+version.digest('hex').slice(0,16))
  if(!existsSync(dir))linkChannel(addon,dir,{origin,scope:'public'})
  try{
    await new Promise((ok,no)=>server.once('error',no).listen(18948,'127.0.0.1',ok))
    console.log('三个原站标签页共用一个本机只读目录，无需启动模型或公论服务器。')
    console.log('首次进入，点页面上的「公论」，核对本机地址后选「同意并开启查询」。其他标签页刷新后再看。')
    console.log('Hacker News 可点「讨论串」查看分支。React 可点「展开早期回复」。关闭试用窗口后自动结束。')
    await open(dir,join(root,'Reader'),urls)
  }finally{
    if(server.listening){server.closeAllConnections();server.close()}
  }
}
export async function launch(){
  const chrome=findTestChrome()
  if(!chrome||!process.env.LOCALAPPDATA){
    console.error('试用需要 Windows 和 Chrome for Testing。')
    process.exitCode=1
    return
  }
  const env={...process.env}
  for(const name of Object.keys(env))if(/TOKEN|API_KEY/i.test(name))delete env[name]
  try{
    await demo(join(process.env.LOCALAPPDATA,'GonglunLens','Network'),(dir,profile,urls)=>new Promise((ok,no)=>{
      const child=spawn(chrome,[...flags(dir),'--user-data-dir='+profile,...urls],{env,stdio:'ignore'})
      child.once('error',no)
      child.once('exit',code=>code?no(Error()):ok())
    }))
  }catch(e){
    console.error(e.code==='EADDRINUSE'?'18948 已占用。请先关闭其他接力或跨站试用窗口。':'无法启动跨站试用，请检查完整解压目录和测试浏览器。')
    process.exitCode=1
  }
}

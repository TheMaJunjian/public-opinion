// A separate optional origin for a community's static files. Neither Gonglun,
// GitHub, Ollama nor any database is contacted here. One directory per channel.
import {createServer} from 'node:http'
import {mkdirSync,readdirSync,readFileSync,writeFileSync,renameSync,unlinkSync,statSync} from 'node:fs'
import {createHash,randomUUID,timingSafeEqual} from 'node:crypto'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {catalogFor,validRows,maxGraphs,maxBytes} from './graph.mjs'
import {validToken} from './publisher.mjs'

const filename=/^([a-f0-9]{64})\.json$/
const etag=bytes=>'"'+createHash('sha256').update(bytes).digest('hex')+'"'
function authorized(req,token){
  if(!validToken(token))return false
  const input=Buffer.from(req.headers.authorization??''),expected=Buffer.from('Bearer '+token)
  return expected.length===input.length&&timingSafeEqual(input,expected)
}
function atomicFile(folder,file,bytes){
  const tmp=join(folder,'.'+randomUUID()+'.part')
  writeFileSync(tmp,bytes,{flag:'wx',mode:0o600})
  try{renameSync(tmp,join(folder,file))}
  catch(e){try{unlinkSync(tmp)}catch{}throw e}
}
function paths(folder){
  return readdirSync(folder,{withFileTypes:true})
    .filter(e=>e.isFile()&&filename.test(e.name)).map(e=>e.name.slice(0,-5)).sort()
}
function canonical(folder,file){
  const path=join(folder,file)
  if(statSync(path).size>maxBytes)throw Error('索引文件过大。')
  const bytes=readFileSync(path,'utf8')
  const rows=JSON.parse(bytes)
  if(!validRows(rows)||bytes!==JSON.stringify(rows))throw Error('索引内容无效。')
  return Buffer.from(bytes)
}
export function buildChannel({root,token,ttl=90,partition=true}){
  if(!root||!Number.isSafeInteger(ttl)||ttl<0||ttl>3600)throw Error('请指定独立的索引目录与有效缓存时间。')
  if(token!==undefined&&!validToken(token))throw Error('请使用至少 32 位的随机发布凭据。')
  const folder=join(resolve(root),'v1')
  mkdirSync(folder,{recursive:true})
  const files=new Map()
  let graphCount=0
  const bucketNames=new Set(readdirSync(folder).filter(f=>/^b[0-9a-f]{2}\.json$/.test(f)))
  function remember(file,bytes){files.set(file,{bytes,tag:etag(bytes)})}
  function updateList(file,items){
    const data=Buffer.from(JSON.stringify(items))
    if(files.get(file)?.bytes.equals(data))return
    atomicFile(folder,file,data)
    remember(file,data)
  }
  function catalog(){
    const keys=paths(folder)
    if(keys.length>maxGraphs)throw Error('单个社区目录已满。')
    graphCount=keys.length
    const {directory,buckets}=catalogFor(keys,partition)
    const retired=new Set(bucketNames)
    for(const [prefix,ids] of buckets){
      const name='b'+prefix+'.json'
      updateList(name,ids)
      bucketNames.add(name)
      retired.delete(name)
    }
    updateList('list.json',directory)
    for(const name of retired){
      unlinkSync(join(folder,name))
      files.delete(name)
      bucketNames.delete(name)
    }
  }
  for(const key of paths(folder))remember(key+'.json',canonical(folder,key+'.json'))
  catalog()
  return createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:8000},async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    const finish=(code,data)=>{
      if(!req.readableEnded)req.resume()
      res.writeHead(code)
      res.end(data)
    }
    const match=req.url?.match(/^\/v1\/(list\.json|b[a-f0-9]{2}\.json|[a-f0-9]{64}\.json)$/)
    if(!match)return finish(404)
    const file=match[1]
    if(req.method==='GET'||req.method==='HEAD'){
      const value=files.get(file)
      if(!value)return finish(404)
      res.setHeader('Content-Type','application/json')
      res.setHeader('ETag',value.tag)
      res.setHeader('Cache-Control','public, max-age='+ttl+', s-maxage='+ttl+', must-revalidate')
      if(req.headers['if-none-match']===value.tag)return finish(304)
      return finish(200,req.method==='HEAD'?undefined:value.bytes)
    }
    if(!['PUT','DELETE'].includes(req.method)||!filename.test(file))return finish(405)
    if(!authorized(req,token)||req.headers.origin)return finish(403)
    let data
    if(req.method==='PUT'){
      if(req.headers['content-type']!=='application/json'||req.headers['content-encoding'])return finish(415)
      if(Number(req.headers['content-length'])>maxBytes)return finish(413)
      let length=0
      const chunks=[]
      try{
        for await(const part of req.iterator({destroyOnReturn:false})){
          length+=part.length
          if(length>maxBytes)return finish(413)
          chunks.push(part)
        }
        const rows=JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if(!validRows(rows))return finish(400)
        data=Buffer.from(JSON.stringify(rows))
      }catch{return finish(400)}
    }
    // No await from the precondition to the commit. Two publishers creating
    // the same entry cannot overwrite one another in this single writer.
    const old=files.get(file)
    if(old?req.headers['if-match']!==old.tag:!data||req.headers['if-none-match']!=='*')return finish(412)
    if(!old&&graphCount>=maxGraphs)return finish(507)
    try{
      if(data){
        atomicFile(folder,file,data)
        remember(file,data)
      }else{
        unlinkSync(join(folder,file))
        files.delete(file)
      }
      if(!old||!data)catalog()
      return finish(old?204:201)
    }catch{return finish(500)}
  })
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const root=process.argv[2]
  if(!root)throw Error('用法：node channel-server.mjs <独立数据目录>')
  const token=process.env.GONGLUN_INDEX_TOKEN
  const server=buildChannel({root,token,partition:process.env.GONGLUN_INDEX_FLAT!=='1'})
  server.listen(18948,'127.0.0.1',()=>console.log('社区静态目录已启动，127.0.0.1:18948。'+
    (token?'仅接受带管理凭据的写入。':'当前只读。')+' 按 Ctrl+C 退出。'))
}

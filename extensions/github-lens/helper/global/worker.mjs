import {contributorOrigin,extendsIndex} from '../contributions.mjs'
import {hash,isKey,maxBytes,maxGraphs,validRows} from '../graph.mjs'

const jsonHeaders={'Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'}
const slowDown=()=>new Response(null,{status:429,headers:{'Cache-Control':'no-store','Retry-After':'60'}})
const tooLarge=Symbol('body limit')
const finish=status=>new Response(null,{status,headers:{'Cache-Control':'no-store'}})

function authorized(req,env){
  const secret=env.GONGLUN_INDEX_TOKEN
  if(typeof secret!=='string'||!/^[a-zA-Z0-9_-]{32,128}$/.test(secret)||req.headers.has('Origin'))return false
  const encoder=new TextEncoder()
  const a=encoder.encode(req.headers.get('Authorization')??'')
  const b=encoder.encode('Bearer '+secret)
  return a.length===b.length&&crypto.subtle.timingSafeEqual(a,b)
}
async function takeRows(req,strict=false){
  if(!req.body||Number(req.headers.get('Content-Length'))>maxBytes)return
  const stream=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true})
  let size=0,text=''
  try{
    while(true){
      const {done,value}=await stream.read()
      if(done)break
      size+=value.length
      if(size>maxBytes){await stream.cancel();return tooLarge}
      text+=decoder.decode(value,{stream:true})
    }
    text+=decoder.decode()
    const rows=JSON.parse(text)
    if(!validRows(rows))return
    const canonical=JSON.stringify(rows)
    if(!strict||text===canonical)return canonical
  }catch{return}
}

function serve(req,json,revision){
  const tag='"'+revision+'"'
  const headers={...jsonHeaders,'Cache-Control':'public, no-cache, must-revalidate','ETag':tag}
  if(req.headers.get('If-None-Match')===tag)return new Response(null,{status:304,headers})
  return new Response(req.method==='HEAD'?null:json,{status:200,headers})
}

// Each prefix lookup is a bounded primary-key range scan. The directory root
// is a static asset. A bucket miss never sends the full page key.
async function read(req,db,group,key){
  if(group){
    const prefix=group.slice(1)
    const {results}=await db.prepare('SELECT key FROM graphs WHERE key>=?1 AND key<?2 ORDER BY key LIMIT ?3')
      .bind(prefix,prefix+'g',maxGraphs+1).all()
    if(results.length>maxGraphs||!results.every(row=>isKey(row.key)&&row.key.startsWith(prefix)))return finish(503)
    const body=JSON.stringify(results.map(row=>row.key))
    return serve(req,body,await hash(body))
  }
  const found=await db.prepare('SELECT rows_json,revision FROM graphs WHERE key=?1').bind(key).first()
  if(!found)return finish(404)
  if(!validRows(JSON.parse(found.rows_json))||await hash(found.rows_json)!==found.revision)return finish(503)
  return serve(req,found.rows_json,found.revision)
}

async function write(req,db,key,community=false){
  const supplied=req.headers.get('If-Match')?.match(/^"([a-f0-9]{64})"$/)?.[1]
  const creating=req.headers.get('If-None-Match')==='*'
  if(creating===!!supplied||creating&&req.headers.has('If-Match')||supplied&&req.headers.has('If-None-Match'))return finish(412)
  if(req.method==='DELETE'){
    if(!supplied)return finish(412)
    const deletion=db.prepare('DELETE FROM graphs WHERE key=?1 AND revision=?2').bind(key,supplied)
    // Only the maintenance CLI may withdraw and hold a key. Anonymous
    // contributions cannot restore a withdrawn article or set a hold.
    if(req.headers.get('X-Gonglun-Hold')==='1'){
      const block=db.prepare('INSERT OR IGNORE INTO withdrawn(key) SELECT key FROM graphs WHERE key=?1 AND revision=?2').bind(key,supplied)
      const [,removed]=await db.batch([block,deletion])
      return finish(removed.meta.changes?204:412)
    }
    const removed=await deletion.run()
    return finish(removed.meta.changes?204:412)
  }
  if(req.headers.get('Content-Type')?.split(';')[0]!=='application/json'||req.headers.has('Content-Encoding'))return finish(415)
  if(Number(req.headers.get('Content-Length'))>maxBytes)return finish(413)
  const payload=await takeRows(req,community)
  if(payload===tooLarge)return finish(413)
  if(!payload)return finish(400)
  const version=await hash(payload)
  if(creating){
    const gate=community?' AND NOT EXISTS (SELECT 1 FROM withdrawn WHERE key=?1)':''
    const inserted=await db.prepare('INSERT INTO graphs(key,rows_json,revision) SELECT ?1,?2,?3 WHERE (SELECT total FROM usage_counter WHERE id=1) < ?4'+gate+' ON CONFLICT(key) DO NOTHING')
      .bind(key,payload,version,maxGraphs).run()
    if(inserted.meta.changes)return finish(201)
    const conflict=await db.prepare('SELECT key FROM graphs WHERE key=?1').bind(key).first()
    if(conflict)return finish(412)
    if(community&&await db.prepare('SELECT key FROM withdrawn WHERE key=?1').bind(key).first())return finish(410)
    return finish(507)
  }
  if(community){
    const stored=await db.prepare('SELECT rows_json FROM graphs WHERE key=?1 AND revision=?2').bind(key,supplied).first()
    if(!stored)return finish(412)
    if(!extendsIndex(JSON.parse(stored.rows_json),JSON.parse(payload)))return finish(409)
  }
  const changed=await db.prepare('UPDATE graphs SET rows_json=?1, revision=?2 WHERE key=?3 AND revision=?4')
    .bind(payload,version,key,supplied).run()
  return finish(changed.meta.changes?204:412)
}

export default {
  async fetch(req,env){
    const url=new URL(req.url)
    if(url.search||url.hash)return finish(404)
    const submit=url.pathname.match(/^\/v1\/contribute\/([a-f0-9]{64})\.json$/)
    if(submit){
      if(req.method!=='POST')return finish(405)
      if(env.INDEX_MODE!=='community')return finish(403)
      // No CORS for arbitrary websites, no cookies and no API or editor key.
      // Origins help reject browser cross-site traffic. They do not authenticate
      // a caller; structural, revision and rate checks always run server-side.
      const origin=req.headers.get('Origin')
      if((origin&&origin!==contributorOrigin)||req.headers.has('Authorization')||req.headers.has('Cookie')||
        req.headers.get('X-Gonglun-Protocol')!=='relations-v1'||req.headers.has('X-Gonglun-Hold'))return finish(403)
      try{
        // The short-lived limiter receives a rotating derived key, never an IP
        // literal. No address or contributor ID is written into D1.
        const bucket=Math.floor(Date.now()/60000)
        const client=await hash('submit:'+bucket+':'+(req.headers.get('CF-Connecting-IP')||'unattributed'))
        if(!(await env.SUBMIT_BUDGET.limit({key:client})).success||
           !(await env.WRITE_BUDGET.limit({key:'community'})).success)return slowDown()
        return await write(req,env.DB,submit[1],true)
      }catch{return finish(503)}
    }
    const match=url.pathname.match(/^\/v1\/(?:(b[a-f0-9]{2})|([a-f0-9]{64}))\.json$/)
    if(!match)return finish(404)
    const [,group,key]=match
    try{
      // One shared regional circuit breaker. No identity, cookies or IP
      // address in keys. Worker invocations still count, even on rejection.
      const mode=env.INDEX_MODE
      if(!['read-only','editor','community'].includes(mode))return finish(503)
      if(req.method==='GET'||req.method==='HEAD'){
        if(!(await env.READ_BUDGET.limit({key:'catalog'})).success)return slowDown()
        return await read(req,env.DB,group,key)
      }
      if(group||!['PUT','DELETE'].includes(req.method))return finish(405)
      if(!authorized(req,env))return finish(403)
      // A trusted maintainer can still take a graph down in read-only mode.
      if(req.method==='PUT'&&mode!=='editor'&&mode!=='community')return finish(403)
      if(!(await env.WRITE_BUDGET.limit({key:req.method})).success)return slowDown()
      return await write(req,env.DB,key)
    }catch{return finish(503)}
  }
}

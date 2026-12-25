import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,readdirSync,rmSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {timingSafeEqual} from 'node:crypto'
import {prepare,readSnapshot} from '../helper/global/prepare.mjs'
import worker from '../helper/global/worker.mjs'
import {covers,validChannel,validRows,pageKey,hash,maxGraphs,maxBytes} from '../helper/graph.mjs'
import {discover} from '../src/discover.mjs'
import {pageAt} from '../src/pages.ts'

const pages=['https://github.com/curl/curl/discussions/22452','https://github.com/reactwg/react-18/discussions/128',
  'https://news.ycombinator.com/item?id=27897211'].map(pageAt)
const channel={scope:'public',origin:'https://check.example.org'}
const samples=JSON.parse(readFileSync(new URL('../helper/global/demo-data.json',import.meta.url)))
const keys=await Promise.all(pages.map(p=>pageKey(p.url)))
const respond=x=>new Response(JSON.stringify(x))
const temporary=t=>{
  const root=mkdtempSync(join(tmpdir(),'gonglun-network-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:3}))
  return root
}

test('one public operator covers the supported sources and only those',async()=>{
  assert(validChannel(channel))
  for(const scope of ['github.com/a/b','github.com/one/repo.git','news.ycombinator.com'])assert(covers(channel,scope))
  for(const scope of ['public','github.com','evilgithub.com/a/b','github.com/a/..','github.com/a/*','other.com',''])
    assert(!covers(channel,scope))
  assert(!covers({...channel,scope:pages[0].scope},pages[1].scope))
  assert(!validChannel({...channel,token:'must not be here'}))
  assert.deepEqual(Object.keys(samples).sort(),[...keys].sort())
  for(const p of pages){
    const key=await pageKey(p.url)
    const calls=[]
    const request=async(url,options)=>{
      assert.equal(options.credentials,'omit')
      assert.equal(options.referrerPolicy,'no-referrer')
      calls.push(url)
      return respond(url.endsWith('/list.json')?keys:samples[key])
    }
    const found=await discover(p,1,{},channel,request)
    assert.deepEqual(calls,['list.json',key+'.json'].map(file=>channel.origin+'/v1/'+file))
    assert.equal(found.source,'channel')
    assert(validRows(found.rows))
    calls.length=0
    assert.equal((await discover(p,1,samples,channel,request)).source,'sample')
    assert.deepEqual(calls,[])
    const bundled=await discover(p,1,{},{bundled:keys},request,false,file=>{
      assert.equal(file,'v1/'+key+'.json')
      return respond(samples[key])
    })
    assert.equal(bundled.source,'sample')
    assert.deepEqual(bundled.rows,samples[key])
    assert.deepEqual(await discover(p,2,{},{bundled:keys},request,false,()=>assert.fail('bad part')), {})
    assert.deepEqual(calls,[])
  }
})

test('only validated records are published, even when non-index files coexist',t=>{
  const root=temporary(t),input=join(root,'input'),raw=join(input,'v1')
  mkdirSync(raw,{recursive:true})
  writeFileSync(join(input,'.env'),'excluded')
  writeFileSync(join(raw,'list.json'),'["untrusted"]')
  writeFileSync(join(raw,'export.json'),'{"message":"excluded"}')
  for(const key of keys)writeFileSync(join(raw,key+'.json'),JSON.stringify(samples[key]))
  const dest=join(root,'static')
  assert.equal(prepare('static',dest,input).count,3)
  const pub=join(dest,'assets','v1')
  assert.deepEqual(readdirSync(pub).sort(),['list.json',...keys.map(k=>k+'.json')].sort())
  assert.deepEqual(JSON.parse(readFileSync(join(pub,'list.json'))),[...keys].sort())
  assert(!JSON.parse(readFileSync(join(dest,'wrangler.json'))).main)
  assert(!existsSync(join(dest,'assets','.env')))
  assert.throws(()=>prepare('static',dest,input))
  writeFileSync(join(raw,keys[0]+'.json'),JSON.stringify([...samples[keys[0]],['injected text']]))
  assert.throws(()=>readSnapshot(input))
  assert.throws(()=>prepare('static',join(root,'bad'),input))
  assert(!existsSync(join(root,'bad')))
  assert.throws(()=>prepare('live',join(root,'bad'),'not-a-uuid'))
  const live=join(root,'live')
  prepare('live',live,'local')
  const cfg=JSON.parse(readFileSync(join(live,'wrangler.json')))
  assert(!cfg.assets.run_worker_first)
  assert.equal(cfg.d1_databases[0].binding,'DB')
  assert.deepEqual(readdirSync(join(live,'assets','v1')),['list.json'])
  assert.equal(JSON.parse(readFileSync(join(live,'assets','v1','list.json'))).parts,'1'.repeat(256))
})

// Exercise the SQL with a local SQLite database. D1 uses this statement API,
// with numbered parameters and a changes field. No Cloudflare account needed.
test('shared database enforces conditional writes, revocation, size and capacity',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(readFileSync(new URL('../helper/global/schema.sql',import.meta.url),'utf8'))
  const DB={prepare(sql){
    const q=db.prepare(sql)
    return {bind(...values){
      const params=Object.fromEntries(values.map((v,i)=>['?'+(i+1),v]))
      return {all:()=>({results:q.all(params)}),first:()=>q.get(params),run:()=>({meta:q.run(params)})}
    }}
  }}
  if(!crypto.subtle.timingSafeEqual){
    Object.assign(crypto.subtle,{timingSafeEqual})
    t.after(()=>{delete crypto.subtle.timingSafeEqual})
  }
  const secret='only_a_temporary_local_request_in_this_test'
  const allow={limit:async()=>({success:true})}
  const env={DB,GONGLUN_INDEX_TOKEN:secret,READ_BUDGET:allow,WRITE_BUDGET:allow,INDEX_MODE:'editor'}
  const [key,next]=keys
  const run=(path=key,method='GET',headers={},body)=>worker.fetch(new Request(channel.origin+'/v1/'+path+'.json',
    {headers,method,body}),env)
  const create={Authorization:'Bearer '+secret,'If-None-Match':'*','Content-Type':'application/json'}
  const body=JSON.stringify(samples[key])
  env.INDEX_MODE='read-only'
  assert.equal((await run(key,'PUT',create,body)).status,403)
  env.INDEX_MODE='off'
  assert.equal((await run()).status,503)
  env.INDEX_MODE='editor'
  const busy={limit:async()=>({success:false})}
  env.READ_BUDGET=busy
  const denied=await run()
  assert.equal(denied.status,429)
  assert.equal(denied.headers.get('Retry-After'),'60')
  env.READ_BUDGET=allow
  env.WRITE_BUDGET=busy
  assert.equal((await run(key,'PUT',create,body)).status,429)
  env.WRITE_BUDGET=allow
  assert.equal((await run(key,'PUT',{},body)).status,403)
  assert.equal((await run(key,'PUT',{...create,Origin:channel.origin},body)).status,403)
  assert.equal((await run(key,'PUT',create,'bad')).status,400)
  assert.equal((await run(key,'PUT',create,'x'.repeat(maxBytes+1))).status,413)
  assert.equal((await run(key,'PUT',create,body)).status,201)
  assert.equal((await run(key,'PUT',create,body)).status,412)
  const head=await run(key,'HEAD'),rev=head.headers.get('ETag')
  assert.equal(rev,'"'+await hash(body)+'"')
  assert.equal(await head.text(),'')
  assert.equal((await run(key,'GET',{'If-None-Match':rev})).status,304)
  const group='b'+key.slice(0,2)
  assert.deepEqual(await (await run(group)).json(),[key])
  assert.deepEqual(await (await run()).json(),samples[key])
  const change={Authorization:create.Authorization,'If-Match':rev,'Content-Type':'application/json'}
  assert.equal((await run(key,'PUT',change,JSON.stringify(samples[key].slice(0,1)))).status,204)
  assert.equal((await run(key,'DELETE',change)).status,412)
  assert.equal(db.prepare('SELECT total FROM usage_counter').get().total,1)
  db.prepare('UPDATE usage_counter SET total=?').run(maxGraphs)
  assert.equal((await run(next,'PUT',create,body)).status,507)
  change['If-Match']=(await run()).headers.get('ETag')
  env.INDEX_MODE='read-only'
  assert.equal((await run(key,'DELETE',change)).status,204)
  assert.equal(db.prepare('SELECT total FROM usage_counter').get().total,maxGraphs-1)
  assert.deepEqual(await (await run(group)).json(),[])
  assert.equal((await run()).status,404)
})

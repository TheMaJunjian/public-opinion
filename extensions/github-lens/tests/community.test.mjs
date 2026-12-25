import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {timingSafeEqual} from 'node:crypto'
import worker from '../helper/global/worker.mjs'
import {hash,maxRows,maxBytes,validRows} from '../helper/graph.mjs'
import {appendReadings,communityEnabled,publicDirectory,contributionHeaders,contributorOrigin,extendsIndex} from '../helper/contributions.mjs'
import {contribute} from '../src/contribute.mjs'

const channel=publicDirectory
const key=await hash('synthetic public thread')
const sub=channel.origin+'/v1/contribute/'+key+'.json'
const link=channel.origin+'/v1/'+key+'.json'
const row=(i,target=0)=>[i.toString(16).padStart(64,'0'),0,target?5:0,target]
const first=[row(1),row(2,1),row(5,2)]
const more=[...first,row(6,3)]
const version=await hash(JSON.stringify(first))
const signal=()=>new AbortController().signal
const create=contributionHeaders(null),update=contributionHeaders(version)
function storage(t){
  const db=new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('../helper/global/schema.sql',import.meta.url),'utf8'))
  t.after(()=>db.close())
  if(!crypto.subtle.timingSafeEqual){
    Object.assign(crypto.subtle,{timingSafeEqual})
    t.after(()=>{delete crypto.subtle.timingSafeEqual})
  }
  const DB={prepare(sql){
    const q=db.prepare(sql)
    return {bind(...values){
      const params=Object.fromEntries(values.map((v,i)=>['?'+(i+1),v]))
      return {all:()=>({results:q.all(params)}),first:()=>q.get(params),run:()=>({meta:q.run(params)})}
    }}
  },batch(queries){db.exec('BEGIN');try{const res=queries.map(q=>q.run());db.exec('COMMIT');return res}catch(e){db.exec('ROLLBACK');throw e}}}
  const allow={limit:async()=>({success:true})}
  const env={DB,READ_BUDGET:allow,WRITE_BUDGET:allow,SUBMIT_BUDGET:allow,INDEX_MODE:'community'}
  const request=(url,options)=>worker.fetch(new Request(url,options),env)
  return {db,env,request,submit:(rows,headers=create)=>request(sub,{method:'POST',headers,body:typeof rows==='string'?rows:JSON.stringify(rows)})}
}
test('public first publication and a later contributor need no editor account or model service',async t=>{
  const {db,request,submit}=storage(t)
  assert(communityEnabled(channel))
  await contribute(channel,key,first,null,signal(),request)
  assert.deepEqual(await (await request(link)).json(),first)
  // Duplicate acknowledgements and races with the same input are safe.
  await contribute(channel,key,first,null,signal(),request)
  assert.equal((await submit(more)).status,412)
  assert.equal((await submit(first,update)).status,409)
  const edited=structuredClone(more);edited[2][2]=2
  assert.equal((await submit(edited,update)).status,409)
  assert.equal((await submit(first.slice(0,-1),update)).status,409)
  await contribute(channel,key,more,version,signal(),request)
  assert.equal((await submit([...more,row(7,4)],update)).status,412)
  assert.deepEqual(await (await request(link)).json(),more)
  assert.equal(db.prepare('SELECT total FROM usage_counter').get().total,1)
  assert.equal((await request(link,{method:'DELETE',headers:update})).status,403)
  assert.equal((await request(link,{method:'PUT',headers:update,body:JSON.stringify(first)})).status,403)
})
test('reject sources, unsolicited metadata, invalid rows and writes that exceed limits before storage',async t=>{
  const {db,env,submit,request}=storage(t)
  for(const headers of [{Origin:'https://github.com'},{Origin:'https://unrelated.example'},{Cookie:'test=basic'},{Authorization:'Bearer unwanted'},{'X-Gonglun-Hold':'1'}]){
    assert.equal((await submit(first,{...create,...headers})).status,403)
  }
  assert.equal((await submit(first,{'Content-Type':'application/json'})).status,403)
  assert.equal((await submit(first,{...create,'Content-Type':'text/plain'})).status,415)
  assert.equal((await submit([['body',1,2,3]])).status,400)
  assert.equal((await submit([...first,{title:'none'}])).status,400)
  assert.equal((await submit(' '+JSON.stringify(first))).status,400)
  assert.equal((await submit(' '.repeat(maxBytes+1))).status,413)
  assert.equal((await submit(first,{...create,'If-Match':'"'+version+'"'})).status,412)
  assert.equal((await request(sub,{method:'DELETE'})).status,405)
  for(const mode of ['editor','read-only','off']){
    env.INDEX_MODE=mode
    assert.equal((await submit(first)).status,403)
  }
  env.INDEX_MODE='community'
  env.SUBMIT_BUDGET={limit:async()=>({success:false})}
  assert.equal((await submit(first)).status,429)
  assert.equal(db.prepare('SELECT total FROM usage_counter').get().total,0)
  await assert.rejects(contribute({...channel,origin:'https://unrelated.example'},key,first,null,signal(),request))
  await assert.rejects(contribute(channel,key,first,null,AbortSignal.abort(),request))
})
test('a previous article can only be withdrawn by maintenance and held against reposts',async t=>{
  const {env,submit,request}=storage(t)
  assert.equal((await submit(first,{...create,Origin:contributorOrigin})).status,201)
  env.GONGLUN_INDEX_TOKEN='private-fixture-only-'.repeat(3)
  const headers={...update,Authorization:'Bearer '+env.GONGLUN_INDEX_TOKEN,'X-Gonglun-Hold':'1'}
  assert.equal((await request(link,{method:'DELETE',headers})).status,204)
  assert.equal((await request(link)).status,404)
  assert.equal((await submit(first)).status,410)
})
test('a missing acknowledgement prompts one HEAD and does not resubmit',async t=>{
  const {request}=storage(t),methods=[]
  await contribute(channel,key,first,null,signal(),async(url,opts)=>{
    methods.push(opts.method)
    assert(!opts.headers?.Authorization)
    assert.equal(opts.credentials,'omit')
    assert.equal(opts.redirect,'error')
    const res=await request(url,opts)
    if(opts.method==='POST')throw Error('response interrupted')
    return res
  })
  assert.deepEqual(methods,['POST','HEAD'])
})
test('inserting and editing messages preserves previous row identity and reindexes the new references',()=>{
  const incoming=[row(1),row(3,1),row(5,2),row(6,3)]
  const result=appendReadings(first,incoming)
  assert.deepEqual(result,[...first,row(3,1),row(6,3)])
  assert(extendsIndex(first,result))
  assert.equal(appendReadings(first,first),null)
  const scaffold=[[row(1)[0],-1,0,0],row(2,1)]
  assert.deepEqual(appendReadings(scaffold,first),first)
  assert(!extendsIndex(first,[...first,[row(6)[0],-1,0,0]]))
  const full=Array.from({length:maxRows},(_,i)=>row(i+1))
  assert(validRows(full))
  assert.throws(()=>appendReadings(full,[row(maxRows+1)]))
})

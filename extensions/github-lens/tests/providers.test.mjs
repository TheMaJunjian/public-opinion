import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {buildServer,origin,port} from '../helper/server.mjs'
import {analyze,installed} from '../helper/providers.mjs'
import {readLocal} from '../helper/local.mjs'
import {localModel,apiModel,modelRequest,validateResult} from '../helper/engine.mjs'
import {batchesFor} from '../src/batches.ts'

const batch={title:'Public question',context:[],posts:[
  {id:1,quotes:[],lines:['A question about compiled programs.']},
  {id:2,quotes:[1],lines:['I suggest a different approach.','No decision yet.']}]}
const answer={m1:{evidence:1,target:0,relation:'未判定'},m2:{evidence:2,target:1,relation:'替代方案'}}
const input={batch,model:apiModel,provider:'openai',confirmed:true}
const signal=AbortSignal.timeout(10000)
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}})
const never=async()=>assert.fail('unexpected API call')
test('the manifest keeps a stable origin and forbids direct provider calls',()=>{
  const m=JSON.parse(readFileSync(new URL('../static/manifest.json',import.meta.url)))
  const key=Buffer.from(m.key,'base64')
  const id=createHash('sha256').update(key).digest('hex').slice(0,32).replace(/./g,c=>String.fromCharCode(97+parseInt(c,16)))
  assert.equal(origin,'chrome-extension://'+id)
  assert.deepEqual(m.host_permissions,['http://127.0.0.1/*'])
  const csp=m.content_security_policy.extension_pages
  assert.match(csp,/script-src 'self' 'wasm-unsafe-eval'; worker-src 'self';/)
  assert(!/11434|openai|unsafe-eval|https:|blob:/.test(csp.replace(' https://api.github.com;',';').replace(" 'wasm-unsafe-eval'",'')))
  assert.deepEqual(m.web_accessible_resources.flatMap(group=>group.resources),['index.html'])
})
test('checks the shape, links and evidence against the supplied posts',()=>{
  const ok=validateResult(batch,answer)
  assert.equal(ok.records[1].evidence,'No decision yet.')
  for(const change of [{evidence:0},{target:2},{relation:'强制决定'},{summary:'https://example.org'},{summary:' '}])
    assert.deepEqual(validateResult(batch,{...answer,m2:{...answer.m2,...change}}).errors,[2])
  assert.throws(()=>modelRequest({...batch,posts:[...batch.posts,batch.posts[0]]}))
  assert.throws(()=>modelRequest({...batch,posts:[{id:2,quotes:[2],lines:['oops']}]}))
})
test('no API fallback, no cloud model in the local list and no arbitrary destination',async()=>{
  const api={request:never,getKey:never}
  await assert.rejects(analyze({...input,confirmed:false},signal,api),/确认/)
  await assert.rejects(analyze({...input,provider:'unknown'},signal,api),/请选择/)
  await assert.rejects(analyze({...input,model:'other'},signal,api),/确认/)
  await assert.rejects(analyze({...input,provider:'local',model:'a:cloud'},signal,api),/已安装/)
  const request=async()=>reply({models:[{name:'foo:cloud'},{name:'foo',remote_host:'remote'},{name:'bar',capabilities:['embedding']},{name:localModel}]})
  assert.deepEqual(await installed(request),[localModel])
  await assert.rejects(analyze({...input,provider:'local',model:localModel},signal,{request:async url=>
    url.endsWith('tags')?request():reply({remote_model:'cloud'}),getKey:never}),/非远程/)
})
test('a local request can only reach Ollama, with no credentials',async()=>{
  const calls=[]
  const request=async(url,init)=>{
    calls.push(url)
    assert(url.startsWith('http://127.0.0.1:11434/api/'))
    assert(!init?.headers?.Authorization)
    if(url.endsWith('tags'))return reply({models:[{name:localModel}]})
    if(url.endsWith('show'))return reply({capabilities:['completion']})
    const json=JSON.parse(init.body)
    assert.equal(json.stream,false);assert.equal(json.format.additionalProperties,false)
    const text=json.messages[1].content
    assert(text.includes(batch.posts[0].lines[0])&&text.includes(batch.posts[1].lines[0]))
    assert.deepEqual(Object.keys(json.format.properties.m2.properties).sort(),['evidence','relation','target'])
    assert.equal(json.format.properties.m2.additionalProperties,false)
    const response=answer
    return reply({done:true,message:{content:JSON.stringify(response)},prompt_eval_count:30,eval_count:10})
  }
  const r=await analyze({provider:'local',model:localModel,batch},signal,{request,getKey:never})
  assert.equal(calls.length,3);assert.equal(r.usage.input,30);assert.equal(r.records.length,2)
  assert(!('summary' in r.records[1]))
  assert.equal(r.records[1].evidence,batch.posts[1].lines[1])
  assert.equal(r.records[1].target,1)
})
test('explicit API operation is fixed, non-stored, bounded and never retries',async()=>{
  let calls=0
  const api={getKey:async()=>'test-only',request:async(url,init)=>{
    calls++
    assert.equal(url,'https://api.openai.com/v1/responses')
    assert.equal(init.redirect,'error')
    assert.equal(init.headers.Authorization,'Bearer test-only')
    const json=JSON.parse(init.body)
    assert.equal(json.store,false);assert.equal(json.text.format.strict,true);assert.equal(json.max_output_tokens,1900)
    assert(!init.body.includes('test-only'))
    return reply({model:apiModel,status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}]})
  }}
  assert.equal((await analyze(input,signal,api)).records.length,2)
  api.request=async()=>{calls++;return reply({error:{code:'insufficient_quota',message:'test-only'}},429)}
  await assert.rejects(analyze(input,signal,api),e=>e.message.includes('额度不足')&&!e.message.includes('test-only'))
  api.request=async()=>{calls++;return reply({status:'incomplete'})}
  await assert.rejects(analyze(input,signal,api),/完整/)
  assert.equal(calls,3)
})
test('the HTTP bridge rejects wrong origins, hosts, method and invalid bodies',async t=>{
  let calls=0
  const server=buildServer(async()=>{calls++;return {}},async()=>({version:1}))
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const {request}=await import('node:http')
  function send({site=origin,host='127.0.0.1:'+port,body='{}',path='/status',method='POST'}={}){
    return new Promise((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port:server.address().port,path,method,
        headers:{Host:host,Origin:site,'Content-Type':'application/json'}},res=>{res.resume();resolve(res.statusCode)})
      req.on('error',e=>reject(Error(method+' '+path+' '+body.length+' '+site+' '+e.code)));req.end(method==='GET'?undefined:body)
    })
  }
  assert.equal(await send(),200)
  assert.equal(await send({site:'https://github.com'}),403)
  assert.equal(await send({site:'null'}),403)
  assert.equal(await send({host:'example.org'}),403)
  assert.equal(await send({path:'/other'}),404)
  assert.equal(await send({method:'GET'}),405)
  assert.equal(await send({body:'{' }),400)
  assert.equal(await send({body:' '.repeat(64001)}),413)
  assert.equal(calls,0)
})
test('150 posts stay in bounded batches, with parents as context and long messages flagged',()=>{
  const posts=Array.from({length:150},(_,i)=>({id:i+1,own:i===0?'x'.repeat(60000):'content '+i,quotes:i?[1]:[]}))
  const {batches,cut}=batchesFor({posts,title:'test'})
  assert.deepEqual([...cut],[1])
  assert.equal(batches.flatMap(b=>b.posts).length,150)
  for(const b of batches)modelRequest(b)
  assert.equal(batches[1].context[0].id,1)
})

test('models can only address previous sources and cannot write text or claim approval',async()=>{
  const {schema}=modelRequest(batch)
  for(const m of Object.values(schema.properties)){
    assert.equal(m.additionalProperties,false)
    assert.deepEqual(m.required.sort(),['evidence','relation','target'])
  }
  for(const bad of [{target:0,relation:'支持'},{target:1,relation:'未判定'},{summary:'污染'},{text:'x'},{target:2}]){
    const response=await readLocal(batch,schema,async()=>({...answer,m2:{...answer.m2,...bad}}))
    assert.deepEqual(validateResult(batch,response).errors,[2])
  }
})
test('a lone opener cannot be a reply and needs no local inference',async()=>{
  const data={...batch,posts:batch.posts.slice(0,1)}
  const answer=await readLocal(data,modelRequest(data).schema,never)
  assert.deepEqual(answer,{m1:{evidence:1,target:0,relation:'未判定'}})
})

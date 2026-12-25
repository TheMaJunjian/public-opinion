import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,readdirSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomBytes} from 'node:crypto'
import {catalogFor,hash,isKey,maxBytes,pageKey,validChannel,validRows,vocabulary} from '../helper/graph.mjs'
import {labels} from '../helper/engine.mjs'
import {publishGraph,writerOptions} from '../helper/publisher.mjs'
import {buildChannel} from '../helper/channel-server.mjs'
import {pageAt,publicPage,sectionUrl} from '../src/pages.ts'
import {discover,limitedJSON} from '../src/discover.mjs'
import {encodeRows,matchRows,withinBranch} from '../src/shared.ts'
import {identify,pack,readShared} from '../src/reuse.ts'
import {makeDocument} from '../src/document.ts'
import {batchesFor} from '../src/batches.ts'

const address='https://github.com/Acme/example/discussions/22'
const page=pageAt(address)
const channel={origin:'http://127.0.0.1:18948',scope:page.scope}
const fixture=(ids=[1,2,3,4,5])=>({
  url:address,kind:'discussions',title:'Title not for the channel',number:'22',repository:'Acme/example',
  captured:new Date().toISOString(),partial:false,
  posts:ids.map((n,j)=>({
    id:j+1,author:'hiddenAuthor'+n,anchor:n===1?'discussion-9':'discussioncomment-'+n,
    text:'never published '+n+'. This is key sentence '+n+'.',own:'never published '+n+'. This is key sentence '+n+'.',
    parent:n===4?ids.indexOf(3)+1:undefined,quotes:n===5?[ids.indexOf(2)+1]:[],time:''
  }))
})
const t=fixture(),i=await identify(t)
const notes=Object.fromEntries(t.posts.map(({id})=>[id,{id,model:'sensitiveModel',summary:'private recommendation',
  evidence:i.lines.get(id)[1],truncated:false,relation:id===1?'未判定':'提问',target:[0,0,1,1,3,2][id]}]))
const rows=encodeRows(t,i,notes)
const key=await pageKey(i.url)
const never=()=>assert.fail('unexpected network')
const sendJSON=data=>new Response(JSON.stringify(data),{status:200})
test('wire format contains only bounded integers and keys, no notes, text, user or title',async()=>{
  assert(validRows(rows))
  assert.equal(rows.length,5)
  assert.deepEqual(vocabulary.slice().sort(),labels.slice().sort())
  assert(rows.every(([fingerprint,line,tag,target])=>isKey(fingerprint)&&[line,tag,target].every(Number.isInteger)))
  assert.equal(JSON.stringify(rows).replace(/["a-f0-9,\[\]]/g,''),'')
  assert(!JSON.stringify(rows).includes('private'))
  assert.notEqual(key,await pageKey(sectionUrl(address,2)))
  const r=matchRows(t,i,rows)
  assert.equal(r[3].evidence,'This is key sentence 3.')
  assert.equal(r[3].summary,undefined)
  assert.equal(r[5].target,2)
  assert.equal(r[2].shared,true)
  assert.equal(batchesFor(t,new Set(Object.values(r).map(x=>x.id))).batches.length,0)
  assert.equal(pack(t,i,r).items.length,0)
  const {data}=await makeDocument(t,i,r)
  assert(!JSON.stringify(data).includes('private recommendation'))
  assert.throws(()=>readShared(data,i))
  assert(data.messages.every(m=>m.spending.wager===0))
})
test('private edits, previous local notes and file imports cannot reach the channel',()=>{
  const mixed={...notes,2:{...notes[2],edited:true},3:{...notes[3],imported:true},4:{...notes[4],reviewed:true}}
  const result=encodeRows(t,i,mixed)
  assert.deepEqual(result.map(r=>r[1]),[1,-1,1])
  assert.deepEqual(encodeRows(t,i,{1:notes[1]},notes),[rows[0]])
  assert.throws(()=>encodeRows(t,i,{},notes))
  assert.deepEqual(encodeRows(t,i,{},matchRows(t,i,rows)),rows)
})
test('matching tolerates insertion, drops deleted or modified sources and affected dependants only',async()=>{
  const plus=fixture([1,9,2,3,4,5])
  const more=matchRows(plus,await identify(plus),rows)
  assert.equal(more[6].target,3)
  assert.equal(more[2],undefined)
  assert.equal(Object.keys(more).length,5)
  const m=fixture()
  m.posts[1].own=m.posts[1].text='edited text'
  const edited=matchRows(m,await identify(m),rows)
  assert.deepEqual(Object.keys(edited),['1','3','4'])
  const gone=fixture([1,2,4,5])
  assert.deepEqual(Object.keys(matchRows(gone,await identify(gone),rows)),['1','2','4'])
  const wrong={...t,url:address+'0'}
  assert.deepEqual(matchRows(wrong,await identify(wrong),rows),{})
  const changedTitle={...t,title:'new title'}
  assert.deepEqual(matchRows(changedTitle,await identify(changedTitle),rows),{})
  const bad=structuredClone(rows)
  bad[1][1]=55
  assert(!matchRows(t,i,bad)[2])
})
test('a proposed link cannot bridge unrelated reply threads by adjacency',()=>{
  assert.equal(withinBranch(t,{...notes[3],target:2}).target,0)
  assert.equal(withinBranch(t,{...notes[4],target:2}).target,0)
  assert.equal(withinBranch(t,notes[5]).target,2)
  assert.equal(withinBranch(t,notes[4]).target,3)
})
test('malformed graphs and payload smuggling fail closed',()=>{
  const [k]=rows[0]
  for(const value of [null,{},[],[...rows,...rows],Array(151).fill(rows[0]),
    [[k,-1,0,0]],[[k,0,0,0,'name']],[[k,0,1,0]],[[k,0,1,1]],[[k,0,0,1]],
    [[k,10000,0,0]],[[k,1.5,0,0]],[[k,'0',0,0]],[[k,0,-1,0]],[[k,0,9,0]],
    [['original URL',0,0,0]],[[k+'a',0,0,0]],[[k,0,null,null]]]){
    assert.equal(validRows(value),false)
    assert.deepEqual(matchRows(t,i,value),{})
  }
  assert(validRows(Array.from({length:150},(_,n)=>[n.toString(16).padStart(64,'0'),0,n?2:0,n])))
})
test('positive public metadata, exact repository and discussion are required',()=>{
  const site=(isPublic,nwo='acme/example')=>({head:{querySelectorAll:s=>[{content:s.includes('_nwo')?nwo:isPublic}]}})
  assert(publicPage(site('true'),page))
  assert(!publicPage(site('false'),page))
  assert(!publicPage(site(undefined),page))
  assert(!publicPage(site('true','acme/another'),page))
  assert(!publicPage({head:{querySelectorAll:()=>[]}},page))
  for(const url of ['https://github.com/a/b/pull/3/files','https://example.com/a/b/issues/99','https://news.ycombinator.com/item?id=12&foo=1'])assert(!pageAt(url))
  for(const origin of ['http://example.com','https://u:p@example.com','https://example.com/api','https://example.com?x','https://example.com:999','http://127.0.0.1:5555'])
    assert(!validChannel({...channel,origin}))
  assert(validChannel({...channel,origin:'https://index.example.org'}))
})
test('bundled examples and unconfigured pages have no external lookup',async()=>{
  const samples=JSON.parse(readFileSync(new URL('../src/samples.json',import.meta.url)))
  assert(Object.keys(samples).length>=2)
  for(const [id,r] of Object.entries(samples))assert(isKey(id)&&validRows(r)&&JSON.stringify(r).length<=maxBytes)
  const gh=pageAt('https://github.com/reactwg/react-18/discussions/21')
  const hn=pageAt('https://news.ycombinator.com/item?id=27438400')
  assert.equal((await discover(gh,1,samples,channel,never)).rows.length,50)
  assert.equal((await discover(hn,1,samples,null,never)).rows.length,70)
  assert.deepEqual(await discover(page,1,samples,null,never),{})
})
test('a directory miss does not request the page key, failures do not revive revoked samples',async()=>{
  const calls=[]
  const missing=await discover(page,1,{[key]:rows},channel,async(url,options)=>{
    assert.equal(options.credentials,'omit')
    assert.equal(options.redirect,'error')
    assert.equal(options.referrerPolicy,'no-referrer')
    calls.push(url)
    return sendJSON([])
  })
  assert.deepEqual(calls,[channel.origin+'/v1/list.json'])
  assert.deepEqual(missing,{channel})
  const broken=await discover(page,1,{[key]:rows},channel,async()=>{throw Error()})
  assert.deepEqual(broken,{channel,failed:true})
  const found=await discover(page,1,{},channel,async url=>sendJSON(url.endsWith('list.json')?[key]:rows))
  assert.deepEqual(found,{channel,rows,source:'channel'})
  await assert.rejects(limitedJSON(sendJSON(rows),10))
  await assert.rejects(limitedJSON(new Response('[]',{headers:{'Content-Length':'10000000'}}),maxBytes))
})
test('authenticated static publishing, simultaneous create, conditional edit, restart and takedown',async t=>{
  const root=mkdtempSync(join(tmpdir(),'gonglun-channel-test-'))
  const token=randomBytes(32).toString('hex')
  const writer={channel,token}
  let server
  const start=async()=>{
    server=buildChannel({root,token})
    await new Promise((yes,no)=>server.once('error',no).listen(0,'127.0.0.1',yes))
    return 'http://127.0.0.1:'+server.address().port+'/v1/'
  }
  const stop=async()=>{if(server?.listening)await new Promise(ok=>{server.close(ok);server.closeAllConnections()})}
  t.after(async()=>{await stop();rmSync(root,{force:true,recursive:true})})
  let base=await start()
  const auth={Authorization:'Bearer '+token}
  const put={method:'PUT',body:JSON.stringify(rows),headers:{...auth,'If-None-Match':'*','Content-Type':'application/json'}}
  const path=key+'.json'
  const malformed=JSON.stringify([[...rows[0],'do not publish this extra text']])
  const ask=async(opt,url=path)=>(await fetch(base+url,opt)).status
  assert.equal(await ask({method:'PUT'}),403)
  assert.equal(await ask({...put,headers:{...put.headers,Origin:'https://site.invalid'}}),403)
  assert.equal(await ask({...put,body:malformed}),400)
  assert.equal(await ask({...put,body:'a'.repeat(maxBytes+1)}),413)
  assert.equal(await ask(put,'list.json'),405)
  assert.equal(await ask(put,'bad-name.json'),404)
  assert.deepEqual(await (await fetch(base+'list.json')).json(),[])
  assert.deepEqual((await Promise.all([ask(put),ask(put)])).sort(),[201,412])
  const initial=await fetch(base+path)
  assert.deepEqual(await initial.json(),rows)
  assert.deepEqual(await (await fetch(base+'list.json')).json(),[key])
  assert.equal(initial.headers.get('ETag'),'"'+await hash(put.body)+'"')
  assert.match(initial.headers.get('Cache-Control'),/public, max-age=90/)
  assert.equal(await ask({headers:{'If-None-Match':initial.headers.get('ETag')}}),304)
  assert.equal(await ask({method:'DELETE',headers:auth}),412)
  const next=structuredClone(rows)
  next[1][1]=0
  const payload={channel,key,rows:next,previous:await hash(put.body)}
  const gateway=(url,init)=>{
    assert.equal(url,channel.origin+'/v1/'+path)
    assert.equal(init.redirect,'error')
    assert.equal(init.body,JSON.stringify(next))
    assert.equal(init.headers.Authorization,'Bearer '+token)
    return fetch(base+path,init)
  }
  assert.deepEqual(await publishGraph(writer,payload,gateway),{ok:true})
  await assert.rejects(publishGraph(writer,payload,gateway),/已有更新/)
  await assert.rejects(publishGraph(writer,{...payload,rows:[],extra:1},never))
  await assert.rejects(publishGraph(writer,{...payload,channel:{...channel,origin:'https://other.example'}},never))
  assert(!writerOptions({GONGLUN_INDEX_TOKEN:token}))
  await stop()
  base=await start()
  const renewed=await fetch(base+path)
  assert.deepEqual(await renewed.json(),next)
  assert.equal(await ask({method:'DELETE',headers:{...auth,'If-Match':renewed.headers.get('ETag')}}),204)
  assert.equal(await ask({}),404)
  assert.deepEqual(await (await fetch(base+'list.json')).json(),[])
  assert.deepEqual(readdirSync(join(root,'v1')),['list.json'])
})
test('a burst of simultaneous readers in one extension worker shares outstanding requests',async()=>{
  let calls=0
  const request=async url=>{
    calls++
    await new Promise(resolve=>setTimeout(resolve,35))
    return sendJSON(url.endsWith('/list.json')?[key]:rows)
  }
  const results=await Promise.all(Array.from({length:64},()=>discover(page,1,{},channel,request)))
  assert(results.every(r=>r.source==='channel'&&r.rows.length===rows.length))
  assert.equal(calls,2)
})
test('a partitioned directory selects a local prefix, never accepts URLs or a wrong group',async()=>{
  const keys=await Promise.all(Array.from({length:4096},(_,n)=>pageKey(address+'-'+n)))
  keys[0]=key
  const {directory,buckets}=catalogFor(keys)
  const prefix=key.slice(0,2)
  assert.equal(directory.parts.length,256)
  assert.equal(JSON.stringify(directory).length,268)
  assert.equal(catalogFor(keys,false).directory.length,4096)
  assert.equal(catalogFor(keys.slice(0,64)).directory.length,64)
  const calls=[]
  const get=async url=>{
    calls.push(url)
    return sendJSON(url.endsWith('list.json')?directory:url.endsWith('/b'+prefix+'.json')?buckets.get(prefix):rows)
  }
  assert.deepEqual((await discover(page,1,{},channel,get)).rows,rows)
  assert.deepEqual(calls.map(x=>x.split('/').at(-1)),['list.json','b'+prefix+'.json',key+'.json'])
  const bad=await discover(page,1,{},channel,async url=>sendJSON(url.endsWith('list.json')?directory:[keys.find(k=>!k.startsWith(prefix))]))
  assert.equal(bad.failed,true)
  const empty=await discover(page,1,{},channel,async url=>{
    assert(url.endsWith('list.json'))
    return sendJSON({parts:'0'.repeat(256)})
  })
  assert.deepEqual(empty,{channel})
  const invalid=await discover(page,1,{},channel,async url=>{
    assert(url.endsWith('list.json'))
    return sendJSON({parts:'https://invalid.example'})
  })
  assert.equal(invalid.failed,true)
})
test('crossing the 64-graph threshold creates and retires static buckets without changing authorized data',async t=>{
  const root=mkdtempSync(join(tmpdir(),'gonglun-index-'))
  const folder=join(root,'v1')
  const token=randomBytes(32).toString('hex')
  mkdirSync(folder)
  for(let n=0;n<64;n++)writeFileSync(join(folder,await pageKey('test'+n)+'.json'),JSON.stringify(rows))
  const server=buildChannel({root,token})
  t.after(async()=>{
    await new Promise(done=>{server.close(done);server.closeAllConnections()})
    rmSync(root,{recursive:true,force:true})
  })
  await new Promise((yes,no)=>server.once('error',no).listen(0,'127.0.0.1',yes))
  const base='http://127.0.0.1:'+server.address().port+'/v1/'
  const get=async name=>(await fetch(base+name)).json()
  const auth={Authorization:'Bearer '+token}
  const put={method:'PUT',headers:{...auth,'Content-Type':'application/json','If-None-Match':'*'},body:JSON.stringify(rows)}
  assert.equal((await get('list.json')).length,64)
  assert.equal((await fetch(base+key+'.json',put)).status,201)
  const name='b'+key.slice(0,2)+'.json'
  const catalog=await get('list.json')
  assert.equal(catalog.parts[parseInt(key.slice(0,2),16)],'1')
  assert((await get(name)).includes(key))
  assert.equal((await fetch(base+name,put)).status,405)
  const response=await fetch(base+key+'.json')
  assert.deepEqual(await response.json(),rows)
  const drop={method:'DELETE',headers:{...auth,'If-Match':response.headers.get('etag')}}
  assert.equal((await fetch(base+key+'.json',drop)).status,204)
  assert.equal((await get('list.json')).length,64)
  assert.equal((await fetch(base+name)).status,404)
  assert.equal(readdirSync(folder).length,65)
})

test('a lost acknowledgement is resolved by exactly one anonymous HEAD, never a second PUT',async()=>{
  const op={channel,token:randomBytes(32).toString('hex')}
  const payload={channel,key,rows,previous:null}
  const calls=[]
  const readback=async(url,opts)=>{
    calls.push(opts.method)
    if(opts.method==='PUT')throw Error('opaque failure')
    assert.equal(opts.headers,undefined)
    assert.equal(opts.credentials,'omit')
    return new Response(null,{headers:{etag:'W/"'+await hash(JSON.stringify(rows))+'"'}})
  }
  assert.deepEqual(await publishGraph(op,payload,readback),{ok:true})
  assert.deepEqual(calls,['PUT','HEAD'])
  await assert.rejects(publishGraph(op,payload,async()=>new Response(null,{status:503})),/HTTP 503/)
  let failures=0
  await assert.rejects(publishGraph(op,payload,async()=>{failures++;return new Response(null,{status:403})}),/写入权限/)
  assert.equal(failures,1)
})

test('a transient read failure retries once, preserving GET privacy and sharing the retry across callers',async()=>{
  const paths=[]
  const request=async(url,options)=>{
    assert.equal(options.method,'GET')
    assert.equal(options.credentials,'omit')
    assert.equal(options.referrerPolicy,'no-referrer')
    assert.equal(options.redirect,'error')
    paths.push(url)
    if(paths.length===1)throw new TypeError('transient network failure')
    return sendJSON(url.endsWith('/list.json')?[key]:rows)
  }
  const results=await Promise.all([discover(page,1,{},channel,request),discover(page,1,{},channel,request)])
  assert(results.every(r=>r.source==='channel'&&r.rows.length===rows.length))
  assert.equal(paths.length,3)
  assert.equal(paths[0],paths[1])
  let failures=0
  const unavailable=await discover(page,1,{},channel,async()=>{failures++;throw new TypeError('offline')})
  assert(unavailable.failed)
  assert.equal(failures,2)
})
test('a rate limit, cancellation, malformed index or revocation never causes another read',async()=>{
  for(const failure of [
    ()=>new Response('',{status:429}),
    ()=>new Response('',{status:503}),
    ()=>new Response('{'),
    ()=>new Response(Uint8Array.of(255)),
    ()=>{throw new DOMException('cancelled','AbortError')},
    ()=>{throw new Error('revoked')},
  ]){
    let calls=0
    assert((await discover(page,1,{},channel,async()=>{calls++;return failure()})).failed)
    assert.equal(calls,1)
  }
})

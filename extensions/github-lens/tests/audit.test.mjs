import test from 'node:test'
import assert from 'node:assert/strict'
import {compareIssue,issueEndpoint,publicTotal,missingPublicPosts} from '../src/issueCount.ts'
import {localAudit} from '../helper/audit.mjs'
import {auditRequest,auditVerdict} from '../helper/audit.mjs'
import {audit} from '../helper/providers.mjs'
import {apiModel,localModel} from '../helper/engine.mjs'
import {coverageInfo,findings,makePacket,matches,sameCapture} from '../src/quality.ts'

const options={provider:'local',model:localModel}
const topic='Correcting a timeout'
function thread(n=3){
  return {title:topic,kind:'discussions',expected:n,url:'https://github.com/org/repo/discussions/1',
    audit:{pending:false,loaded:n,conflicts:0,duplicates:0,skipped:0},partial:false,publicSource:true,
    posts:Array.from({length:n},(_,i)=>({id:i+1,text:'A post from the page '+(i+1),author:'author-private',
      own:'not supplied separately',quotes:[],anchor:'private-anchor-'+i}))}
}
const t=thread(),packet=makePacket(t,'An AI help system')
const valid={topic:'mismatch',m1:'post',m2:'post',m3:'post'}
const never=async()=>assert.fail('unexpected external operation')
const json=data=>new Response(JSON.stringify(data),{status:200})
test('coverage counts the whole loaded page, independently of the open section',()=>{
  const x=thread(150)
  x.expected=212;x.section={number:1,first:1,more:true};x.audit.loaded=202
  assert.match(coverageInfo(x).gaps.join(' '),/少 10 条/)
  x.audit.loaded=212
  assert.equal(coverageInfo(x).limited,false)
  x.audit.pending=true;x.audit.duplicates=2;x.audit.conflicts=1
  x.posts[1].outsideParent=true;x.posts[5].unresolved=4
  const {notes,gaps}=coverageInfo(x)
  assert.equal(gaps.length,2)
  assert.match(notes.join(' '),/去重 2 次.*上级.*4 处引文/)
  assert.match(coverageInfo({...t,expected:undefined}).label,/总数未核实/)
})
test('bounded deterministic samples include the opening, end, and suspicious fragments',()=>{
  const x=thread(150);x.posts[0].text='a'.repeat(439)+'🚗'+'z'.repeat(900)
  x.posts[20].text='Sign in to add a comment';x.posts[80].unresolved=1;x.posts[103].outsideParent=true
  const p=makePacket(x,'   '),ids=p.samples.map(v=>v.id)
  assert.deepEqual(ids,[1,21,38,76,81,104,113,150])
  assert.equal(p.samples[0].text.length,439)
  assert(p.samples[0].cut)
  const {input,schema}=auditRequest(p)
  assert.deepEqual(schema.properties.topic.enum,['none'])
  assert(!/private|github\.com|not supplied/.test(input))
  assert.deepEqual(p,makePacket(x,''))
})
test('strict contract refuses extra payloads, unnamed rows, verdict prose, or forged certainty',()=>{
  for(const bad of [{...packet,posts:t.posts},{...packet,goal:'x'.repeat(161)},
    {...packet,samples:[packet.samples[1]]},{...packet,samples:[...packet.samples,packet.samples[1]]},
    {...packet,samples:[{...packet.samples[0],name:'leak'}]},
    {...packet,samples:[{...packet.samples[0],text:'x'.repeat(441)}]}])assert.throws(()=>auditRequest(bad))
  for(const bad of [{...valid,complete:true},{...valid,m4:'ui'},{...valid,topic:'none'},
    {...valid,m2:'click here'},null,{topic:'match',m1:'post'}])assert.throws(()=>auditVerdict(packet,bad))
  assert.deepEqual(auditVerdict(packet,valid),valid)
})
test('source, model and topic changes invalidate a result. Counts cannot be approved by model',()=>{
  const r={thread:t,packet,options,verdict:valid}
  assert(matches(r,t,options,packet.goal))
  assert(!matches(r,t,options,'something else'))
  assert(!matches(r,t,{...options,model:'other'},packet.goal))
  assert(!matches(r,thread(),options,packet.goal))
  assert(sameCapture(t,{...t,captured:'a new time'}))
  for(const diff of [{url:'other'},{title:'other'},{publicSource:false},{expected:5},{partial:true},
    {audit:{...t.audit,loaded:4}},{posts:t.posts.map(p=>({...p,text:p.text+' diff'}))}])assert(!sameCapture(t,{...t,...diff}))
  const blocks=change=>findings({...r,verdict:{...valid,...change}}).blocked
  assert(blocks({}));assert(!blocks({topic:'unsure'}));assert(!blocks({topic:'match'}))
  assert(blocks({topic:'match',m2:'ui'}));assert(blocks({topic:'match',m2:'mixed'}))
  assert(findings({...r,verdict:{topic:'match',m1:'unsure',m2:'unsure',m3:'unsure'}}).uncertain)
  assert(coverageInfo({...t,partial:true}).limited)
})
test('a summary consent cannot send an audit. Cloud request is exactly the sample shown to the user',async()=>{
  const job={provider:'openai',model:apiModel,packet,confirmed:true}
  const signal=AbortSignal.timeout(4000)
  await assert.rejects(audit(job,signal,{request:never,getKey:never}),/确认/)
  let seen=0
  const result=await audit({...job,auditConfirmed:true},signal,{getKey:async()=>'fixture',request:async(url,o)=>{
    assert.equal(url,'https://api.openai.com/v1/responses')
    const data=JSON.parse(o.body)
    assert.equal(data.store,false);assert.equal(data.input,auditRequest(packet).input)
    assert.equal(data.text.format.name,'gonglun_capture_check');assert.equal(data.text.format.strict,true)
    assert(!data.tools)
    seen++
    return json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(valid)}]}],
      usage:{input_tokens:320,output_tokens:21},model:apiModel})
  }})
  assert.equal(seen,1)
  assert.equal(result.usage.input,320)
  assert.deepEqual(result.verdict,valid)
})
test('Ollama audit uses one chat, never falls back, never emits unchecked verdicts',async()=>{
  const calls=[]
  const ask=async(url,init)=>{
    const u=new URL(url);assert.equal(u.origin,'http://127.0.0.1:11434')
    calls.push(u.pathname)
    if(u.pathname==='/api/tags')return json({models:[{name:localModel}]})
    if(u.pathname==='/api/show')return json({capabilities:['completion']})
    const body=JSON.parse(init.body)
    assert.deepEqual(JSON.parse(body.messages[1].content),{samples:JSON.parse(auditRequest(packet).input).samples})
    return json({done:true,message:{content:JSON.stringify({m1:'post',m2:'post',m3:'unknown'})}})
  }
  await assert.rejects(audit({...options,packet},AbortSignal.timeout(3000),{getKey:never,request:ask}),/审核项/)
  assert.deepEqual(calls,['/api/tags','/api/show','/api/chat'])
})
test('local sample assessment is independent of the requested topic',async()=>{
  const calls=[]
  const ask=async(system,content,format)=>{
    calls.push(JSON.parse(content))
    if(format.properties.topic?.maxLength)return {topic:'修改超时参数的描述'}
    if(format.required[0]==='topic')return {topic:'mismatch'}
    return {m1:'post',m2:'post',m3:'post'}
  }
  const result=await localAudit(packet,ask)
  assert.deepEqual(result,valid)
  assert.deepEqual(Object.keys(calls[0]),['samples'])
  assert.deepEqual(calls[1],{goal:packet.goal,title:packet.title,m1:packet.samples[0].text})
  const next=await localAudit({...packet,goal:''},ask)
  assert.deepEqual(calls[2],{title:packet.title,m1:packet.samples[0].text})
  assert.deepEqual(calls[3],{goal:packet.goal,title:packet.title,m1:'修改超时参数的描述'})
  assert.deepEqual(calls[0],calls[4]);assert.equal(next.topic,'none')
  assert.equal(calls.length,5)
  const review=await localAudit(packet,async(sys,data,format)=>JSON.parse(data).m1==='修改超时参数的描述'?{topic:'match'}:ask(sys,data,format))
  assert.equal(review.topic,'unsure')
})
test('public Issue count checks only use the specified endpoint and never follow a Link',async()=>{
  const x={...t,kind:'issues',repository:'example/repo',number:'6',url:'https://github.com/example/repo/issues/6'}
  const endpoint='https://api.github.com/repos/example/repo/issues/6/comments?per_page=1'
  const last='<https://api.github.com/repositories/388/issues/6/comments?per_page=1&page=95>; rel="last"'
  assert.equal(issueEndpoint(x),endpoint)
  let requests=0
  const ref=await compareIssue(x,AbortSignal.timeout(3000),async(url,init)=>{
    requests++
    assert.equal(url,endpoint);assert.equal(init.method,'HEAD')
    assert.equal(init.credentials,'omit');assert.equal(init.referrerPolicy,'no-referrer')
    assert.equal(init.body,undefined);assert.equal(init.redirect,'error')
    return new Response(null,{headers:{link:last}})
  })
  assert.equal(requests,1);assert.equal(ref.total,96)
  assert(coverageInfo({...x,publicCount:ref}).limited)
  assert.match(coverageInfo({...x,publicCount:ref}).gaps.join(''),/少 93 条/)
  for(const link of [null,last+','+last,last.replace('6/comments','5/comments'),last.replace('=95','=0'),
    last.replace('page=1','page=2'),last.replace('api.github.com','outside.invalid'),last.replace('"last"','"next"')]){
    assert.equal(publicTotal(link,x),undefined)
  }
  for(const delta of [{kind:'pull'},{kind:'discussions'},{repository:'example/..'},{publicSource:false},{url:t.url}]){
    await assert.rejects(compareIssue({...x,...delta},AbortSignal.timeout(1000),never),/公开/)
  }
  await assert.rejects(compareIssue(x,AbortSignal.timeout(1000),async()=>new Response(null,{status:429})),/429/)
})
test('the public list cannot override anchors, return raw markdown, borrow other threads, or unhide moderated rows',async()=>{
  const x={...t,kind:'issues',repository:'example/repo',number:'6',url:'https://github.com/example/repo/issues/6',
    audit:{...t.audit,issueIds:['issuecomment-1','issuecomment-2']}}
  const signal=AbortSignal.timeout(5000)
  for(const patch of [{hidden:1},{conflicts:1},{skipped:1},{recovered:1}])
    assert.deepEqual(await missingPublicPosts({...x,audit:{...x.audit,...patch}},12,signal,never),[])
  for(const patch of [{oversized:1},{kind:'pull'},{publicSource:false}])
    assert.deepEqual(await missingPublicPosts({...x,...patch},12,signal,never),[])
  const post=(id,props={})=>({id,html_url:x.url+'#issuecomment-'+id,user:{login:'dev'},created_at:'2026-01-01T12:30:00Z',
    body_text:'comment '+id,body:'this raw markup is forbidden',...props})
  const out=await missingPublicPosts(x,12,signal,async(url,init)=>{
    assert.equal(url,'https://api.github.com/repos/example/repo/issues/6/comments?per_page=100&page=1')
    assert.equal(init.method,'GET');assert.equal(init.credentials,'omit')
    assert.equal(init.headers.Accept,'application/vnd.github.text+json')
    return json([post(1),post(2),post(3),post(3),post(4,{body_text:null}),post(5,{isMinimized:true}),
      post(6,{html_url:'https://outside.invalid/#issuecomment-6'}),post(7,{created_at:'broken'}),post(8,{body_text:'x'.repeat(60001)})])
  })
  assert.deepEqual(out,[{anchor:'issuecomment-3',text:'comment 3',author:'dev',time:'2026-01-01T12:30:00Z'}])
})
test('media-only records have a source but are never sent to a model as authored text',()=>{
  const x=thread(4)
  x.posts[2]={...x.posts[2],text:'',own:'',mediaOnly:true}
  const p=makePacket(x,'')
  assert.deepEqual(p.samples.map(s=>s.id),[1,2,4])
  assert.doesNotThrow(()=>auditRequest(p))
})

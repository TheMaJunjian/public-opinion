import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import {identify,pack,restore,readShared} from '../src/reuse.ts'
import {batchesFor} from '../src/batches.ts'
import {makeDocument,linksOf} from '../src/document.ts'
import {save,getSaved,getHistory,forget,workWriter,readWork} from '../src/storage.ts'
import {readViewerFile} from '../../../frontend/src/utils/readViewerFile.ts'

const build=(ids=[1,2,3,4])=>({
  title:'Test discussion',repository:'example/repo',number:'9',kind:'discussions',
  url:'https://github.com/example/repo/discussions/9',captured:new Date().toISOString(),partial:false,
  posts:ids.map((n,i)=>({id:i+1,author:'user'+n,text:'Long enough comment '+n,own:'Long enough comment '+n,anchor:'discussioncomment-'+n,time:'',
    parent:n===4?ids.indexOf(2)+1:undefined,quotes:n===4?[ids.indexOf(3)+1]:[]}))
})
const notes=Object.fromEntries(build().posts.map(p=>[p.id,{id:p.id,summary:'summary '+p.id,evidence:p.own,
  target:p.id===4?3:0,relation:p.id===4?'提问':'未判定',model:'local',reviewed:true,truncated:false}]))
const present=n=>new Set(Object.values(n).map(item=>item.id))

test('native reader restores both kinds of relation and has no investment',async()=>{
  const thread=build(),index=await identify(thread)
  const doc=await makeDocument(thread,index,notes)
  const file=new Blob([JSON.stringify(doc.data)])
  const {data}=await readViewerFile(file)
  assert.equal(data.format,'gonglun-view-3')
  assert.equal(data.formatVersion,5)
  assert.equal(data.relations.length,2)
  assert.equal(data.messages.length,6)
  assert.equal(data.messages.every(m=>m.spending.wager===0&&m.spending.protocol===0),true)
  assert.equal(data.relations.filter(r=>r.relationType==='REPLY').length,1)
  assert.equal(data.relations.filter(r=>r.payload?.label==='原文引用').length,1)
  assert(!JSON.stringify(data).includes('summary '))
  assert.deepEqual(data.messages.filter(m=>m.kind==='TEXT').map(m=>m.parts[0].text),thread.posts.map(p=>p.text))
  assert.equal(linksOf(thread,{}).length,2)
  assert.equal(linksOf(thread,notes).length,2)
  const received=readShared(data,index)
  assert.equal(Object.keys(received).length,4)
  assert.equal(received[4].evidence,thread.posts[3].own)
  assert.equal(received[4].reviewed,false)
  assert.equal(received[4].imported,true)
  assert.equal(batchesFor(thread,present(received)).batches.length,0)
})

test('insertions preserve identities; edits invalidate exact dependants',async()=>{
  const thread=build(),index=await identify(thread),saved=pack(thread,index,notes)
  const changed=build([1,8,2,3,4])
  const result=restore(await identify(changed),saved)
  assert.equal(result[5].target,4)
  assert.deepEqual(batchesFor(changed,present(result)).batches.flatMap(b=>b.posts.map(p=>p.id)),[2])
  changed.posts[3].text='New text'
  assert.deepEqual(Object.keys(restore(await identify(changed),saved)),['1','3'])
  changed.url+='/wrong'
  const other=await identify(changed)
  assert.throws(()=>restore(other,saved))
})

test('local database does not store raw posts or evidence and is erasable',async()=>{
  const thread=build(),index=await identify(thread),saved=pack(thread,index,notes)
  await save(saved)
  assert(!JSON.stringify(await getHistory()).includes('Long enough comment'))
  assert.deepEqual(present(restore(index,await getSaved(index.url))),present(notes))
  const [row]=await getHistory(index.url)
  await forget(row.key,row.version)
  assert.equal(await getSaved(index.url),undefined)
})

test('ignores mismatched, malformed, cyclic and dangerous imported data',async()=>{
  const thread=build(),index=await identify(thread),saved=pack(thread,index,notes)
  saved.items[0].model='https://example.org/'
  saved.items[1].line=-1
  saved.items[2].target=saved.items[3].fingerprint
  saved.items[3].relation='arbitrary'
  assert.deepEqual(restore(index,saved),{})
  assert.throws(()=>readShared({messages:[]},index))
})

test('bounded gzip cache evicts only older generated readings and protects edits',async()=>{
  const t=build(),idx=await identify(t)
  const original=pack(t,idx,notes)
  const {data}=await makeDocument(t,idx,notes)
  let work
  const write=workWriter(idx.url,x=>{work=x})
  await write(data)
  const stale=workWriter(idx.url,()=>{},work)
  await write({...data,scope:{...data.scope,title:'human notes'}})
  await assert.rejects(stale(data),/已经改动/)
  const r=await save(original)
  assert(r.bytes<Buffer.byteLength(JSON.stringify(original)))
  await save({...original,url:idx.url+'2'},r.bytes+100)
  assert.equal(await getSaved(idx.url),undefined)
  assert.equal((await readWork(work)).data.scope.title,'human notes')
  assert((await getHistory()).some(m=>m.kind==='work'))
  await assert.rejects(forget(work.key,'wrong'),/刚被修改/)
  for(const m of await getHistory())await forget(m.key,m.version)
  assert.deepEqual(await getHistory(),[])
})

test('blank visual rows do not invalidate reuse, but code indentation and code-only changes do',async()=>{
  const t=build()
  t.posts[0].own=t.posts[0].text='before\n \n\nafter'
  t.posts[0].code=['x\n  print(x)\n']
  const original=(await identify(t)).byId.get(1)
  t.posts[0].own=t.posts[0].text='before\n\nafter'
  assert.equal((await identify(t)).byId.get(1),original)
  t.posts[0].code=['x\nprint(x)\n']
  assert.notEqual((await identify(t)).byId.get(1),original)
})

test('public post IDs are stable, native projection retains graph endpoints and all roles',async()=>{
  const {archiveToWorkbenchSnapshot,projectWorkbenchSnapshot}=await import('../../../frontend/src/utils/workbenchProjection.ts')
  const t=build(),{data}=await makeDocument(t,await identify(t),notes)
  const changed=build([1,8,2,3,4])
  const again=await makeDocument(changed,await identify(changed),{})
  const ids=new Set(data.messages.map(m=>m.id))
  const graph=projectWorkbenchSnapshot(archiveToWorkbenchSnapshot(data))
  assert.equal(graph.edges.length,data.relations.length)
  assert.equal(graph.messages.filter(m=>m.kind==='normal').length,4)
  for(const edge of graph.edges)assert(ids.has(edge.from.messageId)&&ids.has(edge.to.messageId))
  assert(again.data.messages.find(m=>m.id===data.messages[2].id))
  for(const r of data.relations){
    assert(ids.has(r.sourceMessageId))
    for(const ref of r.targetRefs)assert(ids.has(ref.reference.messageId))
    for(const p of r.parts.filter(p=>p.type==='relation')){
      for(const role of Object.values(p.roles).flat())assert(ids.has(role.reference.messageId))
    }
  }
})

test('sections reuse separate records and do not resubmit the opening post',async()=>{
  const t=build([1,2]),idx=await identify(t)
  const first=pack(t,idx,{1:notes[1],2:notes[2]})
  t.section={number:2,first:151,more:false}
  t.posts[0].contextOnly=true
  t.posts[1].position=151
  t.posts[1].outsideParent=true
  t.posts[1].anchor='discussioncomment-151'
  const second=await identify(t)
  assert.notEqual(idx.url,second.url)
  await save(first)
  await save(pack(t,second,{2:notes[2]}))
  assert.equal((await getSaved(idx.url)).items.length,2)
  assert.equal((await getSaved(second.url)).items.length,1)
  const {batches}=batchesFor(t)
  assert.deepEqual(batches[0].posts.map(p=>p.id),[2])
  assert.deepEqual(batches[0].context.map(p=>p.id),[1])
  const {data}=await makeDocument(t,second,{2:notes[2]})
  const text=data.messages.filter(m=>m.kind==='TEXT')
  assert.equal(text.length,2)
  assert.equal(text[0].parts[0].text,t.posts[0].text)
  assert.equal(text[0].parts.find(p=>p.id==='gonglun-github-index-1').value.contextOnly,true)
  assert.equal(text[1].parts[0].text,t.posts[1].text)
  assert.equal(text[1].parts.find(p=>p.id==='gonglun-github-index-1').value.position,151)
  assert.equal(text[1].parts.find(p=>p.id==='gonglun-github-index-1').value.outsideParent,true)
  assert.equal(data.relations.filter(r=>r.relationType==='REPLY').length,0)
  assert.throws(()=>readShared(data,idx))
  assert.deepEqual(Object.keys(readShared(data,second)),['2'])
  for(const index of [idx,second]){
    for(const m of await getHistory(index.url))if(m.kind==='cache')await forget(m.key,m.version)
  }
})

test('standalone GitHub closing instructions remain original text with no inferred status',async()=>{
  const thread=build([1,2])
  thread.posts[0].own=thread.posts[0].text='Fixes #6830.'
  thread.posts[1].own=thread.posts[1].text='How can this be tested?'
  assert.deepEqual(batchesFor(thread).batches[0].posts.map(p=>p.id),[2])
  const index=await identify(thread)
  const doc=await makeDocument(thread,index,{})
  assert.match(doc.data.messages[0].parts[0].text,/^Fixes #6830\.$/)
  thread.posts[0].own='This fixes #6830 if the new tests pass.'
  assert.equal(batchesFor(thread).batches[0].posts[0].id,1)
})

test('source text is verbatim through legacy, cache, import, export and both native roles',async()=>{
  const t=build([1,2,3])
  t.posts[1].text='Quoted source line one.\n\n    indented line\n“literal Unicode” 🐢  <img onerror=invalid()>\nlast.'
  t.posts[1].own='    indented line\n“literal Unicode” 🐢  <img onerror=invalid()>\nlast.'
  const index=await identify(t)
  const old={...notes[2],relation:'支持',target:1,evidence:index.lines.get(2)[0],summary:'WRONG generated sentence'}
  const saved=pack(t,index,{2:old})
  assert(!JSON.stringify(saved).includes('WRONG'))
  saved.items[0].summary=old.summary
  const fresh=restore(index,saved)
  assert.equal(fresh[2].summary,undefined)
  const {data}=await makeDocument(t,index,fresh)
  assert.equal(data.relations.length,1)
  assert.equal(data.relations[0].relationType,'REFERENCE')
  assert.equal(data.relations[0].payload.label,'AI 推断 · 支持')
  assert(!JSON.stringify(data).includes('WRONG'))
  assert.deepEqual(data.messages.filter(m=>m.kind==='TEXT').map(m=>m.parts[0].text),t.posts.map(p=>p.text))
  const imported=readShared(data,index)
  const again=await makeDocument(t,index,imported)
  assert.equal(again.data.messages[1].parts[0].text,t.posts[1].text)
  assert.equal(again.data.relations[0].payload.label,'导入推断 · 支持')
  assert.deepEqual(linksOf(t,{}),[])
})

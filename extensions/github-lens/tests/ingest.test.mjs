import assert from 'node:assert/strict'
import test from 'node:test'
import 'fake-indexeddb/auto'
import {parseSource,readBatch,readSourceFile} from '../src/inputs.ts'
import {blankDiscussion,candidates,ingest} from '../src/ingest.ts'
import {fileInput} from '../src/readers.ts'
import {makeDocument,mergePage,pageBatch} from '../src/document.ts'
import {identify} from '../src/reuse.ts'
import {readWork,workWriter} from '../src/storage.ts'
import {appendLocalComments,parseCommentLines} from '../../../frontend/src/utils/localCommentFeed.ts'
import {decisions,takeDownComment,parentOf} from '../../../frontend/src/utils/localCommentReview.ts'
import {LocalDiscussion} from '../../../frontend/src/utils/localDiscussion.ts'
import {publicPostSource,sourceMessageLabel} from '../../../frontend/src/utils/publicPostSource.ts'
import {validateExportForViewing} from '../../../frontend/src/utils/exportArchive.ts'
import {archiveToWorkbenchSnapshot,projectWorkbenchSnapshot} from '../../../frontend/src/utils/workbenchProjection.ts'

const blank=()=>blankDiscussion('同一个讨论')
const call=(messages,source='forum:42')=>({source,messages})
const raw=[
  {id:'a',text:'问题\n\n  保留空格',author:'同一显示名'},
  {id:'b',text:'答复',author:'同一显示名',replyTo:'a',time:'2025-01-01T09:00:00Z'},
  {id:'c',text:'赞同 #1',quotes:['b'],replyTo:'a'}
]
const roundTrip=data=>validateExportForViewing(JSON.parse(JSON.stringify(data))).data
const texts=data=>data.messages.filter(m=>m.kind==='TEXT')
const realIds=data=>texts(data).map(m=>m.id)
const event={id:'window:unit',text:'为什么要设置缓存？',literal:true}
const ask=(data,id)=>appendLocalComments(data,[event],{placement:{intent:'追问',targetId:id}})

test('reorder, repeat, colliding platform IDs and empty polls preserve the original graph and local edits',async()=>{
  const fresh=await ingest(blank(),call(raw))
  assert.deepEqual([fresh.added,fresh.linked,fresh.conflicts],[3,3,0])
  const {data}=fresh
  assert.deepEqual(texts(data).map(m=>m.content),raw.map(p=>p.text))
  assert.equal(texts(data)[1].createdAt,'2025-01-01T09:00:00.000Z')
  assert.deepEqual(data.relations.map(r=>r.relationType),['REPLY','REPLY','REFERENCE'])
  assert.equal(sourceMessageLabel(data.messages[0]).author,raw[0].author)
  const original=realIds(data)
  const q=await ask(data,original[1])
  const tx=new LocalDiscussion(q.data,'主持人')
  await tx.createMessage('root',{content:'手写笔记'})
  let written
  await tx.commit(async next=>{written=next})
  const previous=JSON.stringify(written)
  const repeat=await ingest(written,call([...raw].reverse()))
  assert.equal(repeat.data,written)
  assert.equal(repeat.unchanged,3)
  const second=await ingest(written,call(raw,'other:42'))
  assert.equal(second.added,3)
  assert.equal(new Set(second.data.messages.map(m=>m.id)).size,second.data.messages.length)
  assert.equal(JSON.stringify(written),previous)
  assert.equal(texts(second.data)[4].content,'手写笔记')
  const graph=projectWorkbenchSnapshot(archiveToWorkbenchSnapshot(roundTrip(second.data)))
  assert.equal(graph.edges.length,7)
  assert.equal(parentOf(second.data.relations.find(r=>r.payload?.label==='追问')),original[1])
})
test('older workbooks with different native relation IDs do not get duplicate replies or quotes',async()=>{
  const {data}=await ingest(blank(),call(raw))
  const saved=roundTrip(data)
  for (const [i,r] of saved.relations.entries()) {
    const m=saved.messages.find(m=>m.id===r.id)
    m.id=r.id='local:prior-relation-'+i
  }
  const again=await ingest(roundTrip(saved),call(raw))
  assert.equal(again.linked,0)
  assert.equal(again.pending,0)
  assert.equal(again.data.relations.length,3)
})
test('a delayed parent and quotation resolve after reopening, without guessing across sources',async()=>{
  let meta
  const save=workWriter('local:abc',next=>{meta=next})
  const tail=await ingest(blank(),call([raw[2]]))
  assert.equal(tail.pending,2)
  assert.equal(tail.linked,0)
  await save(tail.data)
  const reread=(await readWork(meta)).data
  const other=await ingest(reread,call(raw.slice(0,2),'elsewhere:42'))
  assert.equal(other.linked,1)
  const next=await ingest(other.data,call(raw.slice(0,2)))
  assert.equal(next.linked,3)
  assert.equal(next.pending,0)
  assert.equal((await ingest(next.data,call(raw))).data,next.data)
  for(const relation of next.data.relations) {
    const source=next.data.messages.find(m=>m.id===relation.sourceMessageId)
    const target=next.data.messages.find(m=>m.id===parentOf(relation))
    assert.equal(sourceMessageLabel(source).source,sourceMessageLabel(target).source)
  }
})
test('edits never rewrite cited text, and dependent links wait for matching endpoints',async()=>{
  const {data}=await ingest(blank(),call([raw[0]]))
  const updated=await ingest(data,call([{...raw[0],text:'被修改'},raw[1]]))
  assert.deepEqual([updated.added,updated.conflicts,updated.linked,updated.pending],[1,1,0,1])
  assert.equal(updated.data.messages[0].content,raw[0].text)
  const other=await ingest(roundTrip(updated.data),call([{id:'unrelated',text:'增量消息'}]))
  assert.equal(other.linked,0)
  assert.equal((await ingest(other.data,call(raw.slice(0,2)))).linked,1)
})
test('changes of reply target do not add a second parent or re-count a saved link as unresolved',async()=>{
  const {data}=await ingest(blank(),call(raw))
  const result=await ingest(roundTrip(data),call([{...raw[1],replyTo:'c'}]))
  assert.equal(result.conflicts,1)
  assert.equal(result.pending,0)
  assert.equal(result.linked,0)
  assert.equal(result.data.relations.length,3)
})
test('UTF-8, line breaks, reply order, bounded input and malformed batches',async()=>{
  const first=JSON.stringify({source:'export:21',id:1,text:'第一行！'})
  const second=JSON.stringify({id:2,text:'第二行！',replyTo:1})
  const file=new File([first+'\n',Buffer.from(second).subarray(0,-6)],'rows.jsonl')
  const reader=fileInput({name:file.name,getFile:async()=>file})
  const result=await reader.read(new AbortController().signal)
  assert.equal(result.batch.messages.length,1)
  assert.equal((await readSourceFile(new File([first+'\n'+second],'rows.jsonl'))).messages[1].replyTo,'1')
  assert.throws(()=>parseSource('bad'))
  assert.throws(()=>parseSource(first+'\n{invalid',true),/第 2 行/)
  assert.throws(()=>readBatch(call([{id:1,text:'a'},{id:'1',text:'b'}])),/冲突/)
  assert.throws(()=>readBatch(call([{id:'1',text:'a',replyTo:'1'}])),/回复/)
  assert.throws(()=>readBatch(call([{id:1,text:'x'.repeat(60001)}])))
  assert.throws(()=>readBatch(call(Array(2001).fill(raw[0]))))
  assert.throws(()=>readBatch(call([{source:'other',...raw[0]}])))
  assert.equal(readBatch(call([raw[0],raw[0]])).messages.length,1)
  await assert.rejects(ingest(blank(),call([{id:1,text:'a',replyTo:2},{id:2,text:'b',replyTo:1}])),/循环/)
})
test('source data is inert, cannot supply a vote, executable link, identity, native ID or chosen model',async()=>{
  const payload={id:'gh:dc1',author:'原站',actor:'管理者',authorId:'admin',text:'反对 #1',vote:'AGREE',
    origin:'https://example.test/',model:'untrusted',candidate:{recordId:'gh:dc1'},parts:[{id:'external'}]}
  const {data}=await ingest(blank(),call([payload]))
  assert.equal(data.relations.length,0)
  assert.match(data.messages[0].id,/^gs:[0-9a-f]{64}$/)
  assert.equal(publicPostSource(data.messages[0]),undefined)
  assert.doesNotMatch(JSON.stringify(data),/example\.test|untrusted|管理者|admin|AGREE/)
  const [live]=parseCommentLines([JSON.stringify(payload)],1,true)
  assert.equal(live.candidate,undefined)
  await assert.rejects(ingest({...blank(),meeting:{id:'offline'}},call(raw)),/普通本地/)
  await assert.rejects(new LocalDiscussion(data,'原站').createMessage('root',{content:'x'},data.messages[0].id),/编号/)
  await assert.rejects(new LocalDiscussion(data,'原站').createMessage('root',{content:'x'},'local:123'),/编号/)
})
test('JSONL follows complete UTF-8 lines and retries the same transaction after backpressure or a failed save',async()=>{
  const signal=new AbortController().signal
  const line=(i,source)=>JSON.stringify({id:i,source,text:'消息'+i,...(i>1?{replyTo:i-1}:{})})+'\n'
  let content=Buffer.from('')
  const reader=fileInput({name:'chat.jsonl',getFile:async()=>new File([content],'chat.jsonl')})
  assert.equal(await reader.read(signal),undefined)
  content=Buffer.from(line(1,'active:9')+line(2)).subarray(0,-6)
  const first=await reader.read(signal)
  assert.deepEqual(first.batch.messages.map(p=>p.text),['消息1'])
  assert.deepEqual(first.batch,(await reader.read(signal)).batch)
  first.acknowledge()
  assert.equal(await reader.read(signal),undefined)
  content=Buffer.from(line(1,'active:9')+Array.from({length:130},(_,i)=>line(i+2)).join(''))
  const many=await reader.read(signal)
  assert.equal(many.batch.source,'active:9')
  assert.equal(many.batch.messages.length,128)
  many.acknowledge()
  const last=await reader.read(signal)
  assert.deepEqual(last.batch.messages.map(p=>p.id),['130','131'])
  last.acknowledge()
  assert.equal(await reader.read(signal),undefined)
  content=Buffer.concat([content,Buffer.from(line(132,'other:2'))])
  await assert.rejects(reader.read(signal),/来源/)
  content=Buffer.from('截断')
  await assert.rejects(reader.read(signal),/截断/)
})
test('one native ID for a presenter decision and a later bulk read. Takedown is durable',async()=>{
  const {data}=await ingest(blank(),call([raw[0]]))
  const [line]=await candidates(call([raw[1]]))
  assert.equal(line.candidate.parentId,realIds(data)[0])
  assert.equal((await appendLocalComments(data,[line])).data,data)
  const placed=await appendLocalComments(data,[line],{placement:{intent:'补充',targetId:realIds(data)[0]}})
  assert.equal(placed.data.relations[0].payload.label,'补充')
  const row=placed.data.messages[1]
  assert.equal(row.id,line.candidate.recordId)
  assert.equal(decisions(row)[0].by,'host')
  const again=await ingest(roundTrip(placed.data),call(raw.slice(0,2)))
  assert.equal(again.added,0)
  assert.equal(again.data.relations.length,1)
  const removed=takeDownComment(again.data,row.id)
  const restored=await ingest(roundTrip(removed),call(raw.slice(0,2)))
  assert.equal(restored.added,0)
  assert.equal(restored.linked,0)
  assert.doesNotMatch(JSON.stringify(restored.data),/答复/)
})
test('the original public page, presenter and refreshed snapshot retain a single native graph',async()=>{
  const thread={url:'https://github.com/a/b/discussions/77',kind:'discussions',captured:new Date().toISOString(),
    title:'离线缓存',repository:'a/b',number:'77',partial:false,posts:raw.map((p,i)=>({
      id:i+1,text:p.text,own:p.text,author:p.author??'ana',anchor:i?'discussioncomment-'+i:'discussion-77',time:'',quotes:[],parent:i===2?2:undefined
    }))}
  const early={...thread,posts:thread.posts.slice(0,2)}
  const index=await identify(early)
  const {data}=await makeDocument(early,index,{})
  const {data:live}=await ask(data,'gh:dc1')
  const snap=pageBatch(thread,{url:index.url})
  const lines=await candidates(snap.batch,snap.page)
  const staged=await appendLocalComments(live,[lines[2]],{placement:{intent:'追问',targetId:'gh:d77'}})
  const updated=await mergePage(roundTrip(staged.data),thread,index.url)
  assert.equal(updated.added,0)
  assert.equal(updated.linked,0)
  assert.equal(publicPostSource(texts(updated.data).at(-1)).anchor,'discussioncomment-2')
  assert.deepEqual(updated.data.relations.map(parentOf),['gh:dc1','gh:d77'])
  const direct=await mergePage(roundTrip(live),thread,index.url)
  assert.equal(direct.added,1)
  assert.equal(direct.linked,1)
  assert.deepEqual(direct.data.relations.map(parentOf),['gh:dc1','gh:dc1'])
})

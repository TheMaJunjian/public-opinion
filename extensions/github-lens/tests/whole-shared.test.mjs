import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {maxRows,maxBytes,validRows,hash} from '../helper/graph.mjs'
import {guideRows} from '../helper/recipes.mjs'
import {encodeRows,matchRows,unpublished} from '../src/shared.ts'
import {identify,pack,restoreLocal,restore} from '../src/reuse.ts'
import {makeDocument} from '../src/document.ts'
import {batchesFor} from '../src/batches.ts'
import {readViewerFile} from '../../../frontend/src/utils/readViewerFile.ts'
const load=f=>readFileSync(new URL(f,import.meta.url),'utf8')
const make=(n)=>({
  title:'Locally constructed test',kind:'issues',number:'9',repository:'example/test',
  url:'https://github.com/example/test/issues/9',whole:true,publicSource:true,
  captured:new Date().toISOString(),partial:false,
  posts:Array.from({length:n},(_,k)=>{
    const id=k+1,text='Synthetic words of item '+id+'.'
    return {id,position:id,text,own:text,anchor:(k?'issuecomment-':'issue-')+id,time:'',author:'name'+id,quotes:id===902?[14]:[]}
  })
})
const input=t=>Object.fromEntries(t.posts.map(p=>[p.id,{id:p.id,evidence:p.own,relation:p.id===1?'未判定':p.id%2?'质疑':'支持',
  target:p.id===1?0:p.id===900?14:1,model:'private-model'}]))
test('a thousand entries remain one bounded graph with cross-page pointers and zero repeated work',async()=>{
 const t=make(maxRows),idx=await identify(t),rows=encodeRows(t,idx,input(t))
 assert.equal(rows.length,1000)
 assert(validRows(rows));assert(JSON.stringify(rows).length<=maxBytes)
 assert(!validRows([...rows,[await hash('extra'),0,2,1]]))
 assert(!JSON.stringify(rows).match(/private|Synthetic|https:|name/))
 const restored=matchRows(t,idx,rows)
 assert.equal(Object.keys(restored).length,1000)
 assert.equal(restored[900].target,14)
 assert.equal(batchesFor(t,new Set(Object.values(restored).map(n=>n.id))).batches.length,0)
 const edited=make(1000)
 edited.posts[13].own=edited.posts[13].text='Different'
 const next=matchRows(edited,await identify(edited),rows)
 assert.deepEqual([14,900,902].map(id=>next[id]),[undefined,undefined,undefined])
 assert.equal(Object.keys(next).length,997)
 const sparse=encodeRows(t,idx,{900:input(t)[900]})
 assert.equal(sparse[0][0],idx.byId.get(1));assert.equal(sparse[0][1],-1)
 assert.equal(matchRows(t,idx,sparse)[900].target,14)
})
test('local file and embedded viewer have one route, real reply records, and no invented stances',async()=>{
 const t=make(7)
 t.posts[3].parent=2
 t.posts[4].quotes=[3]
 const n=input(t);n[4].target=2;n[5].target=3;n[6].target=2;n[7].target=0;n[7].relation='未判定'
 const index=await identify(t),rows=encodeRows(t,index,n)
 for(const notes of [n,matchRows(t,index,rows)]){
  const {data}=await makeDocument(t,index,notes)
  const file=await readViewerFile(new Blob([JSON.stringify(data)]))
  assert.deepEqual(file.data.relations,data.relations)
  assert.deepEqual(data.relations.map(e=>e.relationType),['REPLY','REPLY','REPLY','REFERENCE','REFERENCE'])
  assert.match(data.relations[0].payload.note,/推断 · 支持/)
  assert.match(data.relations[1].payload.note,/推断 · 质疑/)
  assert.equal(data.relations[3].payload.label,'原文引用')
  assert(data.messages.every(m=>m.spending.wager===0&&m.spending.protocol===0))
  assert.deepEqual(data.messages.filter(m=>m.kind==='TEXT').map(m=>m.parts[0].text),t.posts.map(p=>p.text))
 }
})
test('offline examples and live graphs use the same checked tuples',()=>{
 const topics=JSON.parse(load('../src/guides.json'))
 assert.equal(topics.length,10)
 for(const t of topics){
   const file=JSON.parse(load('../static/guides/'+t.key+'.json'))
   const rows=guideRows(file)
   assert.equal(t.url,file.url)
   assert(validRows(rows))
   assert.equal(file.items.length,rows.filter(r=>r[1]>=0).length)
 }
})
test('upgrading a v1 catalog preserves revisions, capacity triggers and accepts a full graph',async t=>{
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 const sql=load('../helper/global/schema.sql')
 db.exec(sql.replace('84000','14000'))
 const small=JSON.stringify([[await hash('one'),0,0,0]])
 const id=await hash('page'),revision=await hash(small)
 db.prepare('INSERT INTO graphs VALUES (?,?,?)').run(id,small,revision)
 db.exec(load('../helper/global/migrate-040.sql'))
 assert.equal(db.prepare('SELECT revision FROM graphs').get().revision,revision)
 const full=JSON.stringify(Array.from({length:1000},(_,i)=>[i.toString(16).padStart(64,'0'),55,i?1:0,i]))
 assert(validRows(JSON.parse(full)))
 assert(full.length>64000&&full.length<=maxBytes)
 db.prepare('INSERT INTO graphs VALUES (?,?,?)').run(await hash('two'),full,await hash(full))
 assert.equal(db.prepare('SELECT total FROM usage_counter').get().total,2)
 db.prepare('DELETE FROM graphs WHERE key=?').run(id)
 assert.equal(db.prepare('SELECT total FROM usage_counter').get().total,1)
})

test('only local validated results missing from the current channel can be retried',async()=>{
 const t=make(8),idx=await identify(t),raw=input(t)
 for(const n of Object.values(raw))n.verifiedLocal=true
 raw[2].imported=true;raw[3].reviewed=true;raw[4].edited=true
 raw[5].shared=true;raw[6].verifiedLocal=false
 const cache=pack(t,idx,raw)
 const saved=restoreLocal(idx,cache)
 assert.deepEqual(Object.keys(unpublished(saved,{7:raw[7]})),['1','8'])
 assert.deepEqual(unpublished(restore(idx,cache,true),{}),{})
 const items=unpublished(saved,{7:raw[7]})
 const wire=JSON.stringify(encodeRows(t,idx,items))
 assert(!wire.includes('verifiedLocal')&&!wire.includes('private-model'))
})

test('native origin actions accept only the original source and never hidden messages or other pages',async()=>{
 const {publicPostSource}=await import('../../../frontend/src/utils/publicPostSource.ts')
 const t=make(2),x=await makeDocument(t,await identify(t),{})
 const m=x.data.messages[1],part=m.parts.find(p=>p.id==='gonglun-github-index-1')
 const ok=publicPostSource(m)
 assert.equal(ok.anchor,'issuecomment-2')
 assert.equal(ok.url,t.url+'#issuecomment-2')
 assert.equal(publicPostSource({...m,restricted:true}),undefined)
 for(const page of ['https://github.com.evil.test/owner/r/issues/9','https://github.com/owner/../issues/9',
    'javascript:alert(1)','https://other@github.com/x/y/issues/1','https://github.com/x/r/issues/9?a=b',
    'https://github.com/owner/r/pull/1/files','https://news.ycombinator.com/item?id=12']){
   part.value.source=page;part.value.url=page+'#issuecomment-2'
   assert.equal(publicPostSource(m),undefined)
 }
})

test('only a verified public capture or a purely excluded moderation gap is eligible to share',async()=>{
 const {canShareThread}=await import('../src/quality.ts')
 const t=make(3)
 assert(canShareThread(t))
 assert(!canShareThread({...t,publicSource:false}))
 assert(!canShareThread({...t,section:{number:1}}))
 const a={...t,partial:true,audit:{hidden:1,loaded:3},publicCount:{total:4}}
 assert(canShareThread(a))
 for(const field of ['recovered','skipped','conflicts','pending'])assert(!canShareThread({...a,audit:{...a.audit,[field]:1}}))
 assert(!canShareThread({...a,publicCount:{total:5}}))
 assert(!canShareThread(make(1001)))
})

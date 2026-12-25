import test from 'node:test'
import assert from 'node:assert/strict'
import {identify,pack,restore,restoreLocal} from '../src/reuse.ts'
import {attach} from '../src/Guide.tsx'
const url='https://github.com/example/example/issues/8'
const seed=()=>({url,title:'test',kind:'issues',repository:'example/example',number:'8',
  publicSource:true,captured:new Date(0).toISOString(),partial:false,posts:Array.from({length:213},(_,i)=>{
    const id=i+1,own='This text is specific to comment '+id+'.'
    return {id,position:id,anchor:(id===1?'issue-':'issuecomment-')+(10000+id),author:'example',time:'',own,text:own,quotes:id===151?[150]:[]}
  })})

import {batchesFor} from '../src/batches.ts'
import {modelRequest} from '../helper/engine.mjs'
import {auditRequest} from '../helper/audit.mjs'
import {makePacket} from '../src/quality.ts'
async function prepared(t){
 const index=await identify(t)
 const notes=Object.fromEntries(t.posts.map(p=>[p.id,{id:p.id,target:p.id===1?0:1,relation:p.id===1?'未判定':'补充',evidence:p.own,model:'example',truncated:false}]))
 notes[151].target=150
 notes[152].target=150
 const saved=pack({...t,whole:true},index,notes)
 return {index,saved,data:{url:t.url,version:2,items:saved.items}}
}
test('public whole-thread lookup preserves explicit quotes and never doubles the same target',async()=>{
 const t=seed(),{index,data,saved}=await prepared(t)
 assert.throws(()=>restore(index,saved,true))
 assert.equal(Object.keys(restoreLocal(index,saved)).length,213)
 const guide=attach(t,index,data)
 assert.equal(Object.keys(guide.notes).length,211)
 assert.equal(guide.notes[151],undefined)
 assert.equal(guide.notes[152].target,150)
 assert.throws(()=>attach(t,index,{...data,url:url+'9'}))
})
test('edits invalidate both endpoints and insertions never inherit the old position',async()=>{
 const t=seed(),{data}=await prepared(t)
 t.posts[149].text='Changed'
 const next=attach(t,await identify(t),data)
 assert.equal(next.notes[150],undefined)
 assert.equal(next.notes[152],undefined)
 const z=seed()
 z.posts.unshift({...z.posts[0],anchor:'issue-999',text:'New root',own:'New root'})
 z.posts=z.posts.map((p,i)=>({...p,id:i+1,position:i+1,quotes:p.quotes.map(n=>n+1)}))
 const shifted=attach(z,await identify(z),data)
 assert.equal(shifted.notes[1],undefined)
 assert.equal(shifted.notes[153].target,151)
})
test('matching a mixed-case repository and its normalized index does not mix websites',async()=>{
 const t=seed()
 t.url='https://github.com/Microsoft/TypeScript/issues/19573'
 const {index,data}=await prepared(t)
 assert.equal(attach(t,index,data).notes[152].target,150)
 assert.throws(()=>attach(t,{...index,url:'https://other.org/'},data))
 data.items[151].line=999
 assert.equal(attach(t,index,data).notes[152],undefined)
})
test('whole-thread audit and model batches retain original numbers but stay small',()=>{
 const t=seed()
 for(let i=214;i<=1000;i++)t.posts.push({...t.posts[0],id:i,position:i,anchor:'issuecomment-'+i})
 assert.equal(makePacket(t,'').samples.at(-1).id,1000)
 auditRequest(makePacket(t,''))
 const {batches}=batchesFor(t)
 assert.equal(batches.at(-1).posts.at(-1).id,1000)
 for(const b of batches){assert(b.posts.length<=8);modelRequest(b)}
 assert.throws(()=>modelRequest({...batches[0],posts:[{...batches[0].posts[0],id:1001}]}))
})

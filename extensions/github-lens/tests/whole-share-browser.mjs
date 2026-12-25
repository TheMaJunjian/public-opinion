import {isolatedHelper} from './isolated-helper.mjs'
// End-to-end. Default: no external network. Explicit GONGLUN_LIVE_TEST=1
// uses the authorized operator and removes the synthetic graph in finally.
// Both modes use real browsers, the extension, the publishing helper and server.
// The GitHub document and model answers in this test are deterministic fixtures.
import {chromium} from 'playwright-core'
import {mkdtempSync,readFileSync,writeFileSync,rmSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {randomBytes,randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import {addon,flags,findTestChrome} from '../preview.mjs'
import {buildServer,port} from '../helper/server.mjs'
import {linkChannel} from '../helper/link-channel.mjs'
import {buildChannel} from '../helper/channel-server.mjs'
import {privateWriter} from '../helper/writer-key.mjs'
import {pageKey,validRows,hash} from '../helper/graph.mjs'

const live=process.env.GONGLUN_LIVE_TEST==='1'
const root=mkdtempSync(join(tmpdir(),'gl-roundtrip-'))
const operator=live?await privateWriter():{channel:{origin:'http://127.0.0.1:18948',scope:'public'},token:randomBytes(32).toString('hex')}
assert(operator?.token&&operator.channel.scope==='public')
const {channel,token}=operator
if(live)assert.equal(channel.origin,process.env.GONGLUN_LIVE_ORIGIN)
const output=process.env.GONGLUN_TEST_REPORT
const local=live?null:buildChannel({root:join(root,'directory'),token,ttl:0})
const n=Number(process.env.GL_TEST_COUNT||213)
assert(n>=170&&n<=1000)
const slug='sample-'+randomUUID().slice(0,12)
const repo=slug+'/example',url='https://github.com/'+repo+'/issues/872'
const key=await pageKey(url)
const endpoint=channel.origin+'/v1/'+key+'.json'
const extend=live&&n<1000&&process.env.GL_TEST_EXTEND==='1'
const info={live,posts:n,directory:channel.origin,syntheticKey:key,audits:0,modelBatches:0,writerOps:[],readerOps:[],unexpected:[]}
function report(){if(output)writeFileSync(output,JSON.stringify(info,null,2))}
const body=id=>'This is the unmodified statement from synthetic author number '+id+'.'
const one=(id,change=false)=>'<div class="js-comment" id="'+(id===1?'issue-':'issuecomment-')+id+'"><a href="/speaker">speaker</a><div class="markdown-body">'+
 (id===168?'<blockquote>'+body(13)+'</blockquote>':'')+'<p>'+(change&&id===13?'Edited sentence from author thirteen.':body(id))+'</p></div></div>'
let slowPaging=false
const make=(fold,change=false,append=false)=>{
 const late=slowPaging,manual=late&&process.env.GL_TEST_STALL==='1'
 slowPaging=false
 const rows=Array.from({length:n+Number(append)},(_,i)=>one(i+1,change))
 const gap='<div data-testid="issue-timeline-load-more-container-top"><button type="button" data-testid="issue-timeline-load-more-top">Load more</button></div>'
 return '<!DOCTYPE html><meta charset="utf-8"><meta name="octolytics-dimension-repository_public" content="true"><meta name="octolytics-dimension-repository_nwo" content="'+repo+'"><h1>A synthetic long thread #872</h1>'+
   (fold?rows.slice(0,19).join('')+(late?'<div id="pending"></div>':gap)+rows.slice(-3).join('')+
    '<script>'+ (late?(manual?'document.addEventListener("show-pages",()=>{':'setTimeout(()=>{')+
       'document.getElementById("pending").outerHTML='+JSON.stringify(gap)+';':'')+
    'document.querySelector("button").onclick=function(){this.parentNode.outerHTML='+JSON.stringify(rows.slice(19,-3).join(''))+'}'+
    (late?manual?'},{once:true})':'},5200)':'')+'</script>':rows.join(''))
}
const calls=[]
const mock=async ({batch,provider})=>{
 assert.equal(provider,process.env.GL_TEST_API?'openai':'local')
 info.modelBatches++
 return {time:1,usage:{input:4,output:2},errors:[],records:batch.posts.map(p=>{
  calls.push(p.id)
  const target=p.id===1?0:p.id===168?13:p.id===151?150:1
  return {id:p.id,target,relation:target===0?'未判定':target===1?(p.id%2?'支持':'质疑'):'回答',evidence:p.lines[0]}
 })}
}
const check=async()=>({online:true,configured:true,apiModel:'test-fixture',models:['fixture'],captureAudit:true,relationsOnly:true})
const review=async ({packet})=>{
 info.audits++
 return {time:1,usage:{},verdict:{topic:'none',...Object.fromEntries(packet.samples.map(p=>['m'+p.id,'post']))}}
}
const exerciseRetry=process.env.GL_TEST_RETRY==='1'
let rejectFirst=live&&exerciseRetry
let interruptLookup=process.env.GL_TEST_TRANSPORT==='1'
// Neither the contributor nor the reader has a publisher secret in public mode.
// Only the fixture cleanup below uses the operator to retract the synthetic key.
const publisher=live?null:{...operator,token:exerciseRetry?'A'.repeat(64):token}
const helper=buildServer(mock,check,publisher,review)
const listen=(s,p)=>new Promise((yes,no)=>s.once('error',no).listen(p,'127.0.0.1',yes))
const close=async s=>{if(s?.listening)await new Promise(done=>{s.close(done);s.closeAllConnections()})}
const openContexts=new Set()
const directory=process.env.GONGLUN_ADDON||join(root,'author')
const reader=process.env.GONGLUN_READER||join(root,'reader')
if(!process.env.GONGLUN_ADDON)linkChannel(addon,directory,channel)
if(!process.env.GONGLUN_READER)linkChannel(resolve('dist-reader'),reader,channel)
for(const dir of [directory,reader]){
 assert.deepEqual(JSON.parse(readFileSync(join(dir,'channel.json'))),channel)
 assert(!readFileSync(join(dir,'background.js'),'utf8').includes(token))
}
info.publicWrites=[]
const b=(f,name)=>f.getByRole('button',{name,exact:true}).first()
const graph=f=>f.locator('[data-jump-canvas] .themed-message').first().waitFor({timeout:60000})
async function exported(f){
 const down=f.page().waitForEvent('download')
 await b(f,'下载阅览文件').click()
 const download=await down
 const file=JSON.parse(readFileSync(await download.path(),'utf8'))
 await download.delete()
 return file
}
const edges=data=>data.relations.map(r=>[r.sourceMessageId,r.targetRefs[0].reference.messageId,r.relationType])
let edited=false,appended=false
async function launch(dir,role){
 const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/KEY|PASS|SECRET|TOKEN/.test(k)))
 const ctx=await chromium.launchPersistentContext('',{headless:true,env,locale:'zh-CN',
  executablePath:findTestChrome(),acceptDownloads:true,ignoreDefaultArgs:['--disable-extensions'],
  args:flags(dir),viewport:{width:1560,height:980}})
 openContexts.add(ctx)
 ctx.setDefaultTimeout(28000)
 const p=ctx.pages()[0]
 ctx.on('request',req=>{
   if(req.url().startsWith(channel.origin+'/v1/contribute/')){
     const body=req.postData()
     assert.equal(role,'writer')
     assert.equal(req.method(),'POST')
     assert(!req.headers().authorization&&!req.headers().cookie)
     assert(validRows(JSON.parse(body)))
     info.publicWrites.push({rows:JSON.parse(body).length,operatorKey:false})
   }
 })
 p.on('pageerror',e=>info.unexpected.push(e.message.slice(0,95)))
 await ctx.route('**/*',r=>{
   const a=r.request().url().split('#')[0]
   if(interruptLookup&&role==='reader'&&a===channel.origin+'/v1/list.json'){
     interruptLookup=false
     info.interruptedRead=true
     return r.abort('failed')
   }
   if(a===url)return r.fulfill({contentType:'text/html; charset=utf-8',body:make(role==='reader',edited,appended)})
   if(rejectFirst&&a.startsWith(channel.origin+'/v1/contribute/')){
     rejectFirst=false
     return r.fulfill({status:503,body:''})
   }
   if(a.startsWith('chrome-extension:')||a.startsWith(channel.origin+'/'))return r.continue()
   if(a.startsWith('http://127.0.0.1:18947/')){
     info[role+'Ops'].push(new URL(a).pathname)
     if(role==='writer')return isolatedHelper(r,helper)
   }
   if(role==='writer'&&a.startsWith('https://api.github.com/repos/'+repo+'/issues/872/comments?per_page=1')){
     return r.fulfill({status:200,headers:{link:'<'+a+'&page='+(n-1+Number(appended))+'>; rel="last"'}})
   }
   info.unexpected.push(new URL(a).host)
   return r.abort()
 })
 return p
}
const frame=p=>p.waitForEvent('framenavigated',{predicate:f=>f.url().startsWith('chrome-extension:')})
async function grant(p,share=false){
 await p.goto(url,{waitUntil:'domcontentloaded'})
 await p.locator('[data-gonglun-lens]').waitFor({state:'attached'})
 const ready=frame(p)
 await p.mouse.click(1506,937)
 const f=await ready
 await b(f,share?'开启查询并在整理后自动共享':'同意并开启查询').click()
 return f
}
async function automatic(p){
 await p.goto('about:blank')
 const ready=frame(p)
 await p.goto(url,{waitUntil:'domcontentloaded'})
 const f=await ready
 await graph(f)
 return f
}
let active,remoteWritten=false
try{
 if(local)await listen(local,18948)
 await listen(helper,0)
 assert.equal((await fetch(endpoint,{redirect:'error'})).status,404)
 report()
 const owner=await launch(directory,'writer')
 const a=active=await grant(owner,live)
 await b(a,'关闭目录查询').waitFor()
 await b(a,'用模型整理整帖').click()
 if(process.env.GL_TEST_API){
   await b(a,'云端 · OpenAI').click()
   await a.getByRole('checkbox',{name:/确认这次发送范围/}).check()
 }
 const share=a.getByRole('checkbox',{name:/共享本次关系/})
 if(live){
   await a.locator('label:has-text("共享本次关系") input:checked').waitFor()
   assert(await share.isChecked())
   const remembered=a.getByRole('checkbox',{name:/默认勾选共享/})
   assert(await remembered.isChecked())
   await share.uncheck()
   assert(await remembered.isChecked())
   await b(a,'刷新模型').click()
   await b(a,(process.env.GL_TEST_API?'发送并整理 ':'本地整理 ')+n+' 条').waitFor()
   assert(!await share.isChecked())
   assert(await remembered.isChecked())
   await share.check()
   info.independentShareChoice=true
 }else{
   await share.check()
   await a.getByRole('checkbox',{name:/默认勾选共享/}).check()
 }
 await b(a,(process.env.GL_TEST_API?'发送并整理 ':'本地整理 ')+n+' 条').click()
 remoteWritten=true
 await graph(a)
 const written=await exported(a)
 info.writerMessage=await a.locator('.gl-meta').first().textContent()
 if(exerciseRetry){
   assert.match(info.writerMessage,/共享未确认/)
   assert.equal((await fetch(endpoint)).status,404)
   if(live)await close(helper)
   else publisher.token=token
   await a.locator('.gl-options summary').click()
   await b(a,'← 生成页').click()
   await b(a,'共享本机已整理的 '+n+' 条').click()
   await b(a,'确认有权共享并发布').click()
   await a.getByText('已共享 '+n+' 条经核验的本机记录 · 未调用模型',{exact:true}).waitFor()
   info.retriedWithoutModel=true
 }else assert.match(info.writerMessage,/关系已共享/)
 assert.deepEqual(calls,Array.from({length:n},(_,i)=>i+1))
 assert.equal(info.audits,1)
 assert.equal(info.writerOps.filter(x=>x==='/publish').length,live?0:exerciseRetry?2:1)
 if(live)assert.deepEqual(info.publicWrites,Array.from({length:exerciseRetry?2:1},()=>({rows:n,operatorKey:false})))
 active=null
 await owner.context().close()
 openContexts.delete(owner.context())
 await close(helper)
 info.helperStopped=!helper.listening
 const response=await fetch(endpoint,{redirect:'error'})
 assert.equal(response.status,200)
 const wire=await response.text()
 info.bytes=Buffer.byteLength(wire)
 assert(!/speaker|synthetic|https|Author|GitHub|fixture|statement|note|model/.test(wire))
 const rows=JSON.parse(wire)
 assert(validRows(rows));assert.equal(rows.length,n)
 info.directoryRows=rows.length
 report()
 const fresh=await launch(reader,'reader')
 // A new installation with no saved per-page state opts in once, then the
 // actual test opens a normal, untagged URL without touching extension UI.
 const first=active=await grant(fresh)
 await graph(first)
 if(process.env.GL_TEST_TRANSPORT==='1')assert.equal(info.interruptedRead,true)
 // An issue can render its top and bottom before the paging control.
 // The stored length is a hint to wait, never a source for missing text.
 slowPaging=!live||process.env.GL_TEST_LATE==='1'
 info.latePaging=slowPaging
 const f=active=await automatic(fresh)
 if(info.latePaging&&process.env.GL_TEST_STALL==='1'){
   assert.equal((await exported(f)).messages.filter(m=>m.kind==='TEXT').length,22)
   await fresh.evaluate(()=>document.dispatchEvent(new Event('show-pages')))
   await f.locator('.gl-options summary').click()
   await b(f,'继续补读原帖').click()
   await f.locator('.gl-capture-caption').filter({hasText:'原文 '+n+' 条'}).waitFor()
   await graph(f)
   info.resumedFromPartial=true
 }
 info.readerMessage=await f.locator('.gl-meta').first().textContent()
 const read=await exported(f)
 const texts=read.messages.filter(m=>m.kind==='TEXT')
 assert.equal(texts.length,n)
 assert.equal(texts.at(-1).parts[0].text,body(n))
 assert.equal(read.format,'gonglun-view-3')
 assert.deepEqual(edges(read),edges(written))
 assert.deepEqual(read.relations.map(r=>r.id),written.relations.map(r=>r.id))
 const edgeList=edges(read)
 assert(edgeList.some(([s,t,k])=>s==='gh:ic168'&&t==='gh:ic13'&&k==='REFERENCE'))
 assert(edgeList.some(([s,t,k])=>s==='gh:ic151'&&t==='gh:ic150'&&k==='REFERENCE'))
 info.sameGraph=true
 info.relations=read.relations.length
 info.cardCount=texts.length
 info.summaries=await f.locator('[data-discussion-summary-label]').evaluateAll(all=>all.map(el=>el.title))
 assert.equal(info.summaries.length,1)
 assert.equal(await f.locator('[data-discussion-summary-edge]').count(),1)
 assert(info.summaries[0].includes('汇总回复：'+(n-3)+'条关系'))
 await b(f,'切换为消息表').click()
 await b(f,'切换为消息图').click()
 await graph(f)
 info.views=true
 // A 0.4 reader is still allowed in the live compatibility test.
 if(!live||await b(f,'搜索文字').count()){
   const group='button[data-discussion-group][data-discussion-branch-type=reply]'
   const collapsed=group+'[aria-expanded="false"]'
   await f.locator(group).first().click()
   await f.locator(collapsed).first().waitFor()
   await f.page().waitForTimeout(600)
   assert.equal(await b(f,'重试保存布局').count(),0)
   const reopened=active=await automatic(fresh)
   await reopened.locator(collapsed).first().waitFor()
   await fresh.keyboard.press('Control+f')
   const search=reopened.getByRole('searchbox',{name:'搜索当前讨论'})
   await search.fill('author number 101.')
   await reopened.locator('.message-find-hit').first().waitFor()
   assert.equal(await reopened.locator('.message-find-hit').count(),1)
   await search.press('Enter')
   await reopened.waitForFunction(()=>!!CSS.highlights?.get('gonglun-message-find')?.size&&
     !!document.querySelector('.themed-message[data-msgid="gh:ic101"]'))
   assert.equal(await reopened.locator(collapsed).count(),0)
   await search.press('Escape')
   assert.equal(await b(reopened,'重试保存布局').count(),0)
   info.layoutAndSearch=true
 }
 edited=true;appended=true
 const changed=active=await automatic(fresh)
 const refreshed=await exported(changed)
 info.afterEdit=await changed.locator('.gl-meta').first().textContent()
 assert.equal(refreshed.messages.filter(m=>m.kind==='TEXT').length,n+1)
 assert(!edges(refreshed).some(([s,t])=>s==='gh:ic13'||t==='gh:ic13'))
 assert(edges(refreshed).some(([s,t])=>s==='gh:ic151'&&t==='gh:ic150'))
 info.incremental=true
 assert.deepEqual(info.readerOps,[])
 assert.equal(info.audits,1)
 if(extend){
   // A second person with an empty browser profile, a fresh helper and no key
   // visits the updated page. Only the new message goes through their model.
   edited=false
   await listen(helper,0)
   const second=await launch(directory,'writer')
   const extendFrame=active=await grant(second,true)
   await graph(extendFrame)
   const original=await exported(extendFrame)
   assert.equal(original.messages.filter(m=>m.kind==='TEXT').length,n+1)
   assert.equal(original.relations.length,n-1)
   await extendFrame.locator('.gl-options summary').click()
   await b(extendFrame,'← 生成页').click()
   await b(extendFrame,'用模型整理 1 条').click()
   await extendFrame.locator('label:has-text("共享本次关系") input:checked').waitFor()
   if(process.env.GL_TEST_API){
     await b(extendFrame,'云端 · OpenAI').click()
     await extendFrame.getByRole('checkbox',{name:/确认这次发送范围/}).check()
   }
   await b(extendFrame,(process.env.GL_TEST_API?'发送并整理 ':'本地整理 ')+'1 条').click()
   await graph(extendFrame)
   info.secondMessage=await extendFrame.locator('.gl-meta').first().textContent()
   assert.match(info.secondMessage,/关系已共享/)
   info.secondModels=calls.slice(n)
   assert.deepEqual(info.secondModels,[n+1])
   assert.deepEqual(info.publicWrites,[{rows:n,operatorKey:false},{rows:n+1,operatorKey:false}])
   assert(!info.writerOps.includes('/publish'))
   await second.context().close();openContexts.delete(second.context())
   await close(helper)
   const latest=active=await automatic(fresh)
   const final=await exported(latest)
   assert.equal(final.messages.filter(m=>m.kind==='TEXT').length,n+1)
   assert.deepEqual(edges(final).slice(0,n-1),edges(written))
   assert.equal(final.relations.length,n)
   assert.deepEqual(info.readerOps,[])
   info.appendedByAnother=true
 }
 assert.deepEqual(info.unexpected,[])
 info.pass=true
}catch(e){
 info.pass=false
 info.problem=e.message.slice(0,800)
 if(active){
  try{info.page=(await active.locator('body').innerText({timeout:3000})).slice(0,350)}catch{}
 }
 console.log('FAIL',info.problem,info.page,info.writerMessage)
 process.exitCode=1
}finally{
 for(const ctx of openContexts)await ctx.close().catch(()=>{})
 await close(helper)
 try{
   if(remoteWritten){
    const current=await fetch(endpoint,{redirect:'error'})
    if(current.ok){
      const raw=await current.text()
      const etag='"'+await hash(raw)+'"'
      assert.equal(current.headers.get('ETag')?.replace(/^W\//,''),etag)
      const removed=await fetch(endpoint,{method:'DELETE',redirect:'error',headers:{Authorization:'Bearer '+token,'If-Match':etag}})
      assert.equal(removed.status,204)
    }
    info.afterRemoval=(await fetch(endpoint,{redirect:'error'})).status
    assert.equal(info.afterRemoval,404)
   }
 }finally{
   report()
   await close(local)
   if(existsSync(root))rmSync(root,{recursive:true,force:true,maxRetries:3})
 }
}
if(info.pass)console.log('Shared long thread:',info.cardCount,'posts,',info.relations,'relations,',info.summaries,', reader model/helper calls:',info.readerOps.length,', deleted:',info.afterRemoval)

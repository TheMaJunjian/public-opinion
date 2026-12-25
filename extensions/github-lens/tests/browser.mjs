// Integration test. A synthetic GitHub page, a mock provider and a throwaway
// browser profile make the test independent of logins, API keys and network.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {findTestChrome,flags,addon} from '../preview.mjs'

const release=process.env.GONGLUN_RELEASE
const preview=release?await import(pathToFileURL(join(resolve(release),'preview.mjs')).href):null
const dir=preview?.addon||process.env.GONGLUN_ADDON||addon
const exe=process.env.CHROME_FOR_TESTING||preview?.findTestChrome()||findTestChrome()
assert(exe,'Set CHROME_FOR_TESTING to a Chrome for Testing executable.')
const env={...process.env}
delete env.OPENAI_API_KEY
const browser=await chromium.launchPersistentContext('',{
  executablePath:exe,headless:true,env,acceptDownloads:true,locale:'zh-CN',
  ignoreDefaultArgs:['--disable-extensions'],args:(preview?.flags??flags)(dir),viewport:{width:1600,height:1000}
})
const address='https://github.com/example/repo/discussions/10'
const fixture='<h1>Testing the reader #10</h1>'+
  '<div id="discussion-100" class="js-comment"><a href="/ana">ana</a><div class="markdown-body">Keep the original text alongside the decision.</div></div>'+
  '<div id="discussioncomment-101" class="js-comment"><a href="/bob">bob</a><div class="markdown-body">Where is the source for this?</div>'+
  '<div id="discussioncomment-102" class="js-comment"><a href="/chen">chen</a><div class="markdown-body"><blockquote>Keep the original text alongside the decision.</blockquote>'+
  '<p>That is a direct quotation.</p></div></div></div>'
const calls=[],unexpected=[],errors=[]
let releaseFirst
const first=new Promise(resolve=>{releaseFirst=resolve})
await browser.route('**/*',async route=>{
  const req=route.request(),url=req.url()
  if(url===address&&req.method()==='GET')return route.fulfill({contentType:'text/html; charset=utf-8',body:fixture})
  if(url.startsWith('chrome-extension:'))return route.continue()
  if(url==='http://127.0.0.1:18947/status')return route.fulfill({json:{
    models:['fixture-local'],online:true,captureAudit:true,relationsOnly:true,busy:false,configured:true,apiModel:'fixture'
  }})
  if(url==='http://127.0.0.1:18947/audit'){
    const input=req.postDataJSON()
    assert.equal(input.provider,'local')
    assert.equal(input.packet.samples.length,3)
    return route.fulfill({json:{verdict:{topic:'none',m1:'post',m2:'post',m3:'post'},time:8,usage:{input:5,output:5}}})
  }
  if(url==='http://127.0.0.1:18947/analyze'){
    const input=req.postDataJSON()
    calls.push(input.provider)
    if(input.provider!=='local')return route.abort()
    await first
    return route.fulfill({json:{time:15,usage:{input:10,output:10},errors:[],records:input.batch.posts.map(
      p=>({id:p.id,summary:'本地测试摘要'+p.id,evidence:p.lines[0],relation:'未判定',target:0}))}})
  }
  if(/^https?:/.test(url))unexpected.push(req.method()+' '+url)
  return route.abort()
})
browser.setDefaultTimeout(9000)
const button=(f,name)=>f.getByRole('button',{name,exact:true}).first()
async function launch(page){
  page.on('pageerror',err=>errors.push(err.message))
  await page.goto(address,{waitUntil:'domcontentloaded'})
  await page.waitForSelector('[data-gonglun-lens]',{state:'attached'})
  return open(page)
}
async function open(page){
  const ready=page.waitForEvent('framenavigated',{predicate:f=>f.url().startsWith('chrome-extension:')})
  await page.mouse.click(1545,958)
  const f=await ready
  await button(f,'按原文打开').waitFor()
  assert.match(f.url(),/^chrome-extension:\/\/nkfihmkldbneheikmobgleihefdaclpo\//)
  return f
}
async function exportFile(f){
  const pending=f.page().waitForEvent('download')
  await button(f,'下载阅览文件').click()
  const file=await pending
  const data=JSON.parse(await readFile(await file.path(),'utf8'))
  assert.equal(data.format,'gonglun-view-3')
  assert.equal(data.formatVersion,5)
  return data
}
async function settle(f){
  await f.locator('[data-jump-canvas] .themed-message').first().waitFor()
  await f.locator('[data-workbench-progress-active=true]').first().waitFor({state:'hidden'})
}
async function prepare(f){
  await button(f,'用模型整理 3 条').click()
  await button(f,'本地整理 3 条').waitFor()
}
try{
  const f=await launch(browser.pages()[0])
  await button(f,'按原文打开').click()
  await settle(f)
  const raw=await exportFile(f)
  assert.equal(raw.messages.filter(m=>m.kind==='TEXT').length,3)
  assert.equal(raw.relations.filter(r=>r.relationType==='REPLY').length,1)
  assert.equal(raw.relations.filter(r=>r.payload?.label==='原文引用').length,1)
  await button(f,'切换为消息表').click()
  await f.locator('[data-virtual-message-list] [data-github-source]').first().waitFor()
  await f.locator('[data-workbench-progress-active=true]').first().waitFor({state:'hidden'})
  const composer=f.getByPlaceholder(/输入一条新文本消息/)
  await composer.click()
  await composer.fill('只写入本机工作稿')
  await button(f,'发送').click()
  await f.locator('.gl-meta').filter({hasText:'工作稿已保存'}).waitFor({state:'attached'})
  await f.locator('.gl-options summary').click();await button(f,'← 生成页').click()
  await button(f,'打开工作稿').click()
  await f.locator('[data-workbench-view-toolbar]').waitFor().catch(async error=>{
    console.error((await f.locator('body').innerText()).slice(0,960),errors,unexpected)
    throw error
  })
  const draft=await exportFile(f)
  assert.equal(draft.messages.length,raw.messages.length+1)
  assert.match(JSON.stringify(draft),/只写入本机工作稿/)
  // Regression for lost pointer-down events during iframe resizing.
  const viewport=await f.evaluate(()=>[innerWidth,innerHeight])
  for(let turn=0;turn<6;turn++){
    await f.locator('.gl-options summary').click();await button(f,'← 生成页').click()
    await button(f,'打开工作稿').waitFor()
    assert.deepEqual(await f.evaluate(()=>[innerWidth,innerHeight]),viewport)
    await button(f,'打开工作稿').click()
    await f.locator('[data-workbench-view-toolbar]').waitFor()
  }
  await f.locator('.gl-options summary').click();await button(f,'← 生成页').click()
  assert.deepEqual(calls,[])
  console.log('OK  Native graph, list, quotes, download, local edit and resume')
  const other=await launch(await browser.newPage())
  await prepare(other)
  await button(other,'云端 · OpenAI').click()
  assert(await button(other,'发送并整理 3 条').isDisabled())
  await button(other,'本地 · Ollama').click()
  await prepare(f)
  const waiting=f.page().waitForRequest(r=>r.url().endsWith(':18947/analyze'))
  await button(f,'本地整理 3 条').click()
  await waiting
  await button(other,'本地整理 3 条').click()
  await other.getByText(/另一个窗口正在整理本页/).waitFor()
  await prepare(other)
  releaseFirst()
  await settle(f)
  await button(other,'本地整理 3 条').click()
  await other.getByText(/其他窗口已更新 3 条/).waitFor()
  assert.deepEqual(calls,['local'])
  await button(other,'复用 3 条并打开').click()
  await settle(other)
  const notes=await exportFile(other)
  assert(!JSON.stringify(notes).includes('本地测试摘要'))
  assert(JSON.stringify(notes).includes('That is a direct quotation.'))
  await other.locator('[data-github-source="discussioncomment-102"]').first().click()
  await other.page().waitForFunction(()=>CSS.highlights.has('gonglun-lens-source'))
  assert.deepEqual(errors,[])
  assert.deepEqual(unexpected,[])
  console.log('OK  Preview consent, one local call across tabs, reuse and exact source highlight')

  // Do not let the model's per-request limits drop the rest of a long page.
  const big=await browser.newPage()
  const location='https://github.com/example/repo/discussions/11'
  const source=i=>('Segment '+i+' '+'Body for a synthetic sizing test. '.repeat(122)).slice(0,3899)+'.'
  const html='<h1>Testing sections #11</h1>'+Array.from({length:151},(_,i)=>
    '<div id="'+(i===0?'discussion-':'discussioncomment-')+(i+300)+'" class="js-comment">'+
    '<a href="/ana">ana</a><div class="markdown-body">'+source(i)+'</div></div>').join('')
  await big.route(location,route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}))
  big.on('pageerror',error=>errors.push(error.message))
  await big.goto(location,{waitUntil:'domcontentloaded'})
  await big.waitForSelector('[data-gonglun-lens]',{state:'attached'})
  const section=await open(big)
  const number=n=>section.getByText(new RegExp('第 '+n+' 段.*发言'))
  await number(1).waitFor()
  await button(section,'按原文打开').click()
  await settle(section)
  const firstDoc=await exportFile(section)
  const posts=firstDoc.messages.filter(m=>m.kind==='TEXT')
  assert.equal(posts.length,150)
  for(const [i,m] of posts.entries())assert.equal(m.parts[0].text,source(i))
  await section.locator('.gl-options summary').click();await button(section,'← 生成页').click()
  await button(section,'下一段').click()
  await number(2).waitFor()
  await button(section,'用模型整理 1 条').waitFor()
  assert(await button(section,'下一段').isDisabled())
  await button(section,'按原文打开').click()
  await settle(section)
  const lastDoc=await exportFile(section)
  const last=lastDoc.messages.filter(m=>m.kind==='TEXT')
  assert.equal(last.length,2)
  assert.equal(last[0].parts[0].text,source(0))
  assert.equal(last[1].parts[0].text,source(150))
  await section.locator('.gl-options summary').click();await button(section,'← 生成页').click()
  await button(section,'上一段').click()
  await number(1).waitFor()
  assert.deepEqual(calls,['local'])
  assert.deepEqual(errors,[])
  assert.deepEqual(unexpected,[])
  console.log('OK  Two sections, 151 posts, 588900 characters, round trip without model calls')
}finally{
  releaseFirst()
  await browser.close()
}

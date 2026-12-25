// Exercise a real Chrome extension and file handles inside an isolated profile.
// Only the privileged picker is replaced, with an origin-private handle.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {chromium} from 'playwright-core'
import {findTestChrome,flags} from '../preview.mjs'

const dir=resolve(process.env.GONGLUN_ADDON||'dist')
const docs=process.env.GONGLUN_SAMPLES
const initial=docs?join(docs,'讨论.json'):resolve('src/example.json')
const more=docs?join(docs,'更新.jsonl'):resolve('examples/更新.jsonl')
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/KEY|TOKEN|PASS/i.test(key)))
const c=await chromium.launchPersistentContext('',{
  headless:true,env,executablePath:process.env.CHROME_FOR_TESTING||findTestChrome(),
  ignoreDefaultArgs:['--disable-extensions'],args:flags(dir),
  viewport:{width:1510,height:960},locale:'zh-CN',acceptDownloads:true
})
c.setDefaultTimeout(12000)
const errors=[],traffic=[]
c.on('weberror',e=>errors.push(e.error().message))
await c.route('**/*',r=>{
  if(!/^https?:/.test(r.request().url()))return r.continue()
  traffic.push(r.request().url())
  return r.abort()
})
const p=c.pages()[0]
const button=name=>p.getByRole('button',{name,exact:true}).first()
const ready=()=>p.locator('[data-workbench-view-toolbar]').first().waitFor()
const download=async()=>{
  const [file]=await Promise.all([p.waitForEvent('download'),button('下载阅览文件').click()])
  return JSON.parse(await readFile(await file.path(),'utf8'))
}
const texts=data=>data.messages.filter(m=>m.kind==='TEXT')
const merge=p.getByLabel('合并通用消息文件')
const upload=p.getByLabel('打开讨论文件')
const insert=(source,name='source.json')=>({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(source))})
const history=async()=>{
  await button('本机工作稿').click()
  await button('打开文件').click()
}
const writer=(text,replace=false)=>p.evaluate(async({text,replace})=>{
  const file=await window.showOpenFilePicker().then(list=>list[0])
  const out=await file.createWritable({keepExistingData:!replace})
  if(!replace)await out.seek((await file.getFile()).size)
  await out.write(text)
  await out.close()
},{text,replace})
try {
  await p.addInitScript(()=>{
    window.showOpenFilePicker=async()=>[await (await navigator.storage.getDirectory()).getFileHandle('feed.jsonl',{create:true})]
  })
  const sw=c.serviceWorkers()[0]||await c.waitForEvent('serviceworker')
  await p.goto(new URL('studio.html',sw.url()).href)
  await button('打开文件').click()
  await upload.setInputFiles(insert({source:'x',messages:[{id:'a'}]}))
  await p.getByRole('alert').filter({hasText:/正文/}).waitFor()
  await upload.setInputFiles(initial)
  await ready()
  const base=await download()
  assert.equal(texts(base).length,4)
  assert.equal(base.relations.length,4)
  await button('消息来源').click()
  await merge.setInputFiles(more)
  await p.getByText(/新增 2 条发言.*补入 3 条关系/).waitFor()
  await merge.setInputFiles(more)
  await p.getByText(/新增 0 条发言.*已有 2 条/).waitFor()
  await merge.setInputFiles(insert({source:'example:cache-77',messages:[{id:2,text:'被改动的原文'}]}))
  await p.getByText(/1 条已变更，保留工作稿原文/).waitFor()
  await button('回到讨论').click()
  const mixed=await download()
  assert.equal(texts(mixed).length,6)
  assert.equal(mixed.relations.length,7)
  assert.equal(mixed.relations.at(-1).targetRefs[0].messageId,texts(base)[1].id)
  assert.doesNotMatch(JSON.stringify(mixed),/被改动的原文/)
  await history()
  await upload.setInputFiles(insert(mixed,'saved.gonglun.json'))
  await ready()
  assert.deepEqual((await download()).messages.map(x=>x.id),mixed.messages.map(x=>x.id))
  console.log('PASS File chooser, validation, example, update twice, conflict, and native archive round-trip')
  const head={source:'new-platform:room42',id:1,text:'根消息，独立平台'}
  const child={id:2,replyTo:1,text:'这一句等换行后再读'}
  await writer(JSON.stringify(head)+'\n'+JSON.stringify(child),true)
  await button('消息来源').click()
  await button('跟读文件').click()
  await p.getByText(/跟读已新增 1 条/).waitFor()
  await writer('\n')
  await p.getByText(/跟读已新增 2 条/).waitFor()
  await writer(JSON.stringify({id:3,source:'wrong:room',text:'此条不可读'})+'\n')
  await p.getByRole('alert').filter({hasText:/与当前来源不匹配/}).waitFor()
  await button('停止跟读').waitFor({state:'hidden'})
  await button('回到讨论').click()
  const final=await download()
  assert.equal(texts(final).length,8)
  assert.equal(final.relations.length,8)
  assert.equal(final.relations.at(-1).targetRefs[0].messageId,texts(final).at(-2).id)
  assert.notEqual(texts(final)[0].id,texts(final).at(-2).id)
  assert.doesNotMatch(JSON.stringify(final),/此条不可读/)
  await p.reload()
  await ready()
  assert.deepEqual((await download()).messages.map(x=>x.id),final.messages.map(x=>x.id))
  console.log('PASS Real file handle, unfinished JSONL line, append, stop on changed source, and persistent mixed draft')
  assert.deepEqual(errors,[])
  assert.deepEqual(traffic,[])
}catch(e){
  console.error('errors',errors,'traffic',traffic)
  console.log((await p.locator('body').innerText()).slice(-810))
  if(process.env.GV_EVIDENCE)await p.screenshot({path:join(process.env.GV_EVIDENCE,'files-failure.png')})
  throw e
}finally{await c.close()}

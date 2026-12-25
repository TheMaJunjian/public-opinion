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
// A public, non-example Discussion that crosses the old 150-post boundary.
// Mocks only GitHub and the local provider. Uses a real browser and viewer.
const t=browser.pages()[0]
const url='https://github.com/Fictional/Test/discussions/8080'
const page='<meta name="octolytics-dimension-repository_public" content="true"><meta name="octolytics-dimension-repository_nwo" content="Fictional/Test"><h1>Test long thread #8080</h1>'
const body=(n)=>'Exact words of synthetic post '+String(n).padStart(3,'0')+' for a new topic.'
const html=page+Array.from({length:155},(_,p)=>{
  const n=p+1,quote=n===151?'<blockquote>'+body(22)+'</blockquote>':''
  return '<div class="js-comment" id="'+(n===1?'discussion-':'discussioncomment-')+n+'"><a href="/tester">tester</a><div class="markdown-body">'+quote+'<p>'+body(n)+'</p></div></div>'
}).join('')
let asks=0,seen=[],bad=[],errors=[],status=0
await browser.route('**/*',r=>{
  const req=r.request()
  const address=req.url().split('#')[0]
  if(address===url)return r.fulfill({contentType:'text/html; charset=utf-8',body:html})
  if(address.startsWith('chrome-extension:'))return r.continue()
  if(address.startsWith('http://127.0.0.1:18947/')){
    const d=req.postDataJSON()
    if(address.endsWith('/status')){
      status++
      return r.fulfill({json:{online:true,captureAudit:true,relationsOnly:true,models:['test'],configured:false,busy:false}})
    }
    if(d.provider!=='local'){bad.push(address);return r.abort()}
    if(address.endsWith('/audit')){
      asks++
      return r.fulfill({json:{verdict:{topic:'none',...Object.fromEntries(d.packet.samples.map(p=>['m'+p.id,'post']))},time:1,usage:{}}})
    }
    if(address.endsWith('/analyze')){
      const records=d.batch.posts.map(p=>{
        seen.push(p.id)
        const to=p.id===1?0:p.id===151?22:1
        return {id:p.id,evidence:p.lines[0],target:to,relation:to?'补充':'未判定'}
      })
      return r.fulfill({json:{records,time:1,errors:[],usage:{}}})
    }
  }
  bad.push(address);return r.abort()
})
t.on('pageerror',e=>errors.push(e.message))
t.setDefaultTimeout(18000)
async function openThread(){
 const ready=t.waitForEvent('framenavigated',{predicate:f=>f.url().startsWith('chrome-extension:')})
 await t.goto(url+'#gonglun-open',{waitUntil:'domcontentloaded'})
 const f=await ready
 await f.getByRole('button',{name:'按原文打开'}).waitFor()
 return f
}
const button=(f,name)=>f.getByRole('button',{name,exact:true}).first()
async function download(f){
 await f.locator('[data-jump-canvas] .themed-message').first().waitFor()
 const pending=t.waitForEvent('download')
 await button(f,'下载阅览文件').click()
 const z=await pending
 const file=JSON.parse(await readFile(await z.path(),'utf8'))
 await z.delete()
 return file
}
try{
 const f=await openThread()
 assert.equal(asks,0)
 await button(f,'用模型整理整帖').click()
 await button(f,'本地整理 155 条').click()
 const data=await download(f)
 assert.equal(asks,1)
 assert.equal(seen.length,155)
 assert.deepEqual(seen,Array.from({length:155},(_,i)=>i+1))
 const texts=data.messages.filter(m=>m.kind==='TEXT')
 assert.equal(texts.length,155)
 assert.equal(texts.at(-1).parts[0].text,body(155))
 assert.equal(data.relations.filter(r=>r.payload?.label==='原文引用').length,1)
 assert.equal(data.relations.filter(r=>r.relationType==='REPLY'&&r.payload?.note?.startsWith('AI 推断')).length,153)
 assert.equal(data.relations.length,154)
 assert(!JSON.stringify(texts).includes('"summary":'))
 await f.getByText('汇总回复',{exact:true}).first().waitFor({state:'attached'})
 assert.equal(await f.locator('[data-gl-group],[data-gl-line]').count(),0)
 assert.equal(await f.getByRole('button',{name:/跨段引用/}).first().innerText(),'跨段引用 1')
 console.log('OK 155 original posts, 153 model links, one cross-boundary quotation, one audit')
 await t.goto('about:blank')
 const other=await openThread()
 await button(other,'复用 155 条并打开').click()
 const again=await download(other)
 assert.equal(again.relations.length,data.relations.length)
 assert.equal(seen.length,155)
 assert.equal(asks,1)
 assert.equal(status,1)
 assert.deepEqual(bad,[])
 assert.deepEqual(errors,[])
 console.log('OK full local cache recovered without a new model request')
}finally{await browser.close()}

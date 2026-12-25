import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {findTestChrome,flags} from '../preview.mjs'

const dir=resolve(process.env.GONGLUN_READER||'dist-reader')
const manifest=JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8'))
assert.deepEqual(manifest.host_permissions,[])
assert(!/api\.github\.com|127\.0\.0\.1/.test(manifest.content_security_policy.extension_pages))
assert.equal(manifest.content_scripts,undefined)
assert.equal(JSON.parse(readFileSync(join(dir,'channel.json'),'utf8')),null)
assert(!manifest.key)
const env={...process.env}
for(const k in env)if(/KEY|TOKEN|PASS/i.test(k))delete env[k]
const c=await chromium.launchPersistentContext('',{env,headless:true,executablePath:findTestChrome(),
  ignoreDefaultArgs:['--disable-extensions'],args:[...flags(dir),'--enable-unsafe-extension-debugging'],
  viewport:{width:1440,height:900},locale:'zh-CN'})
const gh='https://github.com/example/public/discussions/7',hn='https://news.ycombinator.com/item?id=1'
const body=publicStatus=>'<meta name="octolytics-dimension-repository_public" content="'+publicStatus+'"><meta name="octolytics-dimension-repository_nwo" content="example/public"><h1>阅读测试</h1>'+
  '<div class="js-comment" id="discussion-1"><a href="/a">a</a><div class="markdown-body">默认启用共享目录吗？</div></div>'+
  '<div class="js-comment" id="discussioncomment-2"><a href="/b">b</a><div class="markdown-body">我希望首次打开先征求我的同意。</div>'+
  '<div class="js-comment" id="discussioncomment-3"><a href="/c">c</a><div class="markdown-body">同意。我也希望以后能随时关闭。</div></div></div>'
let visible='true'
const traffic=[]
try{
 const p=c.pages()[0]
 c.setDefaultTimeout(7500)
 await c.route('**/*',r=>{
   const url=r.request().url()
   if(url===gh||url===hn)return r.fulfill({contentType:'text/html; charset=utf-8',body:body(visible)})
   if(url.startsWith('chrome-extension:'))return r.continue()
   traffic.push(url);return r.abort()
 })
 const sw=c.serviceWorkers()[0]||await c.waitForEvent('serviceworker')
 const id=new URL(sw.url()).host
 const control=await c.browser().newBrowserCDPSession()
 const {targetInfos}=await control.send('Target.getTargets',{filter:[{type:'tab'}]})
 assert.equal(targetInfos.length,1)
 const {targetId}=targetInfos[0]
 const trigger=()=>control.send('Extensions.triggerAction',{id,targetId})
 const frames=()=>p.frames().filter(f=>f.url().startsWith('chrome-extension:'))
 await p.goto(gh)
 await p.waitForTimeout(250)
 assert.equal(await p.locator('[data-gonglun-lens]').count(),0)
 const ready=p.waitForEvent('framenavigated',{predicate:f=>f.url().startsWith('chrome-extension:')})
 const [f]=await Promise.all([ready,trigger()])
 const open=f.getByRole('button',{name:'按原文打开'})
 await open.waitFor()
 assert.equal(await f.getByText(/用模型整理|开启查询|自动打开|模型审核|向 GitHub 核对条数/).count(),0)
 await open.click()
 await f.locator('[data-jump-canvas] .themed-message').first().waitFor()
 await f.getByRole('button',{name:'切换为消息表'}).first().click()
 await f.getByRole('button',{name:'切换为消息图'}).first().waitFor()
 for(const [url,status] of [[hn,'true'],[gh,'false'],[gh,'unknown']]){
   visible=status;await p.goto('about:blank');await p.goto(url)
   await trigger();await p.waitForTimeout(450)
   assert.equal(frames().length,0)
 }
 assert.deepEqual(traffic,[])
 console.log('PASS Toolbar-only reader, native graph and list, unsupported/private/unknown pages blocked and no external requests')
}finally{await c.close()}

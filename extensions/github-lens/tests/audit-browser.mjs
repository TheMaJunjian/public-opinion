// No account, live page, helper, model, key or outbound traffic is used.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import {findTestChrome,flags,addon} from '../preview.mjs'
import {auditRequest} from '../helper/audit.mjs'
const dir=process.env.GONGLUN_RELEASE?join(resolve(process.env.GONGLUN_RELEASE),'插件'):addon
const env={...process.env}
for(const key in env)if(/KEY|TOKEN|PASS/i.test(key))delete env[key]
const c=await chromium.launchPersistentContext('',{env,headless:true,executablePath:findTestChrome(),
  ignoreDefaultArgs:['--disable-extensions'],args:[...flags(dir),'--enable-unsafe-extension-debugging'],
  locale:'zh-CN',viewport:{width:1450,height:950}})
const gh='https://github.com/example/repo/'
const api='http://127.0.0.1:18947/'
const p=c.pages()[0]
c.setDefaultTimeout(9500)
const button=(f,name)=>f.getByRole('button',{name,exact:true}).first()
const calls=[],unexpected=[],errors=[]
const meta=(known=true)=>'<meta name="octolytics-dimension-repository_public" content="'+known+'"><meta name="octolytics-dimension-repository_nwo" content="example/repo">'
const h='<h1>是否允许使用 AI 编写代码？</h1>'
const fixture=(more='')=>h+'<h2 id="discussion-comment-count">2 comments · 0 replies</h2>'+
  '<div class="js-comment" id="discussion-1"><a class="author" href="/ana">Ana (ana)</a><div class="markdown-body">允许用代码补全工具时，需要披露到什么程度？'+more+'</div></div>'+
  '<div class="js-comment" id="discussioncomment-2"><a data-testid="avatar-link" href="/bob">Bob Jones (bob)</a><div class="markdown-body">我认为每位提交者都要理解修改后的代码，并承担评审责任。</div></div>'+
  '<div class="js-comment" id="discussioncomment-3"><a data-testid="issue-body-header-author" href="/chen">陈 (chen)</a><div class="markdown-body">如果用它翻译自己的说明，需要一并声明吗？</div></div>'
let html='',mode='ok',onReview,release,seen
const countCalls=[]
await c.route('**/*',async route=>{
  const req=route.request(),url=req.url()
  if(url.startsWith(gh)&&req.isNavigationRequest())return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
  if(url.startsWith('chrome-extension:'))return route.continue()
  if(url.startsWith('https://api.github.com/repos/example/repo/issues/')){
    const id=url.match(/issues\/(\d+)/)?.[1]
    countCalls.push(id+'/'+req.method())
    assert(!req.headers().authorization&&!req.headers().cookie)
    const headers={'Access-Control-Allow-Origin':'*','Access-Control-Expose-Headers':'Link',
      Link:'<https://api.github.com/repositories/999/issues/'+id+'/comments?per_page=1&page=2>; rel="last"'}
    if(id==='12')return route.fulfill({headers,status:429,body:''})
    if(req.method()==='HEAD')return route.fulfill({headers,status:200,body:''})
    assert.equal(req.method(),'GET')
    const one=(n,text)=>({id:n,html_url:gh+'issues/'+id+'#issuecomment-'+n,body_text:text,
      user:{login:'pat'},created_at:'2025-06-01T12:30:00Z'})
    return route.fulfill({headers,json:[one(42,'This existing message should not replace the page.'),one(43,'Recovered from the public comment list.')]})
  }
  if(url===api+'status')return route.fulfill({json:{captureAudit:true,relationsOnly:true,busy:false,online:true,
    models:['fixture-local'],apiModel:'fixture-cloud',configured:true}})
  if(url===api+'audit'){
    const input=req.postDataJSON()
    calls.push(input.provider+'/audit')
    assert.equal(input.auditConfirmed,input.provider==='openai')
    assert(!JSON.stringify(input).includes('example/repo'))
    if(input.provider==='openai')assert.equal(auditRequest(input.packet).input,seen)
    if(onReview){const fn=onReview;onReview=null;await fn()}
    const verdict=Object.fromEntries(input.packet.samples.map(s=>['m'+s.id,'post']))
    verdict.topic=!input.packet.goal?'none':mode==='wrong'?'mismatch':'match'
    if(mode==='ui')verdict.m2='ui'
    if(mode==='malformed')verdict.m99='made-up'
    return route.fulfill({json:{time:30,usage:{input:54,output:10},verdict}}).catch(()=>{})
  }
  if(url===api+'analyze'){
    const input=req.postDataJSON()
    calls.push(input.provider+'/summary')
    assert.equal(input.provider,'local')
    return route.fulfill({json:{time:80,usage:{input:100,output:30},errors:[],records:input.batch.posts.map(
      s=>({id:s.id,summary:'发言'+s.id,evidence:s.lines[0],relation:'未判定',target:0}))}})
  }
  unexpected.push(req.method()+' '+url)
  return route.abort()
})
p.on('pageerror',e=>errors.push(e.message))
const snap=async tag=>{if(process.env.LENS_QA_DIR)await p.screenshot({path:join(process.env.LENS_QA_DIR,'audit-'+tag+'.png')})}
const controller=await c.browser().newBrowserCDPSession()
const {targetInfos}=await controller.send('Target.getTargets',{filter:[{type:'tab'}]})
const id=new URL((c.serviceWorkers()[0]||await c.waitForEvent('serviceworker')).url()).host
const open=async(route,body)=>{
  html=body
  await p.goto(gh+route)
  await p.waitForSelector('[data-gonglun-lens]',{state:'attached'})
  const ready=p.waitForEvent('framenavigated',{predicate:f=>f.url().startsWith('chrome-extension:')})
  await controller.send('Extensions.triggerAction',{id,targetId:targetInfos[0].targetId})
  const f=await ready
  await button(f,'模型审核').waitFor()
  return f
}
async function submit(f,goal='',only=false){
  await button(f,only?'模型审核':'用模型整理 3 条').click()
  if(goal)await f.getByRole('textbox').fill(goal)
  await button(f,only?'本地审核':'本地整理 3 条').click()
}
try{
  const fake='<button onclick="window.trap=true" type="button" data-testid="issue-timeline-load-more-load-top">Load more</button>'
  let f=await open('discussions/1',meta()+fixture(fake))
  assert.match(await f.locator('.gh-count').first().innerText(),/3 位参与者/)
  assert.equal(await button(f,'展开并补读').count(),0)
  assert.equal(await p.evaluate(()=>window.trap),undefined)
  assert.deepEqual(calls,[])
  mode='wrong'
  await submit(f,'浏览器隐私')
  await f.getByText(/与预期主题不符/).waitFor()
  assert.deepEqual(calls,['local/audit'])
  await snap('mismatch')
  mode='ui'
  await submit(f,'是否允许 AI 提交代码')
  await f.locator('.ln-quality summary').click()
  await f.getByText('疑似网页控件').waitFor()
  assert.deepEqual(calls,['local/audit','local/audit'])
  mode='ok'
  await submit(f,'是否允许 AI 提交代码',true)
  await f.getByText(/采集抽查已结束/).waitFor()
  await f.locator('.ln-quality summary').first().waitFor()
  await snap('checked')
  await button(f,'用模型整理 3 条').click()
  await f.getByText(/复用本页刚才的采集审核/).waitFor()
  await button(f,'本地整理 3 条').click()
  await f.locator('[data-jump-canvas] .themed-message').first().waitFor()
  assert.deepEqual(calls,['local/audit','local/audit','local/audit','local/summary'])
  console.log('OK  Wrong topic and UI contamination stop analysis, verified sample reused')
  f=await open('discussions/2',meta()+fixture())
  await button(f,'模型审核').click()
  await button(f,'云端 · OpenAI').click()
  const go=button(f,'发送样本并审核')
  assert(await go.isDisabled())
  const consent=f.getByRole('checkbox',{name:/我确认这次/})
  await consent.check()
  await f.getByRole('textbox').fill('作者责任')
  assert(await go.isDisabled())
  seen=await f.locator('details pre').textContent()
  assert(!seen.includes('bob'))
  await consent.check()
  await go.click()
  await f.getByText(/OpenAI抽查 3 条/).waitFor()
  assert.equal(calls.at(-1),'openai/audit')
  f=await open('discussions/3',meta(false)+fixture())
  await button(f,'模型审核').click();await button(f,'云端 · OpenAI').click()
  assert(await button(f,'发送样本并审核').isDisabled())
  await f.getByText(/仅允许本地处理/).waitFor()
  console.log('OK  API scope matches preview, changed goal revokes consent, private pages blocked')
  const n=calls.length
  f=await open('discussions/4',meta()+fixture().replace('2 comments','4 comments')+
    '<form method="post" action="/example/repo/discussions/4/comments/5/threads"><button data-disable-with="Loading more replies...">Load more</button></form>')
  await f.getByText(/少 2 条/).waitFor()
  assert.equal(await button(f,'展开并补读').count(),0)
  await button(f,'用模型整理 3 条').click()
  await f.getByText(/将继续处理可用文字/).waitFor()
  await button(f,'本地整理 3 条').click({trial:true})
  await button(f,'取消').click()
  assert.equal(calls.length,n)
  const issue=meta()+h+'<div class="js-comment" id="issue-10"><div class="markdown-body">A question</div></div>'+
    '<div class="react-comments-container" data-testid="issue-viewer-comments-container"><button type="button">Load previous activity</button></div>'
  f=await open('issues/5',issue)
  await p.evaluate(()=>{
    document.querySelector('button').onclick=e=>{
      e.currentTarget.parentElement.innerHTML='<div id="issuecomment-42" class="js-comment"><div class="markdown-body">A reply</div></div>'
    }
  })
  await button(f,'模型审核').click()
  await f.getByText(/来自公开列表的文字/).waitFor()
  assert.deepEqual(countCalls,['5/HEAD','5/GET'])
  await button(f,'云端 · OpenAI').click()
  await f.locator('dialog details summary').click()
  const payload=await f.locator('dialog details pre').textContent()
  assert(payload.includes('Recovered from the public comment list.'),payload)
  assert(payload.includes('A reply'))
  assert(!payload.includes('existing message should not replace'))
  assert(await button(f,'发送样本并审核').isDisabled())
  await button(f,'取消').click()
  await f.getByText(/页内 3 条 · GitHub 公开列表 3 条/).waitFor()
  assert.equal(calls.length,n)
  f=await open('issues/6',issue.replace('Load previous activity','Load more').replace('type="button"','type="button" data-testid="issue-timeline-load-more-load-top"').replace('issue-viewer-comments-container','issue-timeline-load-more-container-load-top'))
  await button(f,'展开并补读').waitFor()
  f=await open('discussions/7',meta()+fixture()+'<div id="discussioncomment-3" class="js-comment"><div class="markdown-body">Conflict</div></div>')
  await f.getByText(/定位标记对应不同正文/).waitFor()
  await button(f,'模型审核').click()
  await f.getByText(/将继续处理可用文字/).waitFor()
  await button(f,'本地审核').click({trial:true})
  await button(f,'取消').click()
  console.log('OK  Both Issues control variants, count mismatch, conflicting anchors and unsafe forms')
  f=await open('discussions/8',meta()+fixture())
  onReview=async()=>p.evaluate(()=>{document.querySelector('#discussioncomment-3 .markdown-body').innerText='changed'})
  await submit(f)
  await f.getByText(/原页在读取后发生变化/).waitFor()
  assert.equal(calls.length,n+1)
  assert.equal(await f.locator('.ln-quality summary').count(),0)
  await button(f,'重新读取').click()
  mode='malformed';await submit(f)
  await f.getByText(/审核项不全/).waitFor()
  assert.equal(calls.length,n+2)
  mode='ok'
  onReview=()=>new Promise(done=>{release=done})
  const wait=p.waitForRequest(r=>r.url()===api+'audit')
  await submit(f)
  await wait
  await button(f,'停止整理').click()
  release?.()
  await f.getByText(/本次操作已停止/).waitFor()
  assert.equal(calls.filter(x=>x.endsWith('/summary')).length,1)
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
  console.log('OK  Changed pages, invalid responses and cancellation never trigger a summary')
  mode='ok'
  // Media-only responses are counted with a source card, never sent as invented text.
  const start=meta()+h+'<div class="js-comment" id="issue-20"><div class="markdown-body">Question for the group</div></div>'
  const real='<div id="issuecomment-42" class="react-issue-comment"><div class="markdown-body">A substantive response</div></div>'
  const media='<div id="issuecomment-43" class="react-issue-comment"><div class="markdown-body"><img width="25" height="25" alt="alt text is not a post" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="></div></div>'
  f=await open('issues/10',start+real+media)
  await f.getByText(/1 条仅媒体/).first().waitFor()
  await button(f,'用模型整理 2 条').click()
  await f.getByText(/仅有媒体/).waitFor()
  await button(f,'本地整理 2 条').click({trial:true})
  await button(f,'云端 · OpenAI').click()
  assert(!/alt text|图片、影音/.test(await f.locator('details pre').textContent()))
  assert.deepEqual(countCalls.slice(2),['10/HEAD'])
  f=await open('issues/11',start+real+'<div class="react-issue-comment">Hidden as off-topic</div>')
  await button(f,'用模型整理 2 条').click()
  await f.getByText(/将继续处理可用文字/).waitFor()
  assert.deepEqual(countCalls.slice(3),['11/HEAD'])
  await button(f,'本地整理 2 条').click()
  await f.locator('[data-jump-canvas] .themed-message').first().waitFor()
  await f.getByText(/部分可见/).first().waitFor()
  assert.deepEqual(calls.slice(-2),['local/audit','local/summary'])
  f=await open('issues/12',start+real)
  await button(f,'用模型整理 2 条').click()
  await f.getByText(/原站总数未核实/).first().waitFor()
  await button(f,'本地整理 2 条').click({trial:true})
  assert.deepEqual(countCalls.slice(4),['12/HEAD'])
  f=await open('issues/13',start+real)
  await f.getByRole('checkbox',{name:/api.github.com/}).uncheck()
  await button(f,'模型审核').click()
  await button(f,'本地审核').waitFor()
  assert.equal(countCalls.length,5)
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
  console.log('OK  Automatic expansion, list supplements, media, moderation, opt-out, HTTP 429 and partial continuation')
}finally{release?.();await c.close()}

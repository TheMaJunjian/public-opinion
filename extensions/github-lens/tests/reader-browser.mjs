import {isolatedHelper} from './isolated-helper.mjs'
// Two disposable browsers, an offline synthetic page, and local-only servers.
// The second profile has no user data, writer credential or running model helper.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'

const release=process.env.GONGLUN_RELEASE
const base=release?resolve(release):resolve('.')
const load=file=>import(pathToFileURL(join(base,file+'.mjs')).href)
const service=file=>load(join(release?'本机服务':'helper',file))
const {buildServer,port}=await service('server')
const {buildChannel}=await service('channel-server')
const {linkChannel}=await service('link-channel')
const {validRows,pageKey}=await service('graph')
const {findTestChrome,addon,flags}=await load('preview')
const executablePath=process.env.CHROME_FOR_TESTING||findTestChrome()
const temp=mkdtempSync(join(tmpdir(),'gonglun-share-'))
const dir=join(temp,'reader'),root=join(temp,'static')
const channel={scope:'github.com/example/repo',origin:'http://127.0.0.1:18948'}
const token=randomBytes(32).toString('hex')
linkChannel(process.env.GONGLUN_ADDON||addon,dir,channel)
assert(!readFileSync(join(dir,'channel.json'),'utf8').includes(token))
const addr='https://github.com/example/repo/discussions/92'
const second='https://github.com/example/repo/discussions/93'
const hn='https://news.ycombinator.com/item?id=201'
let visibility='true',nwo='example/repo',edited=false
function fixture(){
  return '<!doctype html><meta name="octolytics-dimension-repository_public" content="'+visibility+'">'+
    '<meta name="octolytics-dimension-repository_nwo" content="'+nwo+'">'+
    '<h1>Thread with public visibility</h1>'+
    '<div id="discussion-2" class="js-comment"><a href="/alice">alice</a><div class="markdown-body">The first sentence from the source. A second sentence.</div></div>'+
    '<div id="discussioncomment-3" class="js-comment"><a href="/bob">bob</a><div class="markdown-body">'+
    (edited?'A changed message from the original author.':'Will a contributor see these points again?')+'</div>'+
    '<div id="discussioncomment-4" class="js-comment"><a href="/eve">eve</a><div class="markdown-body">I can link to my explanation here.</div></div></div>'
}
const hnRow=(id,level,body,css='')=>'<tr id="'+id+'" class="athing comtr" '+css+'><td class="ind" indent="'+level+'"></td>'+
  '<td><span class="comhead"><a href="user?id=someone">someone</a></span><div class="commtext">'+body+'</div></td></tr>'
const hnFixture='<a href="login?goto=story">login</a><table><tr class="athing submission" id="201"><td class="titleline">'+
  '<a>Title of the HN submission</a></td></tr><tr><td><a href="user?id=ana">ana</a></td></tr></table>'+
  '<table class="comment-tree">'+hnRow(202,0,'Long enough to be a direct quotation.')+
  hnRow(203,1,'&gt; Long enough to be a direct quotation.<p>Thanks for the details.</p>')+
  hnRow(204,0,'Hidden message.','hidden')+hnRow(205,1,'An orphan must not attach to a different parent.')+'</table>'
const listen=(server,n)=>new Promise((yes,no)=>server.once('error',no).listen(n,'127.0.0.1',yes))
const close=async server=>{if(server.listening)await new Promise(done=>{server.close(done);server.closeAllConnections()})}
const pages=[],traffic=[],unexpected=[]
// Populate 64 unrelated keys. Publishing the 65th switches from an inline
// directory to a partitioned one, as it does for a growing community.
mkdirSync(join(root,'v1'),{recursive:true})
for(let n=0;n<64;n++){
  const unique=await pageKey(addr+'-fixture-'+n)
  writeFileSync(join(root,'v1',unique+'.json'),JSON.stringify([[unique,0,0,0]]))
}
const graph=buildChannel({root,token,ttl:0})
graph.on('request',req=>traffic.push([req.method,req.url]))
let calls=0,skipOne=false
const model=buildServer(async input=>{
  calls++
  assert.equal(input.provider,'local')
  return {time:10,usage:{},errors:[],records:input.batch.posts.filter(p=>!skipOne||p.id!==2).map(p=>({id:p.id,
    evidence:p.lines[0],summary:'writer private summary '+p.id,target:p.id-1,relation:p.id===1?'未判定':'提问'}))}
},async()=>({online:true,models:['mock'],configured:false,captureAudit:true,relationsOnly:true}),{channel,token},
  async()=>({time:7,usage:{input:7,output:4},verdict:{topic:'none',m1:'post',m2:'post',m3:'post'}}))
const activeFrame=p=>p.frames().find(f=>f.url().startsWith('chrome-extension:'))
const button=(f,name)=>f.getByRole('button',{name,exact:true}).first()
async function browser(){
  const env={...process.env}
  delete env.OPENAI_API_KEY
  delete env.GONGLUN_INDEX_TOKEN
  const c=await chromium.launchPersistentContext('',{executablePath,env,locale:'zh-CN',headless:true,
    ignoreDefaultArgs:['--disable-extensions'],args:flags(dir),viewport:{width:1560,height:980}})
  pages.push(c)
  c.setDefaultTimeout(10000)
  await c.route('**/*',r=>{
    const url=r.request().url().split('#')[0]
    if(url===addr||url===second||url===hn)return r.fulfill({contentType:'text/html; charset=utf-8',body:url===hn?hnFixture:fixture()})
    if(url.startsWith('http://127.0.0.1:18947/'))return isolatedHelper(r,model)
    if(url.startsWith('chrome-extension:')||url.startsWith(channel.origin+'/'))return r.continue()
    unexpected.push(url)
    return r.abort()
  })
  const p=c.pages()[0]
  p.on('pageerror',e=>unexpected.push(e.message))
  return p
}
async function visit(p,url=addr){
  await p.goto('about:blank')
  await p.goto(url,{waitUntil:'domcontentloaded'})
  await p.waitForSelector('[data-gonglun-lens]',{state:'attached'})
}
async function manual(p){
  const ready=p.waitForEvent('framenavigated',{predicate:f=>f.url().startsWith('chrome-extension:')})
  await p.mouse.click(1505,938)
  const f=await ready
  await button(f,'按原文打开').waitFor()
  return f
}
async function automatic(p){
  const ready=p.waitForEvent('framenavigated',{predicate:f=>f.url().startsWith('chrome-extension:')})
  await visit(p)
  const f=await ready
  await f.locator('[data-jump-canvas] .themed-message').first().waitFor()
  return f
}
async function exported(f){
  const download=f.page().waitForEvent('download')
  await button(f,'下载阅览文件').click()
  return JSON.parse(readFileSync(await (await download).path(),'utf8'))
}
try{
  await listen(graph,18948)
  await listen(model,0)
  const one=await browser()
  await visit(one)
  const a=await manual(one)
  assert.equal(traffic.length,0)
  console.log('OK  No automatic or manual directory traffic before explicit opt-in')
  await button(a,'同意并开启查询').click()
  await button(a,'关闭目录查询').waitFor()
  await button(a,'用模型整理 3 条').click()
  const offer=a.getByRole('checkbox',{name:/共享本次关系/})
  assert(!await offer.isChecked())
  await offer.check()
  await button(a,'本地整理 3 条').click()
  await a.locator('.gl-meta').filter({hasText:'关系已共享'}).waitFor({state:'attached'})
  await a.locator('[data-jump-canvas] .themed-message').first().waitFor()
  const written=await exported(a)
  assert.equal(calls,1)
  assert.equal(traffic.filter(([method])=>method==='PUT').length,1)
  const list=JSON.parse(readFileSync(join(root,'v1','list.json')))
  const key=await pageKey(addr)
  const bucket='b'+key.slice(0,2)+'.json'
  assert.equal(list.parts.length,256)
  assert(JSON.parse(readFileSync(join(root,'v1',bucket))).includes(key))
  const indexed=JSON.parse(readFileSync(join(root,'v1',key+'.json')))
  assert(validRows(indexed))
  assert.equal(indexed.length,3)
  await close(model)
  const two=await browser()
  const initial=traffic.length
  await visit(two)
  const consent=await manual(two)
  assert.equal(traffic.length,initial)
  await button(consent,'同意并开启查询').click()
  await consent.locator('[data-jump-canvas] .themed-message').first().waitFor()
  const before=traffic.length
  const b=await automatic(two)
  assert.match(await b.locator('.gl-meta').textContent(),/社区关系索引 3 条/)
  const read=await exported(b)
  assert.equal(read.relations.length,2)
  const edges=data=>data.relations.map(r=>[r.sourceMessageId,r.targetRefs[0].messageId,r.relationType])
  assert.deepEqual(edges(written),edges(read))
  assert(!JSON.stringify(read).includes('writer private'))
  assert(JSON.stringify(read).includes('The first sentence'))
  assert.equal(calls,1)
  assert.deepEqual(traffic.slice(before),[['GET','/v1/list.json'],['GET','/v1/'+bucket],['GET','/v1/'+key+'.json']])
  console.log('OK  Two clean profiles, authenticated opt-in publish, automatic static read after stopping model helper')
  edited=true
  const updated=await automatic(two)
  assert.match(await updated.locator('.gl-meta').textContent(),/社区关系索引 1 条/)
  assert(JSON.stringify(await exported(updated)).includes('A changed message'))
  edited=false
  const checkpoint=traffic.length
  for(const [vis,repo] of [['false','example/repo'],['true','other/repo'],['','example/repo']]){
    visibility=vis;nwo=repo
    await visit(two)
    const local=await manual(two)
    assert.equal(await local.getByRole('checkbox',{name:/自动打开/}).count(),0)
    assert.equal(traffic.length,checkpoint)
  }
  visibility='true';nwo='example/repo'
  await visit(two,addr+'#discussioncomment-3')
  await two.waitForTimeout(350)
  assert(!activeFrame(two))
  assert.equal(traffic.length,checkpoint)
  const prefs=await manual(two)
  await prefs.getByRole('checkbox',{name:/自动打开/}).uncheck()
  await two.waitForTimeout(100)
  const disabled=traffic.length
  await visit(two)
  await two.waitForTimeout(360)
  assert(!activeFrame(two))
  assert.equal(traffic.length,disabled)
  console.log('OK  Edited sources, private and unknown pages, deep links and auto-open preference')
  await visit(two,hn)
  const other=await manual(two)
  await button(other,'按原文打开').click()
  await other.locator('[data-jump-canvas] .themed-message').first().waitFor()
  const story=await exported(other)
  assert.equal(story.messages.filter(m=>m.kind==='TEXT').length,4)
  assert(!JSON.stringify(story).includes('Hidden message.'))
  assert.equal(story.relations.filter(r=>r.relationType==='REPLY').length,1)
  assert.equal(story.relations.filter(r=>r.payload?.label==='原文引用').length,1)
  assert.equal(traffic.length,disabled)
  // A rejected extract must stay raw, even when needed as an attachment
  // point for another validated row. Do not lose all other extracts.
  await listen(model,0)
  skipOne=true
  await visit(one,second)
  const partial=await manual(one)
  await button(partial,'用模型整理 3 条').click()
  await partial.getByRole('checkbox',{name:/共享本次关系/}).check()
  await button(partial,'本地整理 3 条').click()
  await partial.locator('.gl-meta').filter({hasText:'关系已共享'}).waitFor({state:'attached'})
  assert.match(await partial.locator('.gl-meta').textContent(),/1 条未通过校验/)
  const pieces=JSON.parse(readFileSync(join(root,'v1',await pageKey(second)+'.json')))
  assert.deepEqual(pieces.map(row=>row[1]),[0,-1,0])
  assert.equal(calls,2)
  await close(model)
  console.log('OK  Rejected extracts stay raw while validated records can be shared')
  await visit(two)
  const permission=await manual(two)
  await button(permission,'关闭目录查询').click()
  await button(permission,'同意并开启查询').waitFor()
  const afterOff=traffic.length
  await visit(two)
  const localOnly=await manual(two)
  await button(localOnly,'重新读取').click()
  await two.waitForTimeout(450)
  assert.equal(traffic.length,afterOff)
  console.log('OK  After opt-out, opening the extension and re-reading make no directory requests')
  await close(graph)
  await button(localOnly,'同意并开启查询').click()
  await localOnly.getByText(/社区目录暂时不可用/).waitFor()
  await visit(two)
  const failed=await manual(two)
  await failed.getByText(/社区目录暂时不可用/).waitFor()
  await button(failed,'按原文打开').click()
  await failed.locator('[data-jump-canvas] .themed-message').first().waitFor()
  assert.deepEqual(unexpected,[])
  console.log('OK  HN nested replies and exact quotes, no phantom parent, offline fallback')
}finally{
  for(const c of pages)await c.close()
  await close(model)
  await close(graph)
  rmSync(temp,{recursive:true,force:true,maxRetries:3})
}

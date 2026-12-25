import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {findTestChrome} from '../preview.mjs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {readFileSync} from 'node:fs'
const url=pathToFileURL(resolve(process.argv[2])).href
const env={...process.env}
for(const key of Object.keys(env))if(/TOKEN|KEY|PASS/.test(key))delete env[key]
const c=await chromium.launch({env,headless:true,executablePath:findTestChrome()})
const p=await c.newPage({viewport:{width:1520,height:935},acceptDownloads:true})
const outside=[],errors=[]
p.setDefaultTimeout(8000)
p.on('pageerror',e=>{console.error(e.message.slice(0,240));errors.push(e.message)})
p.on('console',e=>{if(e.type()==='error'){console.error(e.text().slice(0,290));errors.push(e.text())}})
await p.route('**/*',r=>{if(r.request().url()===url)return r.continue();outside.push(r.request().url().slice(0,140));return r.abort()})
const see=name=>process.env.SHOWCASE_SHOTS&&p.screenshot({path:resolve(process.env.SHOWCASE_SHOTS,name+'.png')})
const button=name=>p.getByRole('button',{name,exact:true}).first()
try{
  await p.goto(url)
  await p.locator('[data-jump-canvas] .themed-message').first().waitFor()
  await p.waitForTimeout(850)
  await see('graph')
  await button('切换为消息表').click()
  await button('切换为消息图').waitFor()
  await p.waitForTimeout(450)
  await see('list')
  await button('切换为消息图').click()
  await p.locator('[data-jump-canvas] .themed-message').first().waitFor()
  await button('怎么体验').click()
  await button('返回讨论').click()
  const dow=p.waitForEvent('download')
  await button('下载阅览文件').click()
  const data=JSON.parse(readFileSync(await (await dow).path()))
  assert.equal(data.messages.filter(m=>m.kind==='TEXT').length,8)
  assert.equal(data.relations.length,7)
  assert.equal(data.format,'gonglun-view-3')
  await p.setViewportSize({width:1280,height:720})
  await p.waitForTimeout(420)
  await see('small')
  const cards=await p.locator('[data-jump-canvas] .themed-message').evaluateAll(nodes=>nodes.map(n=>{
    const r=n.getBoundingClientRect()
    return [r.left,r.top,r.right,r.bottom]
  }))
  console.log('Card coverage at 1280x720',cards.length,Math.ceil(Math.max(...cards.map(x=>x[2]))),Math.ceil(Math.max(...cards.map(x=>x[3]))))
  assert.equal(cards.length,8)
  assert(cards.every(([x,y,right,bottom])=>x>=0&&y>=95&&right<=970&&bottom<=720))
  console.log('External requests:',outside)
  assert.deepEqual(outside,[])
  assert.equal(errors.length,0)
  console.log('PASS Standalone file, native graph and list, native export 8 posts/7 relations, no outside traffic')
}catch(e){await see('failure');console.log('outside',outside,'face',(await p.locator('body').innerText()).slice(0,225));throw e}
finally{await c.close()}

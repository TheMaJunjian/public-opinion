// Windows-only smoke test. Restrict the picker to the UUID of our synthetic
// window and verify the returned handle before enabling optical recognition.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {readFile,writeFile,unlink} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {findTestChrome,flags} from '../preview.mjs'

if(process.platform!=='win32')throw Error('此测试需要 Windows 桌面。')
const name='Gonglun-Window-'+randomUUID(),file=join(tmpdir(),name+'.txt')
const dir=resolve(process.env.GONGLUN_ADDON||'dist')
const lines=['雨林：我支持单手模式，太方便了！','远行者：充电桩按小时收费吗？','看海：我不赞成扫荡。','山茶：进入了直播间','晚风：图书馆能晚点关门吗？','小王：赞了直播间']
await writeFile(file,lines.join('\n'),{flag:'wx'})
const helper=spawn('powershell.exe',['-NoProfile','-Sta','-NonInteractive','-File',resolve('tests/window-fixture.ps1'),
  '-WindowName',name,'-StateFile',file],{windowsHide:true,stdio:['ignore','pipe','inherit']})
const stopped=new Promise(resolve=>helper.once('exit',resolve))
const button=(p,label)=>p.getByRole('button',{name:label,exact:true}).first()
const shot=async(p,label)=>{if(process.env.GV_EVIDENCE)await p.screenshot({path:join(process.env.GV_EVIDENCE,label+'.png')})}
let c,popup
try {
  const handle=String(await Promise.race([new Promise(resolve=>helper.stdout.once('data',resolve)),
    stopped.then(()=>Promise.reject(Error('消息窗口未能启动。')))])).trim()
  assert.match(handle,/^\d+$/)
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/KEY|TOKEN|PASS/i.test(key)))
  c=await chromium.launchPersistentContext('',{headless:true,env,executablePath:process.env.CHROME_FOR_TESTING||findTestChrome(),
    ignoreDefaultArgs:['--disable-extensions'],args:[...flags(dir),'--auto-select-window-capture-source-by-title='+name],
    locale:'zh-CN',acceptDownloads:true,viewport:{width:1520,height:1000}})
  c.setDefaultTimeout(14000)
  const traffic=[],errors=[]
  await c.route('**/*',r=>{
    if(!/^https?:/.test(r.request().url()))return r.continue()
    traffic.push(r.request().url())
    return r.abort()
  })
  c.on('weberror',e=>errors.push(e.error().message))
  const sw=c.serviceWorkers()[0]||await c.waitForEvent('serviceworker')
  const page=c.pages()[0]
  await page.goto(new URL('studio.html',sw.url()).href)
  await button(page,'用示例试一试 →').click()
  const [win]=await Promise.all([c.waitForEvent('page'),button(page,'直播主持').click()])
  popup=win
  await win.setViewportSize({width:532,height:1010})
  await button(win,'读取弹幕窗口').click()
  await button(win,'使用整个窗口').waitFor()
  assert(await win.locator('video').evaluate((v,{name,handle})=>{
    const track=v.srcObject?.getVideoTracks()[0]
    window.testTrack=track
    return track?.getSettings().displaySurface==='window'&&(track.label.includes(name)||track.label.split(':').includes(handle))
  },{name,handle}))
  const frame=await win.locator('.window-crop').boundingBox()
  await win.mouse.move(frame.x+frame.width*.01,frame.y+frame.height*.216)
  await win.mouse.down()
  await win.mouse.move(frame.x+frame.width*.986,frame.y+frame.height*.83,{steps:10})
  await win.mouse.up()
  assert(await button(win,'自动上屏').isDisabled())
  await button(win,'试读一次').click()
  await win.getByText(/试读到|没有读到评论|本机识别失败/).waitFor({timeout:34000})
  const preview=await win.locator('.window-results p').allInnerTexts()
  console.log('preview',preview)
  await shot(win,'optical')
  assert.equal(preview.length,4)
  assert.match(preview.join(''),/支持单手模式/)
  assert.doesNotMatch(preview.join(''),/雨林|远行者|看海|山茶|晚风|小王|进入|赞了直播间|框外|不得进入|模拟消息/)
  await win.getByText('待选弹幕 · 0',{exact:true}).waitFor()
  await button(win,'开始加入待选').click()
  await win.getByText('待选弹幕 · 4',{exact:true}).waitFor()
  await writeFile(file,[...lines.slice(2),'夏天：我也支持自动捡资源！','君子：保留一个手动开关吧。'].join('\n'))
  await win.getByText('待选弹幕 · 6',{exact:true}).waitFor()
  const queue=await win.locator('.queue button span').allInnerTexts()
  assert.deepEqual(queue.slice(0,4),preview)
  assert.match(queue[5],/手动开关/)
  await button(win,'停止读窗').click()
  assert.equal(await win.evaluate(()=>window.testTrack.readyState),'ended')
  await button(win,'校对文字').click()
  await win.getByLabel('校对窗口文字').fill('为什么要把缓存保留十分钟？')
  await button(win,'保存到待选').click()
  await win.getByLabel('当前回复对象').selectOption({index:3})
  await button(win,'追问').click()
  await win.getByText('待选弹幕 · 5',{exact:true}).waitFor()
  const [out]=await Promise.all([page.waitForEvent('download'),button(page,'下载阅览文件').click()])
  const raw=await readFile(await out.path(),'utf8')
  assert.doesNotMatch(raw,/手动开关|图书馆|充电桩|雨林|模拟消息/)
  const doc=JSON.parse(raw)
  assert.equal(doc.messages.filter(m=>m.kind==='TEXT').length,5)
  assert.equal(doc.relations.at(-1).payload.label,'追问')
  assert.equal(doc.relations.at(-1).targetRefs[0].messageId,doc.messages[1].id)
  assert.deepEqual(traffic,[])
  assert.deepEqual(errors,[])
  console.log('PASS Real Windows test window, on-device OCR, preflight, scroll deduplication, correction, manual approval and source release')
} catch(e) {
  if(popup)console.error((await popup.locator('body').innerText()).slice(0,650))
  throw e
} finally {
  await writeFile(file,'CLOSE')
  await c?.close()
  await stopped
  await unlink(file)
}

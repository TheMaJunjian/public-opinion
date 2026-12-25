// Launch the same URL and extension flags as TryView, with a disposable
// profile in place of a user's regular preview history.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {basename,dirname,join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright-core'

const folder=resolve(process.env.GONGLUN_RELEASE||'.')
const {viewURL,findTestChrome,addon,flags}=await import(pathToFileURL(join(folder,'preview.mjs')))
const url=viewURL()
const profile=await mkdtemp(join(tmpdir(),'gonglun-start-'))
async function launch(resume){
  const child=spawn(process.env.CHROME_FOR_TESTING||findTestChrome(),[
    ...flags(addon),'--headless=new','--disable-background-networking','--no-default-browser-check',
    '--user-data-dir='+profile,'--remote-debugging-port=0',url+'?trial=1'
  ],{windowsHide:true,stdio:['ignore','ignore','pipe'],
    env:Object.fromEntries(Object.entries(process.env).filter(([key])=>!/KEY|TOKEN|PASS|SECRET/i.test(key)))})
  const done=once(child,'exit')
  let browser
  try {
    const endpoint=await new Promise((res,rej)=>{
      const timer=setTimeout(()=>rej(Error('启动超时')),15000)
      child.once('exit',()=>{clearTimeout(timer);rej(Error('浏览器未能启动'))})
      child.stderr.on('data',buf=>{
        const addr=String(buf).match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\w-]+)/)
        if(addr){clearTimeout(timer);res(addr[1])}
      })
    })
    browser=await chromium.connectOverCDP(endpoint)
    const [c]=browser.contexts()
    const p=c.pages()[0]||await c.waitForEvent('page',{timeout:8000})
    await p.getByRole('button',{name:'新建讨论'}).waitFor({timeout:6500}).catch(async e=>{
      console.log('Startup workers',c.serviceWorkers().map(w=>w.url()))
      for(const page of c.pages())console.log('Startup page',page.url(),(await page.locator('body').innerText({timeout:1500}).catch(()=>'' )).slice(0,230))
      throw e
    })
    assert.equal(p.url(),url)
    await p.getByRole('button',{name:resume?/示例 · 离线模式/:/用示例试一试/}).click()
    await p.locator('[data-workbench-view-toolbar]').first().waitFor({timeout:15000})
    await p.getByRole('button',{name:'直播主持',exact:true}).first().waitFor()
    assert.match(p.url(),/#work:/)
    if(resume)assert.equal(p.url(),resume)
    console.log(resume?'PASS Relaunch and recover the same saved discussion':'PASS Trial startup URL in a clean Chrome profile, studio home and example workbench')
    return p.url()
  }finally{
    if(browser)await (await browser.newBrowserCDPSession()).send('Browser.close').catch(()=>{})
    else child.kill()
    await done
    await browser?.close()
  }
}
try{
  await launch(await launch())
}finally{
  assert.equal(dirname(resolve(profile)),resolve(tmpdir()))
  assert.match(basename(profile),/^gonglun-start-[a-z0-9]{6}$/i)
  await rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:280})
}

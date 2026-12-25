// Opt-in local demo using a separate Chrome for Testing profile.
// No installation, personal browser profile, model request or key transfer at launch.
import {createHash} from 'node:crypto'
import {existsSync,readdirSync,readFileSync} from 'node:fs'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawn} from 'node:child_process'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'

const here=fileURLToPath(new URL('.',import.meta.url))
const unpacked=existsSync(join(here,'插件','manifest.json'))
const helper=join(here,unpacked?'本机服务':'helper')
export const addon=join(here,unpacked?'插件':'dist')
export const auditExamples=[
  'https://github.com/cilium/community/discussions/239',
  'https://github.com/microsoft/TypeScript/issues/19573',
  'https://github.com/mdn/content/pull/9208'
]
export const address='https://github.com/reactwg/react-18/discussions/21'
export const other='https://news.ycombinator.com/item?id=27438400'
export function findTestChrome(){
  const installed=join(homedir(),'.cache','puppeteer','chrome')
  if(!existsSync(installed))return
  return readdirSync(installed).filter(n=>/^win64-[\d.]+$/.test(n))
    .sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))
    .map(n=>join(installed,n,'chrome-win64','chrome.exe')).find(existsSync)
}
export const flags=directory=>['--no-first-run','--no-default-browser-check','--disable-sync',
  '--disable-extensions-except='+directory,'--load-extension='+directory]
export function viewURL(directory=addon){
  const {key}=JSON.parse(readFileSync(join(directory,'manifest.json'),'utf8'))
  if(!key||!existsSync(join(directory,'studio.html')))throw Error('未找到公论视图完整版。')
  const id=createHash('sha256').update(Buffer.from(key,'base64')).digest('hex').slice(0,32)
    .replace(/[0-9a-f]/g,c=>String.fromCharCode(97+parseInt(c,16)))
  return 'chrome-extension://'+id+'/studio.html'
}
const browserEnv=()=>Object.fromEntries(Object.entries(process.env).filter(([key])=>!/KEY|TOKEN|PASS|SECRET/i.test(key)))
async function run(){
  const chrome=findTestChrome()
  if(!chrome||!process.env.LOCALAPPDATA||!existsSync(join(addon,'manifest.json'))){
    console.error('未找到 Chrome for Testing 或插件目录。请按使用说明在 Chrome/Edge 加载插件。')
    process.exitCode=1
    return
  }
  if(process.argv[2]==='view'){
    const url=viewURL()
    if(process.argv.includes('--check')){
      console.log('已找到独立试用浏览器和插件首页 '+url)
      return
    }
    const profile=join(process.env.LOCALAPPDATA,'GonglunLens','ViewPreview')
    const child=spawn(chrome,[...flags(addon),'--user-data-dir='+profile,'--disable-background-networking',url+'?trial=1'],
      {env:browserEnv(),detached:true,stdio:'ignore'})
    child.once('error',()=>{console.error('无法启动独立试用窗口。');process.exitCode=1})
    child.unref()
    return
  }
  const {buildServer,port}=await import(pathToFileURL(join(helper,'server.mjs')).href)
  const service=buildServer(undefined,undefined,null)
  const ready=await new Promise(resolve=>{
    service.once('error',()=>resolve(false))
    service.listen(port,'127.0.0.1',()=>resolve(true))
  })
  if(!ready){
    console.warn('本机服务端口已使用。若已有公论服务在运行可继续使用，否则请检查端口。')
  }
  const demo=process.argv[2]==='audit'
  const profile=join(process.env.LOCALAPPDATA,'GonglunLens',demo?'PreviewAudit032':'Preview')
  const env=browserEnv()
  const urls=demo?auditExamples:[process.argv[2]==='hn'?other:address]
  const child=spawn(chrome,[...flags(addon),'--user-data-dir='+profile,...urls],{env,stdio:'ignore'})
  const finish=()=>{
    if(ready){service.closeAllConnections();service.close()}
  }
  child.once('error',()=>{console.error('无法打开试用浏览器。');finish();process.exitCode=1})
  child.once('exit',finish)
  if(demo){
    console.log('公论 · 采集审核试用。请保留本窗口。页面加载后点右下角「公论」，再点「模型审核」。\n本地模型需启动 Ollama。打开标签页不会请求模型。\n第一篇可填「是否允许用 AI 编写开源代码」。第二篇试自动补读。第三篇可用「AI 助手的错误答案」测试错题识别。')
    return
  }
  console.log('公论 · 独立试用窗口。等待原站加载，匹配后会自动打开消息图。\n未打开时可点页面右下角的“公论”。\n仅打开页面不会调用模型。试用期间请保留此窗口。')
}
if(process.argv[1]&&resolve(process.argv[1])===resolve(fileURLToPath(import.meta.url)))await run()

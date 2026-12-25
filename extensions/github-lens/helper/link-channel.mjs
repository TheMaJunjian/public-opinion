// Run only by a packager. Create a new unpacked extension, never change an
// installation. A reader cannot redirect lookups from a web page.
import {copyFileSync,existsSync,mkdirSync,lstatSync,readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join,resolve,relative,isAbsolute} from 'node:path'
import {pathToFileURL} from 'node:url'
import {validChannel,validList,validRows} from './graph.mjs'
export const liveFiles=['runtime.mjs','optical.mjs','meaning.mjs','ort.wasm.min.mjs','ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm','model_quantized.onnx','vocab.txt','comment-intent.json','NOTICES.txt',
  'ch_PP-OCRv4_det_infer.onnx','ch_PP-OCRv4_rec_infer.onnx','ppocr_keys_v1.txt']
export function linkChannel(source,dest,channel){
  if(!validChannel(channel))throw Error('需要 public 或精确社区标识，以及 HTTPS 源。本机演示仅允许 http://127.0.0.1:18948。')
  const reader=JSON.parse(readFileSync(join(source,'manifest.json'),'utf8')).host_permissions?.length===0
  if(reader&&channel.scope==='news.ycombinator.com')throw Error('阅读版只支持 GitHub。')
  const manifest=copyBuild(source,dest)
  bindChannel(manifest,channel,reader)
  writeFileSync(join(dest,'channel.json'),JSON.stringify(channel))
  writeFileSync(join(dest,'manifest.json'),JSON.stringify(manifest,null,2))
}

export function bindChannel(manifest,channel,reader=false){
  if(!validChannel(channel))throw Error('无效的共享目录。')
  if(reader){
    manifest.content_scripts=[{matches:['discussions','issues','pull'].map(type=>'https://github.com/*/*/'+type+'/*'),
      js:['entry.js'],run_at:'document_idle'}]
    if(channel.origin.startsWith('http:'))manifest.host_permissions.push('http://127.0.0.1/*')
  }
  if(channel.origin.startsWith('https://'))manifest.host_permissions.push(channel.origin+'/*')
  const policy=manifest.content_security_policy.extension_pages
  manifest.content_security_policy.extension_pages=policy.replace('connect-src ', 'connect-src '+channel.origin+' ')
  manifest.description=reader||channel.scope!=='public'?'公论消息图 · '+(channel.scope==='public'?'GitHub 公开主题':channel.scope)+'，共享索引来自 '+new URL(channel.origin).hostname:
    '公论视图 · 同图阅读网页、文件和直播弹幕。本机主持和窗口识别。可选公开讨论索引来自 '+new URL(channel.origin).hostname
}

export function bundleReader(source,dest,records){
  const bundled=Array.from(records.keys()).sort()
  if(!bundled.length||!validList(bundled)||!bundled.every(key=>validRows(records.get(key))))
    throw Error('随包索引不是可用的校验值与数字关系。')
  const manifest=copyBuild(source,dest)
  mkdirSync(join(dest,'v1'))
  for(const key of bundled)writeFileSync(join(dest,'v1',key+'.json'),JSON.stringify(records.get(key)),{flag:'wx'})
  writeFileSync(join(dest,'channel.json'),JSON.stringify({bundled}))
  writeFileSync(join(dest,'manifest.json'),JSON.stringify(manifest,null,2))
}

function copyBuild(source,dest){
  const path=relative(source,dest)
  if((!isAbsolute(path)&&!path.startsWith('..'))||existsSync(dest))throw Error('请在插件目录以外，指定未使用的输出目录。')
  const manifest=JSON.parse(readFileSync(join(source,'manifest.json'),'utf8'))
  if(!Array.isArray(manifest.host_permissions)||manifest.host_permissions.length>1||
    JSON.parse(readFileSync(join(source,'channel.json'),'utf8'))!==null)throw Error('请使用原始离线插件。')
  // On some Windows Node builds recursively copying a localized source
  // directory terminates the process. Copy only regular build artifacts.
  const files=['background.js','entry.js','index.html','THIRD-PARTY.md']
  const live=existsSync(join(source,'studio.html'))
  if(live){
    if(!lstatSync(join(source,'offline')).isDirectory())throw Error('缺少直播模型。')
    files.push('studio.html',...liveFiles.map(name=>join('offline',name)))
  }
  if(!lstatSync(join(source,'assets')).isDirectory())throw Error('插件资源目录不正确。')
  for(const e of readdirSync(join(source,'assets'),{withFileTypes:true})){
    if(!e.isFile()||!/^[\w.-]+\.(?:js|css|woff2?|svg|png)$/.test(e.name))throw Error('插件资源类型不支持。')
    files.push(join('assets',e.name))
  }
  if(!files.every(file=>lstatSync(join(source,file)).isFile()))throw Error('插件文件不正确。')
  mkdirSync(dest)
  mkdirSync(join(dest,'assets'))
  if(live)mkdirSync(join(dest,'offline'))
  for(const file of files)copyFileSync(join(source,file),join(dest,file))
  const examples=join(source,'guides')
  if(existsSync(examples)&&lstatSync(examples).isDirectory()){
    mkdirSync(join(dest,'guides'))
    for(const e of readdirSync(examples,{withFileTypes:true})){
      if(!e.isFile()||!/^[a-z]+\.json$/.test(e.name))throw Error('内置索引格式不受支持。')
      copyFileSync(join(examples,e.name),join(dest,'guides',e.name))
    }
  }
  return manifest
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [source,dest,scope,origin]=process.argv.slice(2)
  if(!origin)throw Error('用法：node link-channel.mjs <原插件目录> <新目录> <public 或社区> <索引源>')
  linkChannel(resolve(source),resolve(dest),{scope,origin})
  console.log('已生成读者插件。仅包含索引地址，没有发布凭据。')
}

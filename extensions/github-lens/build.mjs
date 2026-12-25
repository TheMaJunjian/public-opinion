import { build } from 'vite'
import { build as bundle } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import {readFileSync,writeFileSync,copyFileSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import tailwind from 'tailwindcss'
import autoprefixer from 'autoprefixer'

const root = fileURLToPath(new URL('.', import.meta.url))
process.chdir(root)
const reader=process.argv.includes('--reader')
const outdir=reader?'dist-reader':'dist'
const define={__GL_READER__:JSON.stringify(reader)}
await build({
  root, define, base:'./', configFile:false, envFile:false, publicDir:reader?false:'static',
  esbuild:{ jsx:'automatic' },
  resolve:{alias:[{find:/^(?:\.\.?\/)+utils\/githubHostedAuth$/,replacement:resolve('src/offlineAuth.ts')}]},
  css:{postcss:{plugins:[tailwind({config:resolve('../../frontend/tailwind.config.js')}),autoprefixer()]}},
  build:{outDir:outdir,target:'chrome120',license:{fileName:'THIRD-PARTY.md'}, chunkSizeWarningLimit:1800, modulePreload:{polyfill:false},
    rollupOptions:{input:reader?['index.html']:['index.html','studio.html']}},
  worker:{format:'es'}
})
await bundle({entryPoints:{entry:'src/entry.ts',background:'src/worker.mjs'},outdir,bundle:true,define,format:'iife',target:'chrome120'})
if(reader){
  for(const file of ['manifest.json','channel.json'])copyFileSync(resolve('static',file),resolve(outdir,file))
  const path=resolve(outdir,'manifest.json')
  const m=JSON.parse(readFileSync(path,'utf8'))
  delete m.key
  delete m.content_scripts
  m.name='公论 · GitHub 讨论阅读版'
  m.description='在公开的 GitHub 讨论、议题和拉取请求对话页，点击插件阅读消息图。内容在本机处理，无需模型。'
  m.host_permissions=[]
  m.web_accessible_resources[0].matches=['https://github.com/*']
  m.content_security_policy.extension_pages=m.content_security_policy.extension_pages.replace(' http://127.0.0.1:18947','').replace(' https://api.github.com','').replace(" 'wasm-unsafe-eval'",'')
  writeFileSync(path,JSON.stringify(m,null,2)+'\n')
}else{
  // The full edition is usable after installation with no local service.
  // Keep the licensed model files byte-for-byte intact, outside the content script.
  const checksums={
    'ch_PP-OCRv4_det_infer.onnx':'d2a7720d45a54257208b1e13e36a8479894cb74155a5efe29462512d42f49da9',
    'ch_PP-OCRv4_rec_infer.onnx':'48fc40f24f6d2a207a2b1091d3437eb3cc3eb6b676dc3ef9c37384005483683b',
    'ppocr_keys_v1.txt':'28b2362ad4ab2dc38769aa72feb535e3a9ddb3fd2a7585a05920e6393b1dc7f7',
    'vocab.txt':'45bbac6b341c319adc98a532532882e91a9cefc0329aa57bac9ae761c27b291c',
    'model_quantized.onnx':'15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc',
    'comment-intent.json':'ab14ce6fb9ca9fd19d8256fd8afa99f848565834472b2ee8e4f611c5d8d03941',
    'ort-wasm-simd-threaded.mjs':'30dd851d9c00622940500f71ddd2ff8820c5cb65270816080175b958705385a8',
    'ort-wasm-simd-threaded.wasm':'71aef04959c5c1b6de461b6538e2058e306610034a85aad2742d0c7fd4533fe4',
    'ort.wasm.min.mjs':'6ef726f355b791129f7ddf3f62e7877a16b9b777abe87004b8ab306e6b9cf265'
  }
  mkdirSync(resolve(outdir,'offline'),{recursive:true})
  for(const name of [...Object.keys(checksums),'runtime.mjs','meaning.mjs','optical.mjs','NOTICES.txt']){
    const path=resolve('offline',name)
    if(checksums[name]&&createHash('sha256').update(readFileSync(path)).digest('hex')!==checksums[name])
      throw Error('本机模型或运行库文件不匹配 '+name)
    copyFileSync(path,resolve(outdir,'offline',name))
  }
}

import {build} from 'vite'
import {resolve} from 'node:path'
import {writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import tailwind from 'tailwindcss'
import autoprefixer from 'autoprefixer'

const root=fileURLToPath(new URL('.',import.meta.url))
process.chdir(root)
const embed=()=>({name:'embed-native-workers',enforce:'pre',transform(code,id){
    if(!id.endsWith('.ts')||!code.includes('new Worker(new URL('))return
    const files=[]
    const result=code.replace(/new Worker\(new URL\('([^']+\.worker\.ts)', import\.meta\.url\), \{ type: 'module' \}\)/g,(_,file)=>{
      const name='LocalTask'+files.length
      files.push('import '+name+" from '"+file+"?worker&inline'")
      return 'new '+name+'()'
    })
    return files.length?files.join('\n')+'\n'+result:undefined
  }})
const {output}=await build({root,configFile:false,envFile:false,publicDir:false,base:'./',
  worker:{format:'es',plugins:()=>[embed()],rollupOptions:{output:{inlineDynamicImports:true}}},
  plugins:[embed()],
  esbuild:{jsx:'automatic'},define:{__GL_READER__:'true'},
  resolve:{alias:[{find:/^(?:\.\.?\/)+utils\/githubHostedAuth$/,replacement:resolve('src/offlineAuth.ts')}]},
  css:{postcss:{plugins:[tailwind({config:resolve('../../frontend/tailwind.config.js')}),autoprefixer()]}},
  build:{target:'chrome120',license:{fileName:'THIRD-PARTY.md'},write:false,assetsInlineLimit:5000000,
    cssCodeSplit:false,modulePreload:false,rollupOptions:{input:resolve('src/showcase.tsx'),
      output:{inlineDynamicImports:true,format:'es'}}}})
const chunks=output.filter(f=>f.type==='chunk')
const css=output.filter(f=>f.fileName.endsWith('.css')).map(f=>f.source).join('\n')
const license=output.find(f=>f.fileName.endsWith('.md'))?.source.toString()
if(!license||!css||chunks.length!==1)throw Error('单文件打包失败')
const code=chunks[0].code.replace(/<\/script/gi,'<\\/script').replace(/\r\n?/g,'\n')
const hash=createHash('sha256').update(code).digest('base64')
const doc='<!doctype html><html lang="zh-CN" class="gh-viewing"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; base-uri \'none\'; form-action \'none\'; connect-src \'none\'; worker-src blob:; script-src \'sha256-'+hash+'\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:">'+
  '<title>公论 · 消息图与消息表 | 模拟讨论</title><style>'+css+'</style></head><body><main id="root">正在打开公论演示…</main>'+
  '<template id="licenses">'+license.replaceAll('&','&amp;').replaceAll('<','&lt;')+'</template><script type="module">'+code+'</script></body></html>'
if(/[a-z]:[\\/]users[\\/]|sk-(?:proj-)?[a-zA-Z0-9_-]{32,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(doc))throw Error('检查本地路径或私密材料。')
writeFileSync(resolve(process.argv[2]||'showcase.html'),doc)
console.log('Built self-contained HTML',Buffer.byteLength(doc),output.map(f=>f.fileName))

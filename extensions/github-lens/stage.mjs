// Stage only build artifacts and the local service. Never copy profiles,
// .env files, model output, browser records or the Windows credential store.
import {readFileSync,mkdirSync,writeFileSync,readdirSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {liveFiles,bindChannel} from './helper/link-channel.mjs'
import {publicDirectory} from './helper/contributions.mjs'

const root=fileURLToPath(new URL('.',import.meta.url))
if(!process.argv[2])throw Error('请指定一个未使用的输出目录。')
const dest=resolve(process.argv[2])
const view=process.argv.includes('--view')
const community=process.argv.includes('--community')
const listing=[]
function include(file,to=file){
  let raw=readFileSync(join(root,file))
  if(community&&file==='dist/channel.json')raw=Buffer.from(JSON.stringify(publicDirectory))
  if(community&&file==='dist/manifest.json'){
    const m=JSON.parse(raw)
    bindChannel(m,publicDirectory)
    raw=Buffer.from(JSON.stringify(m,null,2)+'\n')
  }
  const text=raw.toString('utf8')
  if(/sk-(?:proj-)?[A-Za-z0-9_-]{32,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{25,}|AIza[\w-]{32,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|[A-Z]:[\\/]Users[\\/]/i.test(text))
    throw Error('检测到可能的本机路径或凭据，请检查 '+file)
  const contents=!file.startsWith('dist/')&&/\.(cmd|txt)$/.test(to)?Buffer.from(text.replace(/\r?\n/g,'\r\n')):raw
  listing.push({to,contents})
}
for(const file of ['manifest.json','channel.json','entry.js','background.js','index.html','studio.html','THIRD-PARTY.md'])
  include('dist/'+file,'插件/'+file)
for(const name of liveFiles)include('dist/offline/'+name,'插件/offline/'+name)
for(const file of readdirSync(join(root,'dist','assets')).sort()){
  if(!/^[\w.-]+\.(?:js|css|woff2?|svg|png)$/.test(file))throw Error('请检查新构建资源 '+file)
  include('dist/assets/'+file,'插件/assets/'+file)
}
for(const file of readdirSync(join(root,'dist','guides')).sort()){
  if(!/^[a-z]+\.json$/.test(file))throw Error('请检查随包示例 '+file)
  include('dist/guides/'+file,'插件/guides/'+file)
}
const development=view?[]:['manage-index.mjs','Manage-index.cmd','contributions.mjs','link-channel.mjs','channel-server.mjs']
for(const file of [...development,'writer-key.mjs','engine.mjs','audit.mjs','graph.mjs','publisher.mjs','server.mjs','providers.mjs','local.mjs','vault.mjs','Start.cmd','Set-OpenAI.cmd','Set-OpenAI.ps1'])
  include('helper/'+file,'本机服务/'+file)
if(!view)for(const file of ['prepare.mjs','worker.mjs','schema.sql','migrate-040.sql','migrate-050.sql','demo.mjs','demo-data.json'])
  include('helper/global/'+file,'本机服务/global/'+file)
if(!view)for(const file of ['TryAudit.cmd','Try.cmd','TryHN.cmd','TryShared.cmd','TryNetwork.cmd','Collect.cmd','network-preview.mjs',
  'shared-preview.mjs','社区部署.md','跨站方案.md'])include(file)
for(const file of ['TryView.cmd','preview.mjs','使用说明.txt','平台接入.md'])include(file)
include('src/example.json','示例/讨论.json')
include('examples/更新.jsonl','示例/更新.jsonl')
mkdirSync(dest)
for(const {to,contents} of listing){
  const path=join(dest,to)
  mkdirSync(dirname(path),{recursive:true})
  writeFileSync(path,contents,{flag:'wx'})
}
console.log('已准备 '+listing.length+' 个文件，位于 '+dest)

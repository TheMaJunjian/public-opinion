// Emit a clean deployment project, never deploy. The CDN directory is built
// from canonical validated records only. No source archives, credentials, repo
// content, symlinks or arbitrary files are copied into public assets.
import {fileURLToPath,pathToFileURL} from 'node:url'
import {join,resolve} from 'node:path'
import {mkdirSync,writeFileSync,readFileSync,lstatSync,copyFileSync,readdirSync,existsSync} from 'node:fs'
import {bundleReader} from '../link-channel.mjs'
import {addon} from '../../preview.mjs'
import {catalogFor,isKey,maxBytes,maxGraphs,validRows} from '../graph.mjs'

const source=fileURLToPath(new URL('.',import.meta.url))
const write=(path,text)=>writeFileSync(path,text,{flag:'wx'})
const config=(path,object)=>write(path,JSON.stringify(object,null,2)+'\n')
const control='/v1/*\n  Cache-Control: public, max-age=90, must-revalidate\n  X-Content-Type-Options: nosniff\n  X-Robots-Tag: noindex, nofollow\n'
export function readSnapshot(root){
  const folder=join(resolve(root),'v1')
  if(!lstatSync(folder).isDirectory())throw Error('请选择含 v1 的本地索引目录。')
  const records=new Map()
  for(const entry of readdirSync(folder,{withFileTypes:true})){
    const key=entry.name.slice(0,-5)
    if(!isKey(key)||!entry.name.endsWith('.json'))continue
    const path=join(folder,entry.name)
    if(!entry.isFile()||lstatSync(path).size>maxBytes)throw Error('索引文件类型或大小不正确。')
    const rows=JSON.parse(readFileSync(path,'utf8'))
    if(!validRows(rows))throw Error('索引包含不允许的字段。')
    records.set(key,rows)
    if(records.size>maxGraphs)throw Error('一次仅允许 4096 个分段。')
  }
  if(!records.size)throw Error('未找到关系索引。请先在本机生成。')
  return records
}
export function prepare(mode,target,argument){
  if(!target||!['static','live','offline'].includes(mode)||!argument)
    throw Error('用法：node prepare.mjs static 或 offline <新目录> <含 v1 的索引目录>，或 live <新目录> <D1 UUID 或 local>。')
  const dest=resolve(target)
  if(existsSync(dest))throw Error('输出目录已存在，请使用新目录。')
  if(mode==='offline'){
    const data=argument==='--examples'?
      new Map(Object.entries(JSON.parse(readFileSync(join(source,'demo-data.json'),'utf8')))):readSnapshot(argument)
    bundleReader(addon,dest,data)
    return {mode,count:data.size,dest}
  }
  const live=mode==='live'
  if(live&&argument!=='local'&&!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(argument))
    throw Error('需要有效的 D1 数据库 UUID。')
  const records=live?new Map():readSnapshot(argument)
  const assets=join(dest,'assets'),folder=join(assets,'v1')
  mkdirSync(dest)
  mkdirSync(assets);mkdirSync(folder)
  write(join(assets,'_headers'),control)
  const settings={name:live?'gonglun-live-index':'gonglun-static-index',compatibility_date:'2026-10-01',
    workers_dev:true,preview_urls:false,assets:{directory:'./assets',not_found_handling:'none',html_handling:'none'}}
  if(live){
    settings.main='src/worker.mjs'
    settings.vars={INDEX_MODE:'read-only'}
    settings.observability={enabled:false}
    settings.ratelimits=[
      {name:'READ_BUDGET',namespace_id:'73411',simple:{limit:240,period:60}},
      {name:'SUBMIT_BUDGET',namespace_id:'73413',simple:{limit:4,period:60}},
      {name:'WRITE_BUDGET',namespace_id:'73412',simple:{limit:12,period:60}}
    ]
    settings.d1_databases=[{binding:'DB',database_name:'gonglun-index',
      database_id:argument==='local'?'00000000-0000-4000-8000-000000000000':argument}]
    mkdirSync(join(dest,'src'))
    copyFileSync(join(source,'worker.mjs'),join(dest,'src','worker.mjs'))
    for(const file of ['schema.sql','migrate-040.sql','migrate-050.sql'])copyFileSync(join(source,file),join(dest,file))
    copyFileSync(join(source,'..','contributions.mjs'),join(dest,'contributions.mjs'))
    copyFileSync(join(source,'..','graph.mjs'),join(dest,'graph.mjs'))
    // No dynamic code or database work for the bootstrap. Every prefix can
    // receive the first new index at any time, including a previously empty one.
    write(join(folder,'list.json'),JSON.stringify({parts:'1'.repeat(256)}))
  }else{
    const {directory,buckets}=catalogFor(Array.from(records.keys()).sort())
    write(join(folder,'list.json'),JSON.stringify(directory))
    for(const [prefix,group] of buckets)write(join(folder,'b'+prefix+'.json'),JSON.stringify(group))
    for(const [key,rows] of records)write(join(folder,key+'.json'),JSON.stringify(rows))
  }
  config(join(dest,'wrangler.json'),settings)
  config(join(dest,'package.json'),{private:true,type:'module',devDependencies:{wrangler:'4.177.0'}})
  write(join(dest,'.gitignore'),'.dev.vars*\n.env*\n.wrangler/\nnode_modules/\n')
  return {mode,count:records.size,dest}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const r=prepare(...process.argv.slice(2))
  console.log((r.mode==='live'?'已准备实时目录':r.mode==='offline'?'已将 '+r.count+' 个分段加入离线插件':'已准备 '+r.count+' 个静态分段')+'。仅生成本地文件，尚未上传。')
}

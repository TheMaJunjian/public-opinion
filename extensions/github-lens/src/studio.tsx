import {createRoot} from 'react-dom/client'
import {lazy,Suspense,useEffect,useRef,useState} from 'react'
import type {ExportData} from '../../../frontend/src/api/client'
import {normalizeTheme,getThemeSettings} from '../../../frontend/src/theme/theme'
import {validateExportForViewing} from '../../../frontend/src/utils/exportArchive'
import {isPlainLocalFile} from '../../../frontend/src/utils/localCommentReview'
import {blankDiscussion,ingest} from './ingest'
import {getHistory,readWork,workWriter,type Meta} from './storage'
import {readSourceFile,parseSource,sourceLimits,type SourceBatch} from './inputs'
import {selectedPage,initialRecipe,webInput,type Recipe,type WebPage} from './webInput'
import {History} from './Dialogs'
import type {Opened} from './Workbench'
import type {InputReader,InputSnapshot} from './readers'
import '../../../frontend/src/index.css'
import '../../../frontend/src/theme/index.css'
import './style.css'
import './studio.css'
import example from './example.json'

if(location.search==='?trial=1')window.history.replaceState(null,'',location.pathname)
const Workbench=lazy(()=>import('./Workbench'))
const reason=(e:unknown)=>e instanceof Error?e.message:'无法打开，请重新选择。'
const modes=[['live','直播主持'],['file','打开文件'],['web','读取网页']] as const
type Mode=typeof modes[number][0]
const fields: Array<[keyof Recipe,string,string]>=[
  ['row','发言元素','.comment'],['id','编号属性','id 或 data-id'],['body','正文元素','留空取整条发言'],
  ['author','作者元素','可选'],['reply','回复目标属性','可选，如 data-parent']
]
const rememberKey=(host:string)=>'gonglun.selector.v1:'+host
function savedRecipe(host:string):Recipe {
  try {
    const data=JSON.parse(localStorage.getItem(rememberKey(host))??'null')
    if(data&&fields.every(([key])=>typeof data[key]==='string'))return data
  } catch { /* Local storage may be disabled. */ }
  return initialRecipe
}

function WebForm({page,drafts,start,attach}:{
  page:WebPage
  drafts:Meta[]
  start:(batch:SourceBatch,reader:InputReader,previous?:Meta)=>void
  attach:(reader:InputReader,previous?:Meta)=>void
}) {
  const previous=drafts.find(row=>row.url===page.source)
  const [destination,choose]=useState('')
  const selected=drafts.find(row=>row.key===destination)
  const [recipe,edit]=useState(()=>savedRecipe(page.host))
  const [sample,inspect]=useState<InputSnapshot>()
  const [error,warn]=useState('')
  const [busy,load]=useState(false)
  const [persist,remember]=useState(()=>recipe!==initialRecipe)
  const reader=webInput(page,recipe)
  const preview=async()=>{
    load(true);warn('');inspect(undefined)
    try {inspect(await reader.read(new AbortController().signal))}
    catch(e){warn(reason(e))}
    finally{load(false)}
  }
  function open(meta?:Meta,defer=false) {
    if(!sample)return
    try {
      if(persist)localStorage.setItem(rememberKey(page.host),JSON.stringify(recipe))
      else localStorage.removeItem(rememberKey(page.host))
    }catch{warn('浏览器未能保存选择器。')}
    if(defer)attach(reader,meta)
    else start(sample.batch,reader,meta)
  }
  return <>
    <p>从 <b>{page.host}</b> 读取已显示的发言。填写 CSS 选择器，预览后再打开。</p>
    <div className="gv-fields">
      {fields.map(([key,label,hint])=><label key={key}>{label}
        <input disabled={busy} placeholder={hint} value={recipe[key]} maxLength={200} onChange={e=>{
          edit({...recipe,[key]:e.currentTarget.value});inspect(undefined);warn('')
        }}/>
      </label>)}
      <label className="gv-remember"><input type="checkbox" checked={persist} onChange={e=>remember(e.target.checked)}/>记住本站规则</label>
    </div>
    {sample&&<section className="gv-sample"><b>读到 {sample.batch.messages.length} 条{sample.partial?' · 已跳过缺少编号或正文的发言':''}</b>
      {sample.batch.messages.slice(0,3).map(p=><p key={p.id}>{p.author||p.id}　{p.text.slice(0,110)}</p>)}</section>}
    {error&&<p role="alert">{error}</p>}
    <div className="ln-row">
      <button className="gv-secondary" disabled={busy} onClick={()=>void preview()}>{busy?'正在读取…':'读取预览'}</button>
      {sample&&previous&&<button className="gv-primary" title={previous.title} onClick={()=>open(previous)}>继续并更新工作稿</button>}
      {sample&&<button className={previous?'gv-secondary':'gv-primary'} onClick={()=>open()}>{previous?'另开一份':'打开消息图'}</button>}
    </div>
    {sample&&<details>
      <summary>先筛选发言，或接到已有讨论</summary>
      <label>目标工作稿<select value={destination} onChange={e=>choose(e.target.value)}>
        <option value="">新建空白讨论</option>
        {drafts.map(row=><option key={row.key} value={row.key}>{row.title} · {new Date(row.updated).toLocaleString('zh-CN')}</option>)}
      </select></label>
      <p>先连接，不写入预览内容。打开工作稿后点「消息来源」更新或跟读。如需先筛选，请先打开「直播主持」。</p>
      <button className="gv-secondary" disabled={!!destination&&!selected} onClick={()=>open(selected,true)}>连接网页</button>
    </details>}
  </>
}

function Studio(){
  const [mode,select]=useState<Mode>(location.hash.startsWith('#tab=')?'web':'live')
  const [opened,view]=useState<Opened>()
  const [page,setPage]=useState<WebPage>()
  const [history,showHistory]=useState(false)
  const [recent,list]=useState<Meta[]>([])
  const [title,setTitle]=useState('')
  const [text,setText]=useState('')
  const [busy,loading]=useState(false)
  const [saving,setSaving]=useState(false)
  const [error,warn]=useState('')
  const picker=useRef<HTMLInputElement>(null)
  const lock=useRef(false)
  const initial=useRef(location.hash)
  function refresh() {
    void getHistory().then(all=>list(all.filter(row=>row.kind==='work'))).catch(()=>warn('无法读取本机工作稿。'))
  }
  useEffect(()=>{
    void selectedPage(initial.current).then(setPage).catch(()=>setPage(undefined))
    refresh()
    if(/^#work:[a-f0-9-]{36}$/.test(initial.current))void run(async()=>{
      const meta=(await getHistory()).find(m=>m.key===initial.current.slice(1)&&m.kind==='work')
      if(!meta)throw Error('这份工作稿已移除。')
      await resume(meta)
    })
  },[])
  useEffect(()=>{
    document.documentElement.classList.toggle('gh-viewing',!!opened)
    document.title=opened?opened.data.scope.title+' · 公论视图':'公论视图'
    window.dispatchEvent(new Event('resize'))
  },[opened])
  async function run(job:()=>Promise<void>){
    if(lock.current)return
    lock.current=true
    loading(true);warn('')
    try{await job()}catch(e){warn(reason(e))}
    finally{lock.current=false;loading(false)}
  }
  async function present(data:ExportData,{meta,original,webSource,changed}:{
    meta?:Meta;original?:InputReader;webSource?:string;changed?:boolean
  }={}){
    if(!isPlainLocalFile(data))throw Error('请打开普通公论本地讨论。会议文件请在公论网站中打开。')
    const url=meta?.url??webSource??'local:'+crypto.randomUUID()
    const ref={current:meta}
    const write=workWriter(url,m=>{ref.current=m},meta)
    if(!meta||changed)await write(data)
    const id=ref.current!.key
    window.history.replaceState(null,'','#'+id)
    view({data,original,discussionLayoutId:id,excerpts:new Map(),warn,save:async next=>{
      setSaving(true)
      try{await write(next);warn('')}
      catch(e){warn('未能保存工作稿。'+reason(e));throw e}
      finally{setSaving(false)}
    },back:()=>{
      window.history.replaceState(null,'',location.pathname+(initial.current.startsWith('#tab=')?initial.current:''))
      view(undefined);warn('');refresh()
    }})
    setText('');showHistory(false);setTitle('')
  }
  async function resume(meta:Meta,original?:InputReader){
    const file=await readWork(meta)
    await present(file.data,{meta:file.meta,original})
  }
  async function openBatch(batch:SourceBatch,original?:InputReader,previous?:Meta) {
    if(previous&&(!original||previous.url!==batch.source))throw Error('网页与工作稿来源不匹配。')
    const file=previous?await readWork(previous):undefined
    const result=await ingest(file?.data??blankDiscussion(batch.title||batch.source),batch)
    await present(result.data,{meta:file?.meta,original,webSource:original?batch.source:undefined,changed:result.data!==file?.data})
    if(result.conflicts)warn(result.conflicts+' 条发言已变更，保留工作稿原文。')
  }
  async function openFile(file:File){
    if(file.size>sourceLimits.bytes)throw Error('文件超过 16 MiB，请分批导入。')
    if(/\.json$/i.test(file.name)){
      const raw=await file.text()
      let value
      try{value=JSON.parse(raw)}catch{throw Error('JSON 格式无效，请检查文件内容。')}
      if(value?.format==='gonglun-view-3'){
        if(value.formatVersion!==5)throw Error('请先在公论本体中转换为最新版阅览文件。')
        return present(validateExportForViewing(value).data)
      }
      return openBatch(parseSource(raw))
    }
    return openBatch(await readSourceFile(file))
  }
  if(opened)return <Suspense fallback={<div className="ln-loading">正在打开公论工作台…</div>}>
    {(error||saving)&&<div role="status" className="gl-notice">{saving?'正在保存工作稿…':error}</div>}
    <Workbench opened={opened} zoom={1} embedded={{
      left:<span className="gl-capture-caption" title={opened.data.scope.title}>{opened.data.scope.title}</span>,
      right:<button className="gv-return" disabled={saving} title="回到公论视图首页" onClick={opened.back}>本机工作稿</button>
    }}/>
  </Suspense>
  return <div className="gv-home"><div className="gv-shell">
    <header><div className="gv-brand">
      <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
        <rect width="34" height="34" rx="10" fill="currentColor"/>
        <path d="M10 17 24 9M10 17 24 25" stroke="#9be8ca" strokeWidth="2"/>
        <g fill="#e7fff3"><circle cx="10" cy="17" r="3.3"/><circle cx="24" cy="9" r="3"/><circle cx="24" cy="25" r="3"/></g>
      </svg>公论视图</div>
      <button className="gv-plain" onClick={()=>showHistory(true)}>管理本机记录</button>
    </header>
    <section className="gv-main">
      <div className="gv-intro"><h1>打开一场讨论</h1>
        <p>把不同地方的发言放进同一张消息图，沿着回复和引用读下去。</p></div>
      <div className="gv-panel">
        <div className="gv-tabs" role="group" aria-label="选择来源">
          {modes.map(([key,name])=><button key={key} aria-pressed={mode===key} onClick={()=>{select(key);warn('')}}>{name}</button>)}
        </div>
        <fieldset className="gv-mode" disabled={busy}>
          {mode==='live'&&<>
            <label>讨论标题<input placeholder="例如，开源项目每周答疑" maxLength={160} value={title}
              onChange={e=>setTitle(e.target.value)} onKeyDown={e=>{
                if(e.key==='Enter'&&!e.nativeEvent.isComposing)void run(()=>present(blankDiscussion(title.trim()||'直播讨论')))
              }}/></label>
            <p>打开后点「直播主持」，从窗口、弹幕文件或粘贴文字中挑选发言。主窗口只展示已上屏的内容。</p>
            <div className="ln-row"><button className="gv-primary" onClick={()=>void run(()=>present(blankDiscussion(title.trim()||'直播讨论')))}>新建讨论</button>
              <button className="gv-plain" onClick={()=>void run(()=>openBatch(example))}>用示例试一试 →</button></div>
          </>}
          {mode==='file'&&<>
            <p>公论阅览文件或其他平台导出的通用 JSON、JSONL。打开后可继续接入原帖更新和直播弹幕。</p>
            <div><button className="gv-primary" onClick={()=>picker.current?.click()}>选择文件</button></div>
            <input ref={picker} hidden type="file" aria-label="打开讨论文件" accept=".json,.jsonl" onChange={e=>{
              const file=e.target.files?.[0];e.target.value='';if(file)void run(()=>openFile(file))
            }}/>
            <details><summary>粘贴通用数据或查看格式</summary>
              <p>每场讨论使用唯一的 source。每条发言提供 id 和 text，可选 author、time、replyTo、quotes。</p>
              <textarea aria-label="通用发言数据" rows={8} spellCheck={false} value={text} onChange={e=>setText(e.target.value)} placeholder="粘贴 JSON 数据"/>
              <div className="ln-row"><button className="gv-secondary" onClick={()=>setText(JSON.stringify(example,null,2))}>填入示例</button>
                <button className="gv-primary" disabled={!text.trim()} onClick={()=>void run(()=>openBatch(parseSource(text)))}>打开消息图</button></div>
            </details>
          </>}
          {mode==='web'&&(page?<WebForm page={page} drafts={recent}
            attach={(original,meta)=>void run(()=>meta?resume(meta,original):present(blankDiscussion(page.host),{original,webSource:page.source}))}
            start={(batch,reader,previous)=>void run(()=>openBatch(batch,reader,previous))}/>:
            <><p>在 GitHub 讨论、议题、拉取请求对话页或 Hacker News 主题页，点右下角「公论」即可打开。</p>
              <p>在其他网页点浏览器工具栏的「公论视图」，填写发言和编号的选择规则，再预览内容。也可以按 <kbd>Alt + Shift + G</kbd>。</p></>)}
        </fieldset>
        {error&&<div className="gv-error" role="alert">{error}</div>}
      </div>
    </section>
    {recent.length>0&&<section className="gv-recent"><h2>继续工作稿</h2>
      {recent.slice(0,5).map(row=><button key={row.key} disabled={busy} onClick={()=>void run(()=>resume(row))}>
        <bdi>{row.title}</bdi><span>{new Date(row.updated).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}　→</span>
      </button>)}</section>}
    <footer>工作稿保存在本机浏览器中。卸载插件前，请下载需要保留的讨论。</footer>
  </div>
    {history&&<History url="" clear={refresh} close={()=>showHistory(false)} resume={row=>void run(()=>resume(row))}/>}
  </div>
}

try{
  const theme=normalizeTheme(localStorage.getItem('gonglun.theme'))
  document.documentElement.dataset.appearance=theme
  document.documentElement.dataset.theme=getThemeSettings(theme).base
}catch{/* Use the bundled default theme. */}
createRoot(document.getElementById('root')!).render(<Studio/>)

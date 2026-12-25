import {dialogStyles} from '../../../frontend/src/components/dialogStyles'
import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import {batchesFor,issueLinkOnly,type Batch,type Notes} from './batches'
import type {Thread} from './capture'
import type {Channel} from './shared'
import {communityEnabled} from '../helper/contributions.mjs'
import {sameChannel} from '../helper/graph.mjs'
import {sharingFor} from './consent.mjs'
import {check,type Status,type Model} from './transport'
import {getHistory,forget,MAX_CACHE,type Meta,readWork} from './storage'
import {modelRequest} from '../helper/engine.mjs'
import {auditRequest} from '../helper/audit.mjs'
import {makePacket,canShareThread,coverageInfo,matches,findings,type Review} from './quality'

export function Modal({title,close,children}:{title:string;close:()=>void;children:ReactNode}){
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const d=dialog.current
    d?.showModal()
    return ()=>d?.close()
  },[])
  return <dialog className="ln-modal" ref={dialog} onCancel={close} aria-label={title}>
    <div className="ln-row ln-head" style={dialogStyles.header}><h2 className="ln-fill">{title}</h2><button className="ln-plain" aria-label="返回" onClick={close}>✕</button></div>
    {children}
  </dialog>
}
export function Models({thread,notes,run,close,channel,only,review,goal,onGoal,shareDefault}:{
  thread:Thread;notes:Notes;channel?:Channel;only:boolean;review?:Review;shareDefault:boolean;goal:string;onGoal:(value:string)=>void
  run:(options:Model,batches:Batch[],confirmed:boolean,share:boolean)=>void;close:()=>void
}){
  const [status,setStatus]=useState<Status|null>(),[cloud,cloudSet]=useState(false)
  const [model,setModel]=useState(''),[accepted,setAccepted]=useState(false)
  const [replace,setReplace]=useState(false)
  // The current run and the preference for future runs are independent.
  // Refreshing a model must not silently change either checkbox.
  const [share,setShare]=useState(shareDefault),[remember,rememberShare]=useState(shareDefault)
  const [saving,setting]=useState(false),[saveError,failed]=useState(false)
  const {limited,gaps,label}=coverageInfo(thread)
  const packet=useMemo(()=>makePacket(thread,goal),[thread,goal])
  const writable=!only&&!!channel&&(communityEnabled(channel)||sameChannel(channel,status?.writer))&&canShareThread(thread)
  const refresh=()=>{
    setStatus(undefined)
    setAccepted(false)
    check().then(next=>{setStatus(next);setModel(next.models[0]??'')}).catch(()=>setStatus(null))
  }
  useEffect(refresh,[])
  useEffect(()=>{
    // Respect revocation in another tab without opting an already open
    // confirmation dialog into sharing in the background.
    if(!shareDefault){setShare(false);rememberShare(false)}
  },[shareDefault])
  async function submit(){
    if(!allowed||saving)return
    if(writable&&channel&&remember!==shareDefault){
      setting(true)
      try{await chrome.storage.local.set({shareConsent:remember?sharingFor(channel):''})}
      catch{failed(true);return}
      finally{setting(false)}
    }
    run(selected,only?[]:batches,cloud&&accepted,writable&&share)
  }
  const {batches,cut}=useMemo(()=>batchesFor(thread,new Set(Object.values(notes)
    .filter(n=>!replace||n.reviewed||n.edited).map(n=>n.id))),[thread,notes,replace])
  const count=batches.reduce((sum,b)=>sum+b.posts.length,0)
  const selected:Model={provider:cloud?'openai':'local',model:cloud?(status?.apiModel??''):model}
  const reuse=!only&&review&&matches(review,thread,selected,goal)&&!findings(review).blocked
  const sample=useMemo(()=>[...(!reuse?[auditRequest(packet).input]:[]),
    ...(!only?batches.map(b=>modelRequest(b).input):[])].join('\n\n'),[batches,only,packet,reuse])
  const allowed=status?.captureAudit&&(only||status.relationsOnly&&count>0)&&!status.busy&&
    (cloud?thread.publicSource&&status.configured&&accepted:!!model)
  return <Modal title={only?'审核采集结果':'整理并用公论打开'} close={close}>
    <div className="ln-switch">
      <button aria-pressed={!cloud} onClick={()=>{cloudSet(false);setAccepted(false)}}>本地 · Ollama</button>
      <button aria-pressed={cloud} onClick={()=>{cloudSet(true);setAccepted(false)}}>云端 · OpenAI</button>
    </div>
    <div className="ln-row">
      {!cloud?<select aria-label="本地模型" className="ln-fill" value={model} onChange={e=>setModel(e.target.value)}>
        {!model&&<option>没有可用的本地模型</option>}
        {status?.models.map(m=><option key={m}>{m}</option>)}
      </select>:<strong className="ln-fill">{status?.apiModel??'OpenAI'}</strong>}
      <button className="ln-link" onClick={refresh}>刷新模型</button>
    </div>
    {!status?<div className="ln-alert">{status===null?'未连接本机服务。请双击「本机服务」中的 Start.cmd，再点刷新模型。无需服务也能查看原文图、导入和导出。':'正在连接本机服务…'}</div>:
      !status.captureAudit||(!only&&!status.relationsOnly)?<div className="ln-alert">本机服务版本不匹配。请关闭旧服务，启动同一版本的 Start.cmd。</div>:
      cloud&&!thread.publicSource?<div className="ln-alert">未确认原页公开，仅允许本地处理。</div>:
      status.busy?<div className="ln-alert">本机服务忙，请稍后刷新。</div>:cloud&&!status.configured?
        <div className="ln-alert">请先在本机运行 Set-OpenAI.cmd 录入密钥。密钥不进入插件。</div>:
        !cloud&&!model?<div className="ln-alert">{status.online?'请先在 Ollama 中安装对话模型。':'请先启动 Ollama。'}</div>:null}
    <div className="ln-section ln-review">
      <b>{reuse?'复用本页刚才的采集审核':only?'仅审核采集，不建立关系':'先审核采集，再建立关系'}</b>
      <p>抽查标题和 {packet.samples.length} 条发言的节选，检查网页控件和发言拼接。模型看不到未加载的内容。{!only&&'发现明显异常时暂停整理。'}</p>
      <label>预期主题（选填，可检查链接是否贴错）
        <input type="text" maxLength={160} placeholder="例如　是否需要披露用 AI 编写的代码" value={goal}
          onChange={e=>{onGoal(e.target.value);setAccepted(false)}}/>
      </label>
      <p>{label}{thread.section?' · 本次处理第 '+thread.section.number+' 段':''}</p>
      {!!thread.audit?.recovered&&<p>包含来自公开列表的文字，按来源单列在页内发言之后。本次不共享。</p>}
      {!!thread.audit?.media&&<p>仅有媒体的内容保留原帖入口，不参与文字整理。</p>}
      {limited&&<p className="ln-alert">{gaps.join('。')}。{writable?'仅整理和共享已核对的可见文字关系，不读取被隐藏的发言。':'将继续处理可用文字，保留缺口提示，本次不共享。'}</p>}
    </div>
    {!only&&<div className="ln-section">
      <b>{count?count+' 条待整理 · '+batches.length+' 批':'已经有全部可用结果'}</b>
      <p>AI 只选择关系类型、目标和依据行号。消息图和消息表都保留原文。</p>
      <p>{thread.section?'当前分段':'当前页面'}共 {thread.posts.filter(p=>!p.contextOnly).length} 条，已有 {Object.keys(notes).length} 条整理。只含引用的发言保留原文关系。
      {thread.posts.some(p=>issueLinkOnly(p.own))&&'单独的议题关闭关键词保留原文，不据此判断问题已解决。'}
      {thread.section&&thread.section.number>1&&'首帖节选可作为上下文，不重复整理。'}
      {cut.size>0&&'有 '+cut.size+' 条长文仅向模型提供节选，正文仍显示原文。'}</p>
      {Object.keys(notes).length>0&&<label className="ln-check">
        <input type="checkbox" checked={replace} onChange={e=>{setReplace(e.target.checked);setAccepted(false)}}/>重新整理已有结果，独立的工作稿不受影响
      </label>}
    </div>}
    {writable&&<div className="ln-section">
      <label className="ln-check"><input type="checkbox" checked={share} onChange={e=>setShare(e.target.checked)}/>本次整理完成后，向{channel.scope!=='public'?'此社区':channel.origin.startsWith('https:')?'公共目录':'本机目录'}共享本次关系和依据行号</label>
      <label className="ln-check"><input type="checkbox" checked={remember} onChange={e=>rememberShare(e.target.checked)}/>下次在同一目录整理时默认勾选共享</label>
      {saveError&&<p role="alert">未能保存偏好，本次没有开始整理。</p>}
      <p>{channel.origin} 将收到页面与消息校验值、句序和关系编号。可关联到公开发言。只共享通过校验的结果和必要的关联目标。目录不接收正文、姓名、密钥和个人笔记。请确认你有权共享。{communityEnabled(channel)&&'所有整理者都能新增关系，已共享的关系不会被覆盖。'}</p>
    </div>}
    {cloud?<div className="ln-section">
      <p>{only?'只发送标题、预期主题和抽样节选':reuse?'只发送整理批次的标题、正文、上下文和编号':'先发送标题、预期主题和抽样节选。审核未发现明显问题时，继续发送整理批次的标题、正文、上下文和编号'}。使用 OpenAI API 额度。文字可能含人名、链接或代码，请勿提交敏感信息。</p>
      {(only||count>0)&&<details><summary>检查将发送的文字 · {sample.length.toLocaleString()} 字符</summary><pre>{sample}</pre></details>}
      <label className="ln-check"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/>我确认这次发送范围并使用 API 额度</label>
    </div>:<p>只连接本机 Ollama，不会自动改用云端。审核本身不改动原文或关系。</p>}
    <footer className="ln-row">
      <button className="ln-secondary" onClick={close}>取消</button>
      <button className="ln-primary" disabled={!allowed||saving} onClick={()=>void submit()}>
        {only?(cloud?'发送样本并审核':'本地审核'):(cloud?'发送并整理':'本地整理')+' '+count+' 条'}
      </button>
    </footer>
  </Modal>
}
export function sizeText(bytes:number){
  return bytes<1024?bytes+' B':bytes<1048576?(bytes/1024).toFixed(1)+' KiB':(bytes/1048576).toFixed(1)+' MiB'
}

export function History({url,clear,close,resume}:{url:string;clear:(kind:Meta['kind'])=>void;close:()=>void;resume:(m:Meta)=>void}){
  const [history,setHistory]=useState<Meta[]>(),[error,setError]=useState('')
  const [pending,ask]=useState(''),[query,setQuery]=useState('')
  const load=()=>{getHistory().then(setHistory).catch(()=>setError('浏览器存储不可用。'))}
  useEffect(load,[])
  const remove=async(item:Meta)=>{
    if(pending!==item.key){ask(item.key);return}
    try{await forget(item.key,item.version);if(!url||item.url===url)clear(item.kind);ask('');load()}catch{setError('记录已变更，请刷新后再试。')}
  }
  const backup=async(item:Meta)=>{
    try{
      const {data}=await readWork(item)
      const a=document.createElement('a')
      a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
      a.download='gonglun-'+item.key.slice(5,13)+'.json'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),30000)
    }catch{setError('无法读取工作稿。')}
  }
  const total=(kind:Meta['kind'])=>sizeText((history??[]).filter(row=>row.kind===kind).reduce((s,row)=>s+row.bytes,0))
  const visible=history?.filter(m=>(m.title+' '+m.url).toLowerCase().includes(query.trim().toLowerCase()))
  return <Modal title="本机记录" close={close}>
    <div className="ln-section">
      <b>缓存 {total('cache')} / {sizeText(MAX_CACHE)}　·　工作稿 {total('work')}</b>
      <p>大小按压缩后的内容统计。只自动淘汰旧缓存。工作稿可能包含原文，卸载或清除浏览器数据前请下载备份。</p>
    </div>
    {error&&<div className="ln-alert">{error}</div>}
    {(history?.length??0)>4&&<input type="search" className="ln-filter" aria-label="筛选记录" placeholder="按标题或仓库筛选" value={query} onChange={e=>setQuery(e.target.value)}/>}
    <div className="ln-history">
      {visible?.length===0&&<p>暂无匹配的记录。</p>}
      {visible?.map(item=><div className="ln-row" key={item.key}>
        <div className="ln-fill">
          {/^https:\/\/(?:github\.com|news\.ycombinator\.com)\//.test(item.url)
            ? <><a href={item.url} target="_blank" rel="noopener noreferrer">{item.title} ↗</a>
              <div>{item.url.replace('https://github.com/','')}</div></>
            : <b>{item.title}</b>}
          <small>{item.kind==='work'?'工作稿':'关系缓存'} · {item.count} 条 · {sizeText(item.bytes)} · {new Date(item.updated).toLocaleString('zh-CN')}</small>
          {pending===item.key&&<div className="ln-alert">{item.kind==='work'?'删除工作稿后无法恢复本地批注。':'删除后可能需要重新整理。'}</div>}
        </div>
        {item.kind==='work'&&<div>
          {(!url||item.url===url)&&<button className="ln-link" onClick={()=>resume(item)}>打开</button>}
          <button className="ln-link" onClick={()=>backup(item)}>备份</button>
        </div>}
        <button className="ln-plain" onClick={()=>remove(item)}>{pending===item.key?'确认删除':'删除'}</button>
      </div>)}
    </div>
  </Modal>
}

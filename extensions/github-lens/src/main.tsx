import {normalizeTheme,getThemeSettings} from '../../../frontend/src/theme/theme'
import {readerOnly} from './edition'
import {createRoot} from 'react-dom/client'
import {useState,useRef,useEffect,useLayoutEffect,lazy,Suspense,type ChangeEvent} from 'react'
import '../../../frontend/src/index.css'
import '../../../frontend/src/theme/index.css'
import './style.css'
import {coverageNotice} from './quality'
import type {Thread} from './capture'
import {batchesFor,type Notes,type Batch} from './batches'
import {sectionUrl} from './pages'
import {makeDocument,linksOf} from './document'
import {matchRows,encodeRows,withinBranch,unpublished,type Lookup} from './shared'
import {hash,maxRows,pageKey,sameChannel} from '../helper/graph.mjs'
import {appendReadings,communityEnabled} from '../helper/contributions.mjs'
import {approved,consentFor,sharingFor} from './consent.mjs'
import {dataId,identify,pack,restoreLocal,readShared,type Fingerprints} from './reuse'
import {getSaved,save,getHistory,readWork,workWriter,type Meta} from './storage'
import {read,close,organize,publish,reviewCapture,verifyCapture,type Model} from './transport'
import {coverageInfo,canShareThread,makePacket,matches,findings,type Review} from './quality'
import {Quality} from './QualityPanel'
import {compareIssue,issueEndpoint,missingPublicPosts} from './issueCount'
import {Branches} from './Branches'
import {listed,loadGuide,mightHaveMore,GuideJump,pairsAcross,type Guide} from './Guide'
import {Models,History,Modal,sizeText} from './Dialogs'
import type {Opened} from './Workbench'
import {pageInput} from './readers'
const Workbench=lazy(()=>import('./Workbench'))

try{
  const theme=normalizeTheme(localStorage.getItem('gonglun.theme'))
  document.documentElement.dataset.appearance=theme
  document.documentElement.dataset.theme=getThemeSettings(theme).base
}catch{/* The bundled page defaults to the app's paper appearance. */}
type Panel='review'|'models'|'history'|'import'|'share'|null
interface Session {thread:Thread;index:Fingerprints;lookup:Lookup;shared:Notes}
const knownRows=(lookup:Lookup)=>Math.max(lookup.rows?.length??0,lookup.packaged?.length??0)
const checked=(thread:Thread,index:Fingerprints,lookup:Lookup):Session=>({
  thread,index,lookup,shared:matchRows(thread,index,lookup.rows)
})
const coverage=(t:Thread)=>t.posts.filter(p=>!p.contextOnly).length+(t.expected&&!t.section?' / '+t.expected:'')+' 条'+(coverageInfo(t).limited?'可见':'发言')
const reuseInfo=(s:Session,all:Notes)=>{
  const used=Object.values(all).filter(n=>n.shared).length
  const local=Object.keys(all).length-used
  const remote=Object.values(all).filter(n=>n.shared&&s.lookup.source==='channel'&&s.shared[n.id]).length
  return [coverage(s.thread),remote?'社区关系索引 '+remote+' 条':'',used>remote?'示例关系索引 '+(used-remote)+' 条':'',
    local?'本机 '+local+' 条':'','未调用模型'].filter(Boolean).join(' · ')
}
const reason=(e:unknown)=>e instanceof Error?e.message:'暂时无法完成，请重试。'
const len=(notes:Notes)=>Object.keys(notes).length
const storageWarning='浏览器无法保存记录。请在关闭页面前导出公论文档。'
function Logo(){
  return <span className="ln-logo"><svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
    <rect width="32" height="32" rx="9" fill="#174f45"/>
    <path d="M8 16 23 8 M8 16 23 24" stroke="#b5e8d9" strokeWidth="2"/>
    <g fill="#d4f4e8"><circle cx="8" cy="16" r="3.9"/><circle cx="23" cy="8" r="3.5"/><circle cx="23" cy="24" r="3.5"/></g>
  </svg>公论</span>
}

function App(){
  const [stream,setStream]=useState<Thread>()
  const [session,setSession]=useState<Session>()
  const [opened,start]=useState<Opened>()
  const [refreshed,setRefreshed]=useState<Thread>()
  const [guide,setGuide]=useState<Guide>()
  const [drafts,setDrafts]=useState<Meta[]>([])
  const [notes,setNotes]=useState<Notes>({}),[incoming,setIncoming]=useState<Notes>({})
  const [panel,show]=useState<Panel>(null)
  const [review,setReview]=useState<Review>(),[goal,changeGoal]=useState('')
  const [message,notify]=useState(''),[error,warn]=useState(''),[storageError,storageWarn]=useState('')
  const [progress,report]=useState(''),[loading,load]=useState(false)
  const [saving,setSaving]=useState(false)
  const [fillPublic,allowPublic]=useState(true)
  const [auto,toggle]=useState(true)
  const [changingAuto,changeAuto]=useState(false)
  const [indexAllowed,markAllowed]=useState(false)
  const [settingIndex,changeIndex]=useState(false)
  const [shareDefault,markShare]=useState(false)
  const provider=session?.lookup.provider
  const [zoom,scale]=useState(1)
  const [bytes,size]=useState(0)
  const picker=useRef<HTMLInputElement>(null)
  const jump=useRef<((anchor:string)=>void)|null>(null)
  const task=useRef<AbortController|null>(null)
  const thread=session?.thread,index=session?.index
  const busy=!!progress||loading
  const dismiss=()=>show(null)
  const updateDrafts=async(url:string)=>{
    const items=await getHistory(url)
    setDrafts(items.filter(m=>m.kind==='work'))
    size(items.find(m=>m.kind==='cache')?.bytes??0)
  }
  // Expand and recover before building the model dialog. The cloud confirmation
  // covers exactly that new snapshot. A count or network failure is advisory.
  async function reload(section?:number,expand=false,view=false,intent?:'models'|'review'|'recover'|'enable'|'segment'|'reread',clear=false){
    if(task.current||loading)return
    const ac=new AbortController()
    const preparing=!!intent&&intent!=='enable'&&intent!=='segment'&&intent!=='reread'||expand
    const useList=!readerOnly&&(intent==='recover'||fillPublic&&preparing)
    if(preparing){
      task.current=ac
      report('正在补读原页，不调用模型…')
    }
    load(true);warn('');notify('');setReview(undefined)
    let advisory=''
    try{
      let source
      try{source=await read(section,!!session,expand,clear?[]:undefined)}
      catch(e){
        ac.signal.throwIfAborted()
        if(!expand)throw e
        source=await read(section,!!session)
      }
      // Continue as long as the native page is actually yielding new posts.
      for(let round=0;preparing&&source.thread.canExpand&&source.thread.publicSource&&round<2;round++){
        ac.signal.throwIfAborted()
        const before=source.thread.audit?.loaded
        if(before===thread?.audit?.loaded&&expand&&round===0)break
        report('原页已读 '+before+' 条，继续展开…')
        try{source=await read(section,true,true)}catch{break}
        if(source.thread.audit?.loaded===before)break
      }
      ac.signal.throwIfAborted()
      let comparison=thread?.url===source.thread.url&&!clear?thread.publicCount:undefined
      if(useList&&issueEndpoint(source.thread)){
        report('正在向 GitHub 核对并补读公开评论…')
        const timer=new AbortController()
        const handle=window.setTimeout(()=>timer.abort(),18000)
        const signal=AbortSignal.any([ac.signal,timer.signal])
        try{
          if(!comparison||intent==='recover'||expand)comparison=await compareIssue(source.thread,signal)
          const extra=await missingPublicPosts(source.thread,comparison.total,signal)
          if(extra.length){
            await verifyCapture(source.thread,signal)
            source=await read(section,true,false,extra)
          }
        }catch{
          ac.signal.throwIfAborted()
          advisory='公开列表暂时无法继续核对，沿用已读内容。'
        }finally{clearTimeout(handle)}
      }
      ac.signal.throwIfAborted()
      // The same whole-thread reader is available on ordinary public pages.
      // Confirm the final text scope in the model dialog, before any model request.
      const base=source.thread
      const first=(base.section?.number??1)===1
      if(first&&base.publicSource&&intent!=='segment'){
        const savedWhole=await getSaved(sectionUrl(base.url)).then(s=>s?.whole===true).catch(()=>false)
        const expandIndex=!!source.lookup.rows&&(!!base.section||!!base.canExpand||!!base.audit?.pending||
          knownRows(source.lookup)>base.posts.length||mightHaveMore(base))
        const wantsWhole=intent==='reread'||savedWhole||expandIndex||intent==='models'&&(!!base.section||!!base.canExpand)
        if(wantsWhole){
          task.current=ac
          try{
            const whole=await loadGuide(base,false,ac.signal,report,knownRows(source.lookup),!session&&source.lookup.open?setStream:undefined)
            if(whole.thread.posts.length>maxRows&&(intent==='models'||intent==='review')){
              const refreshed=await read(1,true)
              source=refreshed
              advisory='整帖超过 1,000 条，已切换到分段处理。已匹配部分无需再次整理。'
            }else source={thread:whole.thread,lookup:source.lookup}
          }catch(e){
            ac.signal.throwIfAborted()
            if(savedWhole&&intent==='models')throw Error('当前无法恢复整帖。为避免覆盖已存关系，请先展开原文重试。')
            // Expansion may have replaced the original partial DOM even on
            // overflow. Never reuse the stale first paint in that case.
            const refreshed=await read(1,true)
            if(refreshed.thread.url!==base.url)throw Error('原页已变化。请重新打开。')
            source={thread:refreshed.thread,lookup:{...refreshed.lookup,open:source.lookup.open}}
            advisory='整帖未能载入，当前仅处理本段。'+reason(e)
          }
        }
      }
      const {thread:t,lookup}=source,i=await identify(t)
      if(comparison&&issueEndpoint(t))t.publicCount=comparison
      const active=checked(t,i,lookup)
      if(typeof lookup.auto==='boolean')toggle(lookup.auto)
      markAllowed(lookup.enabled===true)
      let recovered:Notes={}
      try{
        const row=await getSaved(i.url)
        await updateDrafts(i.url)
        storageWarn('')
        if(row)recovered=restoreLocal(i,row)
      }catch{storageWarn(storageWarning)}
      if(thread&&index&&index.url===i.url&&storageError)recovered={...recovered,...restoreLocal(i,pack(thread,index,notes))}
      const current={...matchRows(t,i,lookup.packaged),...active.shared,...recovered}
      ac.signal.throwIfAborted()
      setSession(active);setNotes(current)
      window.scrollTo({top:0,left:0})
      if(advisory)warn(advisory)
      if(intent==='review'||intent==='models'){show(intent);return}
      if(view||(lookup.open||intent==='enable'&&lookup.auto)&&len(current))await generate(current,reuseInfo(active,current),active)
      else if(len(current))notify(reuseInfo(active,current))
    }catch(e){warn(ac.signal.aborted?'已停止补读，原页已加载的内容仍在。':reason(e))}
    finally{setStream(undefined);if(task.current===ac){report('');task.current=null}load(false)}
  }
  function prepare(intent:'models'|'review'){
    if(!thread||thread.posts.length>maxRows||busy||readerOnly)return
    const before=thread.audit
    const comparable=!!issueEndpoint(thread)&&fillPublic
    const retry=comparable&&!!thread.publicCount&&!!before&&!before.hidden&&!before.recovered&&
      !before.skipped&&thread.publicCount.total>before.loaded
    if((intent==='models'&&thread.section?.number===1&&thread.publicSource)||thread.canExpand&&thread.publicSource||comparable&&(!thread.publicCount||retry)||thread.partial&&!review)
      void reload(thread.section?.number??1,!!thread.canExpand&&!!thread.publicSource,false,intent)
    else show(intent)
  }
  async function rememberAutoShare(enabled:boolean){
    if(busy||settingIndex||!indexAllowed||readerOnly||!provider||!communityEnabled(provider))return
    changeIndex(true)
    try{
      await chrome.storage.local.set({shareConsent:enabled?sharingFor(provider):''})
      markShare(enabled)
    }catch{warn('未能保存共享偏好，请重新设置。')}
    finally{changeIndex(false)}
  }
  async function permission(enabled:boolean,alsoShare=false){
    if(busy||settingIndex||!provider)return
    changeIndex(true)
    try{
      const share=enabled&&alsoShare&&!readerOnly&&communityEnabled(provider)
      await chrome.storage.local.set({indexConsent:enabled?consentFor(provider):'',shareConsent:share?sharingFor(provider):''})
      markShare(share)
      markAllowed(enabled)
      await reload(thread?.section?.number??1,false,false,enabled?'enable':undefined)
    }catch{warn('浏览器未能保存设置，请重试。')}
    finally{changeIndex(false)}
  }
  useEffect(()=>{
    let active=true
    if(provider&&!readerOnly)void chrome.storage.local.get('shareConsent').then(r=>{
      if(active)markShare(r.shareConsent===sharingFor(provider))
    }).catch(()=>{})
    const changed=(state:Record<string,{newValue?:unknown}>,area:string)=>{
      if(area!=='local')return
      if(state.auto)toggle(state.auto.newValue!==false)
      if(provider&&state.shareConsent)markShare(state.shareConsent.newValue===sharingFor(provider))
      if(provider&&state.indexConsent)markAllowed(approved(provider,state.indexConsent.newValue))
    }
    chrome.storage.onChanged.addListener(changed)
    return ()=>{active=false;chrome.storage.onChanged.removeListener(changed)}
  },[provider?.origin,provider?.scope])
  useEffect(()=>{void reload();return ()=>task.current?.abort()},[])
  useLayoutEffect(()=>{
    // Keep the outer iframe fixed. Moving it between pointerdown and pointerup
    // can send the two halves of a fast click to different processes.
    document.documentElement.classList.toggle('gh-viewing',!!opened)
    window.scrollTo({top:0,left:0})
    window.dispatchEvent(new Event('resize'))
  },[opened])
  async function persist(next:Notes){
    setNotes(next)
    if(!thread||!index||!session)return
    try{
      const row=await save(pack(thread,index,next))
      size(row.bytes);storageWarn('')
    }catch{storageWarn(storageWarning)}
  }
  function back(){
    setGuide(undefined);setRefreshed(undefined);start(undefined);warn('')
    if(index)void updateDrafts(index.url).catch(()=>storageWarn(storageWarning))
  }
  async function present(data:Opened['data'],url:string,meta?:Meta,current?:Notes,source=thread){
    const commit=workWriter(url,m=>{notify('工作稿已保存 · '+sizeText(m.bytes));storageWarn('')},meta)
    const excerpts=new Map<string,string>()
    if(current&&source)for(const n of Object.values(current))excerpts.set(source.posts[n.id-1].anchor,n.evidence)
    // The same thread should retain folds when it grows or is reopened.
    // A separate draft, another section and another site must not share them.
    const discussionLayoutId=await hash(JSON.stringify(['gonglun-lens-layout-v1',url,meta?.key??'source',data.messages[0]?.id]))
    setRefreshed(undefined)
    const positions=new Map<string,string>()
    const indexPositions=(next:Opened['data'])=>{
      for(const m of next.messages){
        const p=m.parts?.find(p=>p.id===dataId)
        if(p?.type==='data'&&p.value&&typeof p.value==='object'&&!Array.isArray(p.value)&&typeof p.value.anchor==='string')
          positions.set(p.value.anchor,m.id)
      }
    }
    indexPositions(data)
    start({data,discussionLayoutId,back,warn,excerpts,
      original:!readerOnly&&source?.publicSource?pageInput(source,url,setRefreshed):undefined,
      bindNavigation:meta?undefined:locate=>{
      const bound=(anchor:string)=>{
        const id=positions.get(anchor)
        if(id)locate(id,found=>{
          if(!found){warn('未找到当前卡片，请切换到消息图后重试。');return}
          // The native viewer has finished rendering its virtualized window.
          // Correct for the outer frame's zoom and center the entire card.
          requestAnimationFrame(()=>{
            if(jump.current!==bound)return
            const card=document.querySelector<HTMLElement>('[data-jump-canvas] .themed-message[data-msgid="'+CSS.escape(id)+'"]')
            if(!card)return
            const topFirst=card.getBoundingClientRect().height>window.innerHeight*.74
            card.scrollIntoView({block:topFirst?'start':'center',inline:'nearest',behavior:'instant'})
            card.animate([{outline:'3px solid #d79834'},{outline:'3px solid transparent'}],{duration:2100})
          })
        })
      }
      jump.current=bound
      return ()=>{if(jump.current===bound)jump.current=null}
    },save:async next=>{
      setSaving(true)
      try{await commit(next);indexPositions(next)}
      catch(e){warn('工作稿未保存。'+reason(e));throw e}
      finally{setSaving(false)}
    }})
  }
  async function resume(meta:Meta){
    if(!index||meta.url!==index.url)return
    dismiss();warn('')
    try{
      const current=await readWork(meta)
      notify('本机工作稿 · '+sizeText(current.meta.bytes))
      await present(current.data,index.url,current.meta)
    }catch(e){warn(reason(e))}
  }
  async function generate(current:Notes,info:string,active=session){
    if(!active)return
    const {thread,index}=active
    load(true);warn('');notify(info)
    try{
      const doc=await makeDocument(thread,index,current)
      if(!thread.section){
        const ai=linksOf(thread,current).some(e=>e.kind==='reading')
        setGuide({thread,index,notes:current,pairs:pairsAcross(thread),hasAI:ai})
      }
      await present(doc.data,index.url,undefined,current,thread)
    }catch(e){warn(reason(e))}
    finally{load(false)}
  }
  async function openGuide(t:Thread,ai:boolean){
    if(task.current||!t.publicSource)return
    const ac=new AbortController()
    task.current=ac
    load(true);warn('');notify('')
    try{
      const g=await loadGuide(t,ai,ac.signal,report)
      const actual=g.thread.posts.length
      const partial=coverageInfo(g.thread).limited||!!g.expected&&actual<g.expected
      report('正在生成 '+actual+' 条发言的整帖消息图…')
      const doc=await makeDocument(g.thread,g.index,g.notes)
      ac.signal.throwIfAborted()
      const count=Object.keys(g.notes).length
      notify([actual+' 条已读',ai?'AI 推断 '+count+' 条':'仅原站关系',partial?coverageNotice(g.thread,g.expected).brief:'','本次未调用模型'].filter(Boolean).join(' · '))
      setGuide(g)
      await present(doc.data,g.index.url,undefined,g.notes,g.thread)
    }catch(e){
      warn(ac.signal.aborted?'已停止补读。':reason(e))
    }finally{report('');load(false);task.current=null}
  }
  async function verifyChannel(s:Session){
    const {thread:t,lookup}=await read(s.thread.section?.number??1,true,false,undefined,s.thread.whole===true)
    if(!sameChannel(lookup.channel,s.lookup.channel)||lookup.failed)throw Error('共享目录不可用。请重新读取，或按原文打开。')
    const i=await identify(t)
    if(t.partial!==s.thread.partial||i.url!==s.index.url||i.byId.size!==s.index.byId.size||
       Array.from(s.index.byId).some(([id,hash])=>i.byId.get(id)!==hash))
      throw Error('原帖有变动，请先重新读取。')
    return checked({...t,whole:s.thread.whole,publicCount:s.thread.publicCount},i,lookup)
  }
  async function sendIndex(s:Session,fresh:Notes,signal:AbortSignal){
    const channel=s.lookup.channel
    if(!channel||!canShareThread(s.thread)||!len(fresh))throw Error('缺少有效的共享授权或可共享的关系。')
    const latest=await verifyChannel(s)
    signal.throwIfAborted()
    if(!canShareThread(latest.thread))throw Error('当前原页无法确认可共享，请重新读取。')
    const remote=(l:Lookup)=>l.source==='channel'?l.rows:undefined
    if(JSON.stringify(remote(latest.lookup))!==JSON.stringify(remote(s.lookup)))
      throw Error('目录刚刚更新，请重新读取以复用新结果。')
    const previousRows=remote(latest.lookup)
    const updates=encodeRows(s.thread,s.index,fresh,previousRows?latest.shared:{})
    const publicWrite=!readerOnly&&communityEnabled(channel)
    const rows=publicWrite?appendReadings(previousRows,updates):updates
    if(!rows)return false
    const key=await pageKey(s.index.url)
    const previous=previousRows?await hash(JSON.stringify(previousRows)):null
    if(!approved(channel,(await chrome.storage.local.get('indexConsent')).indexConsent))
      throw Error('已关闭目录访问。')
    signal.throwIfAborted()
    if(!readerOnly&&publicWrite){
      const {contribute}=await import('./contribute.mjs')
      if(!approved(channel,(await chrome.storage.local.get('indexConsent')).indexConsent))throw Error('已关闭目录访问。')
      await contribute(channel,key,rows,previous,signal)
    }else await publish(channel,key,rows,previous)
    setSession(checked(s.thread,s.index,{...latest.lookup,rows,source:'channel',failed:false}))
    return true
  }
  async function shareSaved(){
    if(!session||busy||task.current||readerOnly||!indexAllowed||!len(pendingShare))return
    const ac=new AbortController()
    task.current=ac
    dismiss();warn('');notify('');report('正在复核本机记录与原帖…')
    try{
      const sent=await sendIndex(session,pendingShare,ac.signal)
      storageWarn('')
      notify(sent?'已共享 '+len(pendingShare)+' 条经核验的本机记录 · 未调用模型':'原有关系已保留，没有可新增的关系 · 未调用模型')
    }catch(e){warn('未能确认共享。本机记录仍在。'+reason(e))}
    finally{report('');task.current=null}
  }
  async function run(options:Model,batches:Batch[],confirmed:boolean,share:boolean){
    const only=panel==='review'
    if(readerOnly||!session||session.thread.posts.length>maxRows||busy||(!only&&!batches.length)||task.current)return
    if(share&&!canShareThread(session.thread))return
    if(options.provider==='openai'&&(!confirmed||!session.thread.publicSource))return
    const ac=new AbortController()
    task.current=ac
    dismiss();warn('');notify('')
    report('正在检查本页是否有新的整理记录…')
    try{
      // Never queue a second metered request behind another tab or silently
      // change the set of posts the person has just reviewed in the preview.
      await navigator.locks.request('gonglun-model:'+session.index.url,{ifAvailable:true},async lock=>{
        if(!lock){warn('另一个窗口正在整理本页。完成后点击重新读取即可复用。');return}
        if(!only)try{
          const row=await getSaved(session.index.url)
          if(row){
            const recent=restoreLocal(session.index,row)
            if(Object.values(recent).some(n=>{
              const old=notes[n.id]
              return !old||n.model!==old.model||n.relation!==old.relation||
                n.evidence!==old.evidence||n.target!==old.target
            })){
              setNotes({...session.shared,...recent})
              await updateDrafts(session.index.url).catch(()=>storageWarn(storageWarning))
              notify('其他窗口已更新 '+len(recent)+' 条关系记录，本次未调用模型。')
              return
            }
          }
        }catch{storageWarn(storageWarning)}
        let active=session
        if(!only&&session.lookup.channel&&(!session.lookup.failed||share)){
          try{
            active=await verifyChannel(session)
            if(batches.some(b=>b.posts.some(p=>active.shared[p.id]&&!notes[p.id]))){
              const current={...active.shared,...notes}
              setSession(active);setNotes(current)
              await generate(current,'社区刚刚更新 · '+reuseInfo(active,current),active)
              return
            }
          }catch(e){
            if(share||options.provider==='openai')throw e
          }
        }
        // Verify against the live page without querying the shared directory.
        const t=session.thread
        await verifyCapture(t,ac.signal)
        let result=review
        if(only||!result||!matches(result,t,options,goal)||findings(result).blocked){
          const packet=makePacket(t,goal)
          report('正在用'+(options.provider==='local'?'本机模型':' OpenAI ')+'审核采集 · 抽查 '+packet.samples.length+' 条')
          setReview(undefined)
          result=await reviewCapture(t,packet,options,ac.signal,confirmed)
          ac.signal.throwIfAborted()
          await verifyCapture(t,ac.signal)
          setReview(result)
        }
        const {blocked,uncertain}=findings(result)
        if(only||blocked){
          notify(blocked?'采集审核有疑点，已暂停。':'采集抽查已结束，未生成关系记录。')
          return
        }
        await processBatches(options,batches,confirmed,ac,active,share&&!uncertain,result)
      })
    }catch(e){warn(ac.signal.aborted?'本次操作已停止。':reason(e))}
    finally{report('');task.current=null}
  }
  async function processBatches(options:Model,batches:Batch[],confirmed:boolean,ac:AbortController,session:Session,share:boolean,assessment:Review){
    const fresh:Notes={}
    const verifiedLocal=canShareThread(session.thread)&&!findings(assessment).uncertain
    let next={...notes},added=0,failed=0,ms=0,input=0,output=0
    try{
      for(const [pos,batch] of batches.entries()){
        ac.signal.throwIfAborted()
        if(pos>0&&options.provider==='openai')await verifyCapture(session.thread,ac.signal)
        report((options.provider==='openai'?'OpenAI':'本机')+'整理中 · 第 '+(pos+1)+' / '+batches.length+' 批')
        const result=await organize(options,batch,ac.signal,confirmed)
        ac.signal.throwIfAborted()
        ms+=result.time;input+=result.usage?.input??0;output+=result.usage?.output??0;failed+=result.errors.length
        next={...next}
        for(const r of result.records){
          next[r.id]=fresh[r.id]=withinBranch(session.thread,{id:r.id,target:r.target,evidence:r.evidence,relation:r.relation,
            model:options.model,verifiedLocal,truncated:session.index.limited.has(r.id)})
          added++
        }
        if(result.records.length)await persist(next)
      }
      let info=(findings(assessment).uncertain?'抽查有待核对项，未共享 · ':'')+'抽查 '+assessment.packet.samples.length+' 条 · 整理 '+added+' 条 · '+(ms/1000).toFixed(1)+' 秒'+(options.provider==='openai'?' · 整理输入 '+input+' / 输出 '+output+' tokens':' · 本机完成')
      if(failed&&(!share||!added))warn(failed+' 条结果无法核验。你可以用当前结果继续打开。')
      else{
        // Preserve verified extracts on a partial model response. Failed rows
        // produce no new relation, even if they are needed as link targets.
        if(failed)info+=' · '+failed+' 条未通过校验，保留原文或已有结果'
        const channel=session.lookup.channel
        if(share&&channel&&canShareThread(session.thread)){
          report('正在核对原帖和共享目录…')
          try{
            const sent=await sendIndex(session,fresh,ac.signal)
            info+=sent?' · 关系已共享':' · 已有关系保留，本次结果仅存本机'
          }catch(e){
            info+=' · 共享未确认，本机结果已保留'
            if(!ac.signal.aborted)storageWarn('共享未确认，已保留本机整理。可在「更多」返回生成页重试。'+reason(e))
          }
        }
        if(!ac.signal.aborted)await generate(next,info)
      }
    }catch(e){
      warn((ac.signal.aborted?'已停止后续请求。':reason(e))+(added?' 已完成 '+added+' 条。':''))
    }
  }

  async function importFile(event:ChangeEvent<HTMLInputElement>){
    const file=event.target.files?.[0]
    event.target.value=''
    if(!file||!index||busy)return
    warn('');notify('')
    try{
      if(file.size>12*1024*1024)throw Error('文件超过 12 MB。请选择本插件导出的精简文件。')
      const found=readShared(JSON.parse(await file.text()),index)
      if(!len(found))throw Error('已读到文件，但没有和当前页面匹配的关系记录。请展开原讨论后重试。')
      setIncoming(found);show('import')
    }catch(e){warn(e instanceof SyntaxError?'不是有效的 JSON 文件。':reason(e))}
  }

  const pendingShare=session&&indexAllowed&&!readerOnly&&session.lookup.channel&&!session.lookup.failed&&canShareThread(session.thread)
    ?unpublished(notes,session.lookup.source==='channel'?session.shared:{}):{}
  const count=len(notes)
  const shared=Object.values(notes).filter(n=>n.shared).length
  const delta=Object.values(incoming).filter(n=>!notes[n.id]).length
  const visible=thread?.posts.filter(p=>!p.contextOnly)??[]
  const identified=visible.filter(p=>p.author!==(thread?.kind==='item'?'HN':'GitHub'))
  const people=new Set(identified.map(p=>p.author)).size
  const section=thread?.section
  const readOnlyTail=!!thread&&thread.posts.length>maxRows
  const quit=()=>{task.current?.abort();void close()}
  const openExisting=()=>session&&void generate(notes,reuseInfo(session,notes))
  const missing=thread?batchesFor(thread,new Set(Object.values(notes).map(n=>n.id))).batches.flatMap(b=>b.posts).length:0
  if(stream&&loading&&!opened)return <div className="ln-loading ln-stream">
    <header><b role="status">已读 {stream.posts.length} 条 · 正在补读并核对关系</b>
      <button className="ln-secondary" onClick={quit}>关闭</button></header>
    <section aria-label="已加载的原文" tabIndex={0}>
      {stream.posts.map(p=><article key={p.anchor}>
        <strong>@{p.author}</strong>
        {!!p.parent&&<small> · 回复 #{p.parent}</small>}
        {!!p.quotes.length&&<small> · 原文引用 {p.quotes.map(id=>'#'+id).join('、')}</small>}
        <div>{p.text||(p.mediaOnly?'媒体内容见原帖':'')}</div>
      </article>)}
    </section>
    <small>可以先读原文，核对完成后自动打开消息图。</small>
  </div>
  if(!thread||!index)return <div className="ln-loading">
    <Logo/><p role="status">{error||progress||'正在读取此页已展开的发言…'}</p>
    <div className="ln-row"><button className="ln-secondary" onClick={quit}>关闭</button>
      {error&&<button className="ln-primary" onClick={()=>void reload(1)}>从开头重新读取</button>}</div>
  </div>
  const site=thread.kind==='item'?'Hacker News':'GitHub'
  const display=refreshed??guide?.thread??thread
  const canResumeRead=!!guide?.thread.whole&&!!opened?.bindNavigation&&!!display.publicSource&&
    mightHaveMore(display,knownRows(session.lookup))
  const jumpTo=(anchor:string)=>{
    if(jump.current)jump.current(anchor)
    else warn('工作台仍在加载，请稍后重试。')
  }
  const expand=!guide?.thread.whole&&thread.canExpand&&session.lookup.auto!==undefined?<button className="ln-link" disabled={busy||saving} onClick={()=>void reload(section?.number??1,true,!!opened)}>{loading?'补读中…':'展开并补读'}</button>:null
  if(opened){
    const coverage=coverageNotice(display,guide?.expected)
    const left=<>
      <a href="https://gonglun.xyz/about.html" target="_blank" rel="noreferrer" className="text-[color:var(--ink-c7d2fe)] hover:text-[color:var(--ink-fff-2)] text-sm font-medium transition-colors">介绍</a>
      {guide&&opened.bindNavigation&&<GuideJump guide={guide} jump={jumpTo}/>}
      {opened.bindNavigation&&<Branches thread={display} excerpts={opened.excerpts} navigate={jumpTo}/>}
      <span className="gl-capture-caption" title={coverage.detail+'　'+message}>
        {refreshed?'原帖已读 '+display.posts.length+' 条':guide?'原文 '+display.posts.length+' 条'+(guide.hasAI?' · 推断关系 '+linksOf(guide.thread,guide.notes).filter(l=>l.kind==='reading').length+' 条':' · 仅原站关系'):thread.repository+' #'+thread.number+(section?' · 第 '+section.number+' 段':'')}
        {coverage.brief?' · '+coverage.brief:''}{canResumeRead?' · 可补读':''}
      </span>
    </>
    const right=<>
      <details className="reader-menu gl-options" onKeyDown={event=>{
        if(event.key==='Escape'){event.currentTarget.open=false;event.currentTarget.querySelector('summary')?.focus()}
      }}>
        <summary>更多</summary>
        <div>
          <button disabled={saving} onClick={back}>← 生成页</button>
          {!readerOnly&&<a href={chrome.runtime.getURL('studio.html')} target="_blank" rel="noopener noreferrer">公论视图 · 本机工作稿与直播 ↗</a>}
          {readerOnly&&expand}
          {readerOnly&&canResumeRead&&<>
            <button disabled={busy||saving} onClick={()=>{back();void reload(1,false,true,'reread')}}>继续补读原帖</button>
            <p>重新打开原文图，已保存的工作稿保留在本机。无需调用模型。</p>
          </>}
          {!readerOnly&&(expand||canResumeRead)&&<p>从「消息来源」展开并补读，保留当前工作稿与主持窗口。</p>}
          <section className="gh-zoom" aria-label="工作台缩放">
            <button aria-label="缩小" disabled={zoom<=.7} onClick={()=>scale(v=>Math.max(.7,Math.round((v-.1)*10)/10))}>−</button>
            <button title="恢复原大小" onClick={()=>scale(1)}>{Math.round(zoom*100)}%</button>
            <button aria-label="放大" disabled={zoom>=1.5} onClick={()=>scale(v=>Math.min(1.5,Math.round((v+.1)*10)/10))}>＋</button>
          </section>
          <p className="gl-meta">{message}</p>
          <p className="gl-coverage">{coverage.detail}</p>
        </div>
      </details>
      <button className="navbar-logout bg-[color:var(--surface-6366f1)] px-4 py-1.5 rounded text-sm font-medium" disabled={saving} onClick={quit}>回到 {site}</button>
    </>
    return <Suspense fallback={<div className="ln-loading">正在打开公论工作台…</div>}>
      {(saving||error||storageError)&&<div role="status" className="gl-notice">{saving?'正在保存工作稿…':error||storageError}</div>}
      <Workbench key={opened.discussionLayoutId} opened={opened} zoom={zoom} embedded={{left,right}}/>
    </Suspense>
  }
  return <div className="gh-page">
    <section className="gh-card">
      <header className="ln-row">
        <Logo/><div className="ln-fill"/>
        {!readerOnly&&<a className="ln-link" href={chrome.runtime.getURL('studio.html')} target="_blank" rel="noopener noreferrer">文件与直播 ↗</a>}
        <button disabled={busy} className="ln-plain" onClick={()=>show('history')}>本机记录</button>
        <button className="ln-plain" onClick={quit} aria-label="关闭公论">✕</button>
      </header>
      <div className="gh-main">
        <div className="ln-row"><strong className="gh-repo">{thread.repository}　#{thread.number}</strong>
          <div className="ln-fill"/>
          <button className="ln-link" onClick={()=>void reload(section?.number??1,false,false,undefined,true)} disabled={busy}>重新读取</button>
        </div>
        <h1>{thread.title}</h1>
        <div className="gh-count">{section?'本段 ':''}{visible.length} 条可见发言　·　{identified.length<visible.length?'已识别 ':''}{people} 位参与者　·　可复用 {count} 条{bytes?'（'+sizeText(bytes)+'）':''}</div>
        {provider&&<section className="ln-section ln-index">
            <div className="ln-row"><b className="ln-fill">{provider.origin.startsWith('https:')?'共享索引':'本机试用目录'} · {indexAllowed?'查询已开启':'查询已关闭'}</b>
              <button type="button" className="ln-secondary" disabled={busy||settingIndex}
                onClick={()=>void permission(!indexAllowed)}>{indexAllowed?'关闭目录查询':'同意并开启查询'}</button>
            </div>
            <p>{!indexAllowed&&'开启后，'}{auto?'访问支持的公开讨论时会自动查询，命中即打开消息图。':'只在手动打开公论时查询。'}复用已有关系无需调用模型。</p>
            <p>{provider.origin} · {provider.scope==='public'?'支持的公开讨论页':provider.scope}</p>
            <p>服务可见连接地址、时间和分组，命中时可见页面校验值，可能推断你读过哪篇讨论。查图不发送正文或姓名。</p>
            {!readerOnly&&communityEnabled(provider)&&<div className="ln-contribute">
              {indexAllowed?<label className="ln-check"><input type="checkbox" checked={shareDefault} disabled={busy||settingIndex}
                onChange={e=>void rememberAutoShare(e.target.checked)}/>今后整理完公开讨论，自动共享已核验的关系</label>
              :<button className="ln-primary" type="button" disabled={busy||settingIndex}
                onClick={()=>void permission(true,true)}>开启查询并在整理后自动共享</button>}
              <p>所有人都能贡献新关系。共享时仅发布校验值、依据行号和关系编号。请确认有权共享，每次整理前仍可取消。</p>
            </div>}
        </section>}
          {session.lookup.auto!==undefined&&(!readerOnly||!!provider)&&<label className="ln-check"><input type="checkbox" checked={auto} disabled={changingAuto} onChange={async e=>{
            const value=e.currentTarget.checked
            toggle(value);changeAuto(true)
            try{await chrome.storage.local.set({auto:value})}
            catch{toggle(auto);warn('未能保存自动打开设置。')}
            finally{changeAuto(false)}
          }}/>有匹配的消息图时自动打开</label>}
        {!readerOnly&&thread.publicSource&&(listed(thread)||!!section)&&<div className="ln-section gq-open">
          <div className="ln-row">
            {listed(thread)&&<button className="ln-primary" disabled={busy} onClick={()=>void openGuide(thread,true)}>查看随包示例</button>}
            <button className="ln-secondary" disabled={busy} onClick={()=>void openGuide(thread,false)}>仅原站关系</button>
          </div>
          <p>自动补读后在同一张消息图里查看所有已读发言。{listed(thread)?'本机匹配关系索引，保留原站文字。':''}打开不消耗 API 额度。</p>
          {progress&&<p role="status">{progress}</p>}
        </div>}
        {section&&<div className="ln-section gh-volume">
          <div className="ln-row"><b className="ln-fill">第 {section.number} 段　·　发言 {section.first} – {section.first+visible.length-1}</b>
            <button className="ln-secondary" disabled={busy||section.number===1} onClick={()=>void reload(section.number-1)}>上一段</button>
            <button className="ln-secondary" disabled={busy||!section.more} onClick={()=>void reload(section.number+1)}>下一段</button>
          </div>
          <p>从第 1 段发起模型整理会先尝试读取整帖。超出上限时按段处理，每段保留首帖。</p>
        </div>}
        {drafts.length>0&&<div className="ln-section ln-row">
          <div className="ln-fill"><b>继续本地工作稿</b><p>{new Date(drafts[0].updated).toLocaleString('zh-CN')} · {sizeText(drafts[0].bytes)}</p></div>
          <button className="ln-secondary" onClick={()=>void resume(drafts[0])} disabled={busy}>打开工作稿</button>
        </div>}
        {readOnlyTail&&<section className="ln-section"><b>已打开整帖，新增内容按原文显示</b>
          <p>完整共享索引最多 1,000 条。当前保留匹配的关系，新发言不会自动交给模型。</p>
          <button className="ln-secondary" disabled={busy} onClick={()=>void reload(1,false,false,'segment')}>分段阅读</button>
        </section>}
        <Quality thread={thread} review={review} expand={expand} action={!readerOnly&&!readOnlyTail&&
          <button className="ln-link" disabled={busy} onClick={()=>prepare('review')}>模型审核</button>}
          comparison={!readerOnly&&!readOnlyTail&&!!issueEndpoint(thread)&&<div className="ln-muted">
            <label className="ln-check"><input type="checkbox" checked={fillPublic} disabled={busy}
              onChange={e=>allowPublic(e.currentTarget.checked)}/>审核和整理前向 api.github.com 核对条数，按需补读公开评论</label>
            <button className="ln-link" disabled={busy} onClick={()=>void reload(section?.number??1,!!thread.canExpand,false,'recover')}>{thread.publicCount?'再次核对并补读':'立即核对并补读'}</button>
          </div>}/>
        {!!len(pendingShare)&&<section className="ln-section">
          <button className="ln-secondary" disabled={busy} onClick={()=>show('share')}>共享本机已整理的 {len(pendingShare)} 条</button>
          <p>复核后直接共享关系，无需再次调用模型。已有的共享关系会保留。</p>
        </section>}
        {error&&<div className="ln-alert" role="alert">{error}</div>}
        {storageError&&<div className="ln-alert">{storageError}</div>}
        {session.lookup.failed&&<div className="ln-alert">社区目录暂时不可用。仍可在本机打开原文。不会自动调用模型。</div>}
        <div className="gh-buttons">
          {count>0&&<button className="ln-primary" disabled={busy} onClick={openExisting}>复用 {count} 条并打开</button>}
          {!readerOnly&&!readOnlyTail&&missing>0&&<button className="ln-primary" disabled={busy} onClick={()=>prepare('models')}>{section?.number===1&&thread.publicSource?'用模型整理整帖':'用模型整理 '+missing+' 条'}</button>}
          <button className={readerOnly&&!count?'ln-primary':'ln-secondary'} disabled={busy} onClick={()=>void generate({},'仅原文 · 未调用模型')}>按原文打开</button>
          {!readerOnly&&!readOnlyTail&&count>0&&!missing&&<button className="ln-link" disabled={busy} onClick={()=>prepare('models')}>重新整理</button>}
        </div>
        <div className="ln-row"><span className="gh-count ln-fill" role="status">{progress||message||(loading?'准备中…':'查看原文和复用关系无需模型。')}</span>
          {progress&&<button className="ln-secondary" onClick={()=>{task.current?.abort();if(loading)void chrome.runtime.sendMessage({op:'halt',key:location.hash.slice(1)})}}>{loading?'停止补读':'停止整理'}</button>}
        </div>
        <div className="gh-desc">
          <b>在当前页面打开公论</b>
          {!readerOnly&&<p>打开后点「消息来源」跟读原帖，或点「直播主持」把观众追问接到原评论上。</p>}
          {readerOnly&&<p>发言、作者和来源在浏览器内处理。原文阅读无需保存。工作稿和导入的关系留在「本机记录」，可在那里删除。下载文件可能包含原文和个人批注。</p>}
          <p>保留回复串和可以核对的逐字引用。{readerOnly?'阅读版直接从当前页生成消息图，不调用模型。':'AI 只推断关系，正文始终来自原站。推断需要核对，不代表参与者投票。'}</p>
          <p>仅在本机编辑。点击作者可回到 {site}。公论中的“本地发送”会保存工作稿，不会在 {site} 发言。</p>
          {shared>0&&<p>{reuseInfo(session,notes)}</p>}
        </div>
      </div>
      <footer className="ln-row"><button className="ln-link" disabled={busy} onClick={()=>picker.current?.click()}>导入已有公论文档</button>
        <input type="file" hidden ref={picker} accept=".json,application/json" onChange={importFile}/>
        <span className="ln-fill"/>{readerOnly?'请只导入有权使用的文件':'可复用别人在本页整理的关系记录'}</footer>
    </section>
    {!readerOnly&&(panel==='models'||panel==='review')&&<Models thread={thread} notes={notes} shareDefault={shareDefault} only={panel==='review'}
      review={review} goal={goal} onGoal={value=>{changeGoal(value);setReview(undefined)}} channel={!indexAllowed||session.lookup.failed?undefined:session.lookup.channel} run={run} close={dismiss}/>}
    {panel==='history'&&<History url={index.url} close={dismiss} resume={resume} clear={kind=>{
      if(kind==='cache'){setNotes(session.shared);notify('已删除本页缓存')}
      void updateDrafts(index.url)
    }}/>}
    {panel==='share'&&<Modal title="共享本机已核验的关系" close={dismiss}>
      <p>{thread.repository} #{thread.number} · {len(pendingShare)} 条已有整理</p>
      <p>将向 {session.lookup.channel?.origin} 发送校验值、句序和关系编号。其他读者可以在公开原帖上还原关系。</p>
      <p>不会发送正文、作者名、本地批注、导入数据或模型密钥。已共享的记录不会被这次重试覆盖。</p>
      <footer className="ln-row"><button className="ln-secondary" onClick={dismiss}>取消</button>
        <button className="ln-primary" onClick={()=>void shareSaved()}>确认有权共享并发布</button></footer>
    </Modal>}
    {panel==='import'&&<Modal title="复用已有整理" close={dismiss}>
      <p>本页匹配到 {len(incoming)} 条关系记录，可以补充 {delta} 条。只导入两端都与当前发言匹配的关系。工作稿、投票和作者身份不会导入。</p>
      <div className="ln-section"><b>预览第一条</b><p>{Object.values(incoming)[0]?.evidence}</p></div>
      <p>无需调用模型。请核对关系及原文。</p>
      <footer className="ln-row"><button className="ln-secondary" onClick={dismiss}>取消</button>
        <button className="ln-primary" disabled={!delta} onClick={async()=>{
          const combined={...incoming,...notes};dismiss();await persist(combined)
          await generate(combined,'已复用 '+delta+' 条 · 未调用模型')
        }}>复用 {delta} 条并打开</button>
      </footer>
    </Modal>}
  </div>
}
createRoot(document.getElementById('root')!).render(<App/>)

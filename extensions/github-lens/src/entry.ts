import guides from './guides.json'
import {readerOnly} from './edition'
import {collect,type ExtraPost,type Thread} from './capture'
import {expandVisible} from './pagination'
import {pageAt,publicPage} from './pages'
import {identify} from './reuse'
import {matchRows,type Lookup} from './shared'
import { showSource } from './source'
const scope=globalThis as typeof globalThis & {__gonglunLens?:boolean}
if(!scope.__gonglunLens) {
  scope.__gonglunLens=true
  mount()
}
function mount(){
  let token='',path='',history=new Map<string,HTMLElement>()
  let pending:Lookup|undefined,generation=0
  let extra:ExtraPost[]=[],reading=0
  const current=()=>location.pathname+location.search
  const available=()=>{
    const page=pageAt(location.href)
    return !!page&&(!readerOnly||publicPage(document,page))
  }
  const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
  const host=document.createElement('div')
  host.setAttribute('data-gonglun-lens','')
  const root=host.attachShadow({mode:'closed'})
  const css=document.createElement('style')
  css.textContent=`
   :host{all:initial!important}
   button{position:fixed;right:18px;bottom:22px;z-index:2147483600;display:flex;align-items:center;gap:7px;background:#123f37;color:white;border:1px solid #408876;font:600 14px/20px system-ui,"Microsoft YaHei",sans-serif;border-radius:24px;box-shadow:0 3px 14px #0b302828;padding:9px 15px;cursor:pointer}
   button:hover{background:#1b6255}button[hidden]{display:none}
   dialog{border:0;box-shadow:none;position:fixed;width:100vw;height:100dvh;max-width:none;max-height:none;background:transparent;padding:0;margin:auto;border-radius:0;overflow:hidden}
   dialog::backdrop{background:#14241f66}
   iframe{width:100%;height:100%;display:block;border:0}
   @media(max-width:760px){dialog{width:100vw;height:100dvh;border:0;border-radius:0}}
  `
  const button=document.createElement('button')
  button.setAttribute('aria-label','打开公论消息图')
  button.title='在当前页查看消息图 · Alt+Shift+G'
  button.innerHTML='<svg width="19" height="18" viewBox="0 0 20 18" aria-hidden="true"><path d="M4 9 15 3 M4 9 15 15" stroke="#98e5c6" stroke-width="2"/><g fill="#98e5c6"><circle cx="4" cy="9" r="3.4"/><circle cx="15" cy="3" r="3"/><circle cx="15" cy="15" r="3"/></g></svg>公论'
  const dialog=document.createElement('dialog')
  dialog.setAttribute('aria-label','公论 · 讨论消息图')
  root.append(css,button,dialog)
  const reset=()=>{
    dialog.close()
    dialog.replaceChildren()
    token='';pending=undefined;generation++
    history.clear();extra=[]
  }
  async function discover(section:number,automatic=false,fresh=false):Promise<Lookup>{
    const page=pageAt(location.href)
    if(!page||!publicPage(document,page))return {}
    try{
      const lookup=await chrome.runtime.sendMessage({op:'discover',section,automatic,fresh})
      return publicPage(document,page)?(lookup??{}) as Lookup:{}
    }catch{return {}}
  }
  async function autoOpen(stamp:number){
    const page=pageAt(location.href)
    if(!page||!publicPage(document,page))return
    // Launch links use the very same discovery path as a normal visit.
    const request=location.hash
    const example=request==='#gonglun-guide'&&guides.some(g=>g.url===page.url)
    if(example||request==='#gonglun-open'){
      for(let i=0;i<55;i++){
        if(stamp!==generation||token||current()!==path||location.hash!==request||!publicPage(document,page))return
        if(document.querySelector(page.kind==='item'?'.comment-tree .commtext':'.markdown-body')){
          await wait(650)
          if(stamp!==generation||token||current()!==path||location.hash!==request||!publicPage(document,page))return
          const lookup=await discover(1,false)
          if(stamp!==generation||token||current()!==path||location.hash!==request||!publicPage(document,page))return
          pending={...lookup,open:!!lookup.rows}
          open()
          return
        }
        await wait(250)
      }
      return
    }
    if(location.hash)return
    const cancelled=()=>stamp!==generation||!!token||!!location.hash||current()!==path||!publicPage(document,page)
    const info=await discover(1,true)
    if(!info.rows||!info.auto||cancelled())return
    // No message bodies are inspected for discovery. Check a local match before
    // interrupting the page, even when the URL is in a configured directory.
    for(const delay of [120,450,1300,2400,4000]){
      await wait(delay)
      if(cancelled())return
      try{
        const thread:Thread=collect(document,location.href,1).thread
        const index=await identify(thread)
        if(cancelled())return
        // A whole graph can begin beyond page one. A root dependency
        // permits a full read, never a relation whose own endpoints failed.
        const anchored=info.rows[0]?.[0]===index.byId.get(1)&&
          (thread.section||thread.canExpand||thread.audit?.pending||info.rows.length>thread.posts.length)
        if(anchored||Object.keys(matchRows(thread,index,info.rows)).length||Object.keys(matchRows(thread,index,info.packaged)).length){
          pending={...info,open:true}
          open()
          return
        }
      }catch{/* GitHub may still be rendering the initial posts. */}
    }
  }
  const refresh=()=>{
    const changed=path!==current()
    if(changed)reset()
    path=current()
    button.hidden=!available()
    if(!host.isConnected)document.documentElement.append(host)
    if(changed&&!button.hidden)void autoOpen(generation)
  }
  function open(){
    if(!available())return
    refresh()
    if(!token){
      token=crypto.randomUUID()
      const frame=document.createElement('iframe')
      frame.title='公论消息图'
      frame.referrerPolicy='no-referrer'
      frame.src=chrome.runtime.getURL('index.html')+'#'+token
      dialog.append(frame)
    }
    if(!dialog.open) dialog.showModal()
  }
  button.onclick=open
  const leave=()=>{reset();path=''}
  document.addEventListener('turbo:before-cache',leave)
  for(const event of ['turbo:load','turbo:render','pjax:end'])document.addEventListener(event,refresh)
  window.addEventListener('popstate',refresh)
  window.addEventListener('pageshow',refresh)
  window.addEventListener('pagehide',leave)
  chrome.runtime.onMessage.addListener((m,sender,reply)=>{
    if(sender.id!==chrome.runtime.id)return
    if(m.op==='open'){if(!available()){reply(false);return}open();reply(true);return}
    if(!token||token!==m.key||current()!==path){reply(null);return}
    if(m.op==='halt'){reading++;reply(true);return}
    if(m.op==='read'||m.op==='expand'||m.op==='verify'||m.op==='refresh'){
      void (async()=>{
        try {
          const page=pageAt(location.href)
          if(!page||!available())throw Error('请打开可确认公开的讨论页。')
          if(m.op==='expand'||m.op==='refresh'&&!readerOnly&&m.expand===true){
            const round=++reading
            const ready=()=>reading===round&&dialog.open&&token===m.key&&current()===path&&publicPage(document,page)
            if(!ready())throw Error('请回到原页展开评论。')
            await expandVisible(document,page.url,ready)
            if(!ready())throw Error('已停止补读。')
          }
          if(readerOnly||page.kind!=='issues'||!publicPage(document,page))extra=[]
          else if(m.op==='read'&&m.supplement!==undefined){
            if(!Array.isArray(m.supplement)||m.supplement.length>500||
              m.supplement.some(p=>typeof p?.text!=='string'||typeof p.author!=='string'||typeof p.time!=='string'||
              !/^issuecomment-[1-9]\d{0,15}$/.test(p.anchor))||
              m.supplement.reduce((n,p)=>n+p.text.length,0)>600000)throw Error('补读数据无效。')
            extra=m.supplement
          }
          if(m.op==='refresh'){
            // A follow-up read is local only. It must not trigger directory
            // queries, model calls, pagination or an API supplement.
            if(readerOnly||!dialog.open||!publicPage(document,page))throw Error('原页已关闭或无法核对公开范围，已停止跟读。')
            const next=collect(document,location.href,m.section,extra,m.whole===true)
            if(m.whole&&next.thread.section)throw Error('原帖超出整帖阅读范围，请改为分段阅读。')
            if('audit' in next.thread&&next.thread.audit?.conflicts)throw Error('原页含冲突的发言编号，请先核对。')
            history=next.elements
            reply({thread:{...next.thread,publicSource:true}})
            return
          }
          if(m.op==='verify'){
            if(m.whole&&(!publicPage(document,page)||m.section!==1))throw Error('无法核对整帖。')
            const {thread}=collect(document,location.href,m.section,extra,m.whole===true)
            if(m.whole&&thread.section)throw Error('已超出整帖范围。')
            reply({thread:{...thread,publicSource:publicPage(document,page)}})
            return
          }
          const initial=pending
          pending=undefined
          if(!available())throw Error('无法确认当前页公开。')
          const whole=m.whole===true
          if(whole&&(!publicPage(document,page)||m.section!==1))throw Error('整帖读取只用于当前公开讨论。')
          const r=collect(document,location.href,m.section,extra,whole)
          if(whole&&r.thread.section)throw Error('超出整帖阅读范围（2,000 条或 450 万字符），仍可按段阅读。')
          // Expansion loops carry the initial, verified lookup in the viewer.
          // A standalone read, including a whole-thread pre-publish check,
          // must query the same page key as a first visit.
          const lookup:Lookup=m.carryLookup&&whole?{}:initial??await discover(r.thread.section?.number??1,false,m.fresh)
          if(token!==m.key||current()!==path||!available()){reply(null);return}
          history=r.elements
          const isPublic=publicPage(document,page)
          reply({thread:{...r.thread,publicSource:isPublic},lookup:isPublic?lookup:{}})
        }catch(e){reply({error:String((e as Error).message)})}
      })()
      return true
    }else if(m.op==='close'){
      dialog.close();reply(true)
    }else if(m.op==='locate'){
      let el=history.get(m.anchor||'')
      // A re-opened draft may point beyond the segment currently on screen.
      const pageForDraft=pageAt(location.href)
      if(!el&&m.anchor&&pageForDraft&&publicPage(document,pageForDraft)){
        try{el=collect(document,location.href,1,extra,true).elements.get(m.anchor)}catch{/* source missing */}
      }
      if(!el?.isConnected){
        const page=pageAt(location.href)
        if(!readerOnly&&page?.kind==='issues'&&publicPage(document,page)&&extra.some(p=>p.anchor===m.anchor)){
          window.open(page.url+'#'+m.anchor,'_blank','noopener,noreferrer')
          reply(true);return
        }
        reply(false);return
      }
      dialog.close()
      showSource(el,m.excerpt)
      reply(true)
    }
  })
  refresh()
}

import {useMemo,useState} from 'react'
import type {Thread} from './capture'
import type {Notes} from './batches'
import {identify,restore,type Saved,type Fingerprints} from './reuse'
import {read} from './transport'
import {linksOf} from './document'
import {withinBranch} from './shared'
import {sectionUrl} from './pages'
import {Modal} from './Dialogs'
import guides from './guides.json'

interface BookData {version:2;url:string;items:Saved['items']}
export interface Guide {
  thread:Thread;index:Fingerprints;notes:Notes
  pairs:Array<[number,number]>
  expected?:number;hasAI:boolean
}
export const listed=(t:Thread)=>t.publicSource===true&&guides.some(g=>g.url===t.url)
export function pairsAcross(t:Thread){
  let length=0,count=0,part=1
  const sections=new Map<number,number>()
  const pairs:Array<[number,number]>=[]
  for(const p of t.posts){
    if(count>=150||length+p.text.length>600000){
      part++;length=t.posts[0].text.length;count=1
    }
    length+=p.text.length;count++;sections.set(p.id,part)
    for(const q of p.quotes)if(q!==1&&sections.has(q)&&sections.get(q)!==part)pairs.push([p.id,q])
  }
  return pairs
}
export function attach(t:Thread,index:Fingerprints,data:BookData){
  if(data?.version!==2||data.url!==t.url||index.url!==sectionUrl(t.url)||
    !Array.isArray(data.items)||data.items.length>1000)throw Error('关系索引与当前页面不匹配。')
  const notes:Notes={}
  // Recover text solely from this page. Drop stale endpoints and duplicates.
  for(let i=0;i<data.items.length;i+=150){
    const rows=restore(index,{version:1,url:index.url,items:data.items.slice(i,i+150),title:'',updated:''})
    for(const n of Object.values(rows)){
      const p=t.posts[n.id-1]
      const safe=withinBranch(t,n)
      if(!safe.target||p.parent===safe.target||p.quotes.includes(safe.target)||notes[n.id])continue
      notes[n.id]=safe
    }
  }
  return {notes}
}
// On GitHub the first and last comments can render several seconds before
// the paging control. A historical row count is only a reason to wait. It
// never supplies a post or establishes the number of comments on this page.
export function mightHaveMore(t:Thread,hint=0){
  if(t.kind==='item')return false
  if(t.canExpand||t.audit?.pending)return true
  const seen=(t.audit?.loaded??t.posts.length)+(t.audit?.hidden??0)+(t.audit?.skipped??0)
  const example=guides.find(x=>x.url===t.url)?.n??0
  const missing=Math.max(hint,example,t.expected??0)-seen
  // Small mismatches are expected after edits and deletions.
  return missing>=Math.min(10,Math.max(3,Math.ceil(seen/8)))
}
export async function loadGuide(source:Thread,useNotes:boolean,signal:AbortSignal,report:(s:string)=>void,hint=0,onPage?:(t:Thread)=>void):Promise<Guide>{
  const item=guides.find(x=>x.url===source.url)
  if(!source.publicSource||useNotes&&!item)throw Error('此页没有可用的关系索引。')
  let thread=source
  const wait=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms))
  const check=(t:Thread)=>{
    signal.throwIfAborted()
    if(!t.publicSource||t.url!==source.url||t.section)throw Error('原站页面已变化，请重新打开。')
    thread=t
  }
  onPage?.(source)
  let stalled=0
  for(let round=0;round<14;round++){
    signal.throwIfAborted()
    const loaded=thread.audit?.loaded??thread.posts.length
    report('正在原站补读 · 已读 '+loaded+' 条')
    const expand=thread.canExpand===true
    if(!expand&&round)await wait(Math.min(2000,550*Math.max(1,stalled)))
    signal.throwIfAborted()
    try{check((await read(1,true,expand,undefined,true,true)).thread)}
    catch(e){
      signal.throwIfAborted()
      if(!expand)throw e
      check((await read(1,true,false,undefined,true,true)).thread)
    }
    const next=thread.audit?.loaded??thread.posts.length
    if(next>loaded)onPage?.(thread)
    if(!mightHaveMore(thread,hint))break
    // Re-read the visible DOM with bounded backoff. No model, directory or
    // GitHub API requests while waiting. Never click an unverified button.
    stalled=next<=loaded&&!!thread.canExpand===expand?stalled+1:0
    if(stalled>=(expand?3:7))break
    if(expand&&stalled)await wait(550)
  }
  signal.throwIfAborted()
  report('正在本机核对 '+thread.posts.length+' 条发言的来源…')
  thread={...thread,whole:true}
  const index=await identify(thread)
  let notes:Notes={}
  if(item&&useNotes){
    const reply=await fetch(chrome.runtime.getURL('guides/'+item.key+'.json'),{signal,credentials:'omit'})
    if(!reply.ok)throw Error('未找到关系索引。可打开原站关系图。')
    const data=await reply.json()
    notes=attach(thread,index,data).notes
  }
  signal.throwIfAborted()
  return {thread,index,notes,pairs:pairsAcross(thread),expected:item?.n,hasAI:useNotes}
}
export function GuideJump({guide,jump}:{guide:Guide;jump:(anchor:string)=>void}){
  const [panel,setPanel]=useState<'links'|'pairs'|null>(null)
  const [mode,choose]=useState<'all'|'thread'|'quote'|'reading'>('all')
  const [term,query]=useState('')
  const {thread,notes,pairs}=guide
  const links=useMemo(()=>linksOf(thread,notes),[thread,notes])
  const close=()=>{setPanel(null);query('');choose('all')}
  const row=(id:number,role:string)=>{
    const p=thread.posts[id-1],whole=p.text.replace(/\s+/g,' ').trim()
    return <button className="gq-row" key={id} data-guide-id={id} onClick={()=>{close();jump(p.anchor)}}>
      <b>{role}{p.position??p.id}</b>
      <span><strong>@{p.author}</strong>　{whole?whole.slice(0,196)+(whole.length>196?'…':''):'【仅媒体】'}</span>
      <i aria-hidden="true">→</i>
    </button>
  }
  const q=term.trim().toLowerCase()
  const hit=(id:number)=>!q||String(id)===q||!Number.isFinite(+q)&&
    (thread.posts[id-1].text.toLowerCase().includes(q)||('@'+thread.posts[id-1].author).toLowerCase().includes(q))
  const found=panel==='links'?links.filter(l=>(mode==='all'||l.kind===mode)&&(hit(l.from)||hit(l.to))):[]
  return <div className="gq-actions">
    {!!links.length&&<button className="ln-link" onClick={()=>setPanel('links')}>关系索引 {links.length}</button>}
    {!!pairs.length&&<button className="ln-link" onClick={()=>setPanel('pairs')}>跨段引用 {pairs.length}</button>}
    {panel&&<div className="ln-branches gq-nav">
      <Modal title={panel==='links'?'按关系查原文':'跨越旧分段的原文引用'} close={close}>
        {panel==='links'?<>
          <p>点击任一端定位原文。AI 推断可能出错，不表示参与者在公论投票。</p>
          <div className="gq-filters">
            {(['all','thread','quote','reading'] as const).map((key,i)=>{
              const total=key==='all'?links.length:links.filter(l=>l.kind===key).length
              return total>0?<button key={key} type="button" aria-pressed={key===mode} onClick={()=>choose(key)}>
                {['全部','原站回复','原文引用','AI 推断'][i]} {total}</button>:null
            })}
          </div>
          <input className="ln-filter" aria-label="查找关系" type="search" placeholder="输入发言编号、作者或原文关键词" value={term} onChange={e=>query(e.target.value)}/>
          <p>{found.length} 条关系</p>
          {found.map(({from,to,label,kind})=><section key={kind+from+'_'+to} data-kind={kind}>
            <h3>第 {from} 条　{label}　→　第 {to} 条</h3>{row(from,'发言 ')}{row(to,'指向 ')}
          </section>)}
        </>:<>
          <p>上面是引用者，下面是被引用的发言。只列出在已读的较早正文中有唯一出处的逐字引文。</p>
          {pairs.map(([from,to])=><section key={from+'_'+to}>
            <h3>第 {from} 条引用了第 {to} 条</h3>{row(from,'引用 ')}{row(to,'出处 ')}
          </section>)}
        </>}
      </Modal>
    </div>}
  </div>
}

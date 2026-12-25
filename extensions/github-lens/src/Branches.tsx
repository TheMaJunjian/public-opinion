import {useMemo,useState} from 'react'
import type {Thread,Post} from './capture'
import {Modal} from './Dialogs'
import {serial} from './document'

export function branchIndex(thread:Thread){
  const roots=new Map<number,number>(),counts=new Map<number,number>()
  for(const post of thread.posts){
    if(post.id===1)continue
    const key=post.parent&&roots.get(post.parent)||post.id
    roots.set(post.id,key)
    counts.set(key,(counts.get(key)??0)+1)
  }
  return {roots,counts}
}
const compact=(text:string)=>text.replace(/\s+/g,' ').trim()

// The directory is a shortcut to the original viewer's jump action. A jump
// never filters, recreates, reorders or discards any message or local edit.
export function Branches({thread,excerpts,navigate}:{thread:Thread;excerpts:Map<string,string>;navigate:(anchor:string)=>void}){
  const [visible,show]=useState(false),[term,filter]=useState('')
  const {roots,counts}=useMemo(()=>branchIndex(thread),[thread])
  const flat=thread.kind==='issues'&&!thread.posts.some(p=>p.parent)
  const q=compact(term).toLowerCase()
  const close=()=>{show(false);filter('')}
  const byNumber=(p:Post)=>serial(p.position??p.id)
  const snippet=(p:Post)=>{
    const raw=compact(p.own||p.text)
    if(!q)return compact(excerpts.get(p.anchor)||raw)
    const pos=raw.toLowerCase().indexOf(q)
    return pos>42?'…'+raw.slice(pos-40):raw
  }
  const hits=visible?thread.posts.filter(p=>q?
    compact(p.own||p.text).toLowerCase().includes(q)||('@'+p.author).toLowerCase().includes(q)||byNumber(p)===q:
    counts.has(p.id)||p.id===1):[]
  if(flat||thread.posts.length<8)return null
  return <>
    <button className="ln-link ln-directory" onClick={()=>show(true)} aria-label="讨论串目录">{'讨论串 '+counts.size} ▾</button>
    {visible&&<div className="ln-branches">
      <Modal title="讨论串目录" close={close}>
        <input autoFocus className="ln-filter" type="search" aria-label="搜索当前页发言" placeholder="搜索原文、作者或编号" value={term} onChange={e=>filter(e.target.value)}/>
        <p className="ln-hint" role="status">{q?'找到 '+hits.length+' 条发言':'首帖和 '+counts.size+' 条讨论串'}　·　点击定位到公论中的消息</p>
        <div className="ln-hits">
          {hits.map(p=><button className="ln-hit" key={p.anchor} onClick={()=>{close();navigate(p.anchor)}}>
            <b>{byNumber(p)}</b>
            <span><strong>@{p.author}</strong><span>{snippet(p).slice(0,250)}</span></span>
            <small>{p.id===1?'首帖':counts.has(p.id)?counts.get(p.id)+' 条':'串 '+byNumber(thread.posts[roots.get(p.id)!-1])}</small>
          </button>)}
          {!hits.length&&<p>当前已加载的发言中没有匹配。可换个词，或先在原页展开更多回复。</p>}
        </div>
      </Modal>
    </div>}
  </>
}

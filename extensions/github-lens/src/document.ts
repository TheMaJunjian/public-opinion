import type {ExportData} from '../../../frontend/src/api/client'
import {blankDiscussion,ingest,type PageBinding} from './ingest'
import type {SourceBatch} from './inputs'
import {prepareExportForViewing} from '../../../frontend/src/utils/exportArchive'
import type {Post,Thread} from './capture'
import type {Note,Notes} from './batches'
import {dataId,encodeNote,type Fingerprints} from './reuse'

export const serial=(id:number)=>String(id).padStart(2,'0')
const role=(n:Note)=>(n.shared?'共享推断':n.imported?'导入推断':'AI 推断')+' · '+n.relation
export interface Link {from:number;to:number;kind:'thread'|'quote'|'reading';label:string}
// A first-level GitHub comment can be represented by a native reply when
// the selected target is the thread itself. Never infer votes, reparent a
// nested comment, or turn an arbitrary quote into a reply.
function isTopicComment(t:Thread,p:Post){
  if(p.parent||p.outsideParent||p.contextOnly||p.viaList||p.id===1)return false
  const root=t.posts[0]?.anchor
  return t.kind==='issues'&&/^issue-\d+$/.test(root)&&/^issuecomment-\d+$/.test(p.anchor)||
    t.kind==='discussions'&&/^discussion-\d+$/.test(root)&&/^discussioncomment-\d+$/.test(p.anchor)
}
export function linksOf(thread:Thread,notes:Notes):Link[]{
  const links:Link[]=[]
  for(const p of thread.posts){
    const from=p.id,n=notes[from]
    if(p.parent)links.push({from,to:p.parent,kind:'thread',label:'回复串'})
    for(const to of p.quotes)links.push({from,to,kind:'quote',label:'原文引用'})
    if(n?.target&&p.parent!==n.target&&!p.quotes.includes(n.target))
      links.push({from,to:n.target,kind:'reading',label:role(n)})
  }
  return links
}

// The original visible body has a single source. Inference, metadata and
// display controls never get concatenated into the speaker's words.
function body(p:Post) {
  if(p.text)return p.text
  if(p.mediaOnly)return '【媒体原帖 · 无可读文字，点击作者查看】'
  throw Error('原帖没有可用正文，请重新读取。')
}

// Legacy public-source keys are retained so existing workbooks, cached
// excerpts and shared indexes continue to refer to the same cards.
export function pageBatch(thread:Thread,index:Pick<Fingerprints,'url'>,notes:Notes={}){
  const title=thread.repository+' #'+thread.number+' · '+thread.title+(thread.section?' · 第 '+thread.section.number+' 段':'')+
    (thread.partial||thread.oversized||(thread.publicCount&&thread.audit?.loaded!==thread.publicCount.total)?' · 仅已读取部分':'')
  const page:PageBinding={partId:dataId,records:new Map(),readings:[]}
  const anchor=(id:number)=>thread.posts[id-1].anchor
  const messages=thread.posts.map(post=>{
    const id=post.id
    const short=post.anchor.replace(/^discussioncomment-/,'dc').replace(/^discussion-/,'d')
      .replace(/^issuecomment-/,'ic').replace(/^issue-/,'i').replace(/^pullrequestreview-/,'pr').replace(/^discussion_r/,'r')
    const info={source:index.url,anchor:post.anchor,url:thread.url+'#'+post.anchor,author:post.author,
      ...(post.outsideParent?{}:{replyTo:post.parent?anchor(post.parent):null}),
      position:post.position??id,mediaOnly:!!post.mediaOnly,viaList:!!post.viaList,
      outsideParent:!!post.outsideParent,contextOnly:!!post.contextOnly,time:post.time,captured:thread.captured,
      ...(notes[id]&&!notes[id].shared&&'byId' in index?{note:{...encodeNote(index as Fingerprints,notes[id])}}:{})}
    page.records.set(post.anchor,{id:(thread.kind==='item'?'hn:':'gh:')+short,metadata:info})
    return {id:post.anchor, text:body(post), author:post.author,time:post.time,
      replyTo:post.parent?anchor(post.parent):undefined, quotes:post.quotes.map(anchor)}
  })
  for(const link of linksOf(thread,notes)){
    if(link.kind!=='reading')continue
    page.readings.push({from:anchor(link.from),to:anchor(link.to),label:link.label,
      topicReply:link.to===1&&isTopicComment(thread,thread.posts[link.from-1])})
  }
  const batch:SourceBatch={source:index.url,title,messages}
  return {batch,page}
}

export async function makeDocument(thread:Thread,index:Fingerprints,notes:Notes){
  const {batch,page}=pageBatch(thread,index,notes)
  const {data}=await ingest(blankDiscussion(batch.title!),batch,page)
  return prepareExportForViewing(data)
}

export async function mergePage(data:ExportData,thread:Thread,source:string){
  const {batch,page}=pageBatch(thread,{url:source})
  return ingest(data,batch,page)
}

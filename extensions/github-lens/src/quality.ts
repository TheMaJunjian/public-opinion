import {maxRows} from '../helper/graph.mjs'
import type {Post,Thread} from './capture'
import type {Model} from './transport'
export interface Packet {title:string;goal:string;samples:{id:number;text:string;cut:boolean}[]}
export type Verdict=Record<string,string>
export interface Review {
  thread:Thread;options:Model;packet:Packet;verdict:Verdict
  time:number;usage:{input:number;output:number}
}

export function coverageInfo(t:Thread){
  const x=t.audit,loaded=x?.loaded??t.posts.filter(p=>!p.contextOnly).length
  const gaps:string[]=[]
  if(t.publicCount&&t.publicCount.total!==loaded+(x?.hidden??0)){
    const delta=loaded-t.publicCount.total
    gaps.push('页面比 GitHub 公开列表'+(delta<0?'少 ':'多 ')+Math.abs(delta)+' 条')
  }
  if(x?.hidden)gaps.push('原站另有 '+x.hidden+' 条折叠或缺正文的记录，保留原站状态')
  if(x?.pending)gaps.push('原页还有未展开的内容')
  if(t.expected!==undefined&&t.expected!==loaded){
    gaps.push(loaded<t.expected?'比原站少 '+(t.expected-loaded)+' 条':'比原站多 '+(loaded-t.expected)+' 条')
  }
  if(x?.conflicts)gaps.push(x.conflicts+' 个定位标记对应不同正文')
  if(x?.skipped)gaps.push(x.skipped+' 处缺少定位或正文')
  if(t.oversized)gaps.push(t.oversized+' 条超过 6 万字符，已跳过')
  if(t.partial&&!gaps.length)gaps.push('有未能读取的内容')
  const label=t.publicCount?'页内 '+loaded+' 条 · GitHub 公开列表 '+t.publicCount.total+' 条（含首帖，'+t.publicCount.at+'）':t.expected!==undefined?
    '已读 '+loaded+' / '+t.expected+' 条'+(loaded===t.expected?'，与原站计数相符':'') :
    (x?'原页已读 '+loaded+' 条':'当前读取 '+loaded+' 条')+'，原站总数未核实'
  const notes:string[]=[]
  const sum=(f:(p:Post)=>number)=>t.posts.reduce((a,p)=>a+f(p),0)
  const quote=sum(p=>p.quotes.length),unresolved=sum(p=>p.unresolved??0),outside=sum(p=>p.outsideParent?1:0)
  if(x?.media)notes.push(x.media+' 条仅媒体，保留原帖入口，不做文字推断')
  if(x?.recovered)notes.push('从 GitHub 公开列表补读 '+x.recovered+' 条，按来源单列在页内消息之后')
  if(x?.duplicates)notes.push('相同锚点和正文已去重 '+x.duplicates+' 次')
  if(outside)notes.push(outside+' 条回复的上级不在本段')
  if(quote)notes.push(quote+' 条逐字引用连线')
  if(unresolved)notes.push(unresolved+' 处引文较短或在本段没有唯一出处，未连线')
  const unknown=sum(p=>Number(p.author==='GitHub'||p.author==='HN'))
  if(unknown)notes.push(unknown+' 条未识别作者')
  return {label,gaps,notes,limited:!!gaps.length}
}
export function canShareThread(t:Thread){
  if(!t.publicSource||t.posts.length>maxRows||t.section||t.oversized||t.canExpand||t.audit?.recovered||
    t.posts.some(p=>p.viaList||p.contextOnly||p.outsideParent))return false
  const a=t.audit
  if(a?.conflicts||a?.skipped||a?.pending)return false
  if(!coverageInfo(t).limited)return true
  if(!a?.hidden||t.kind!=='issues'||a.loaded!==t.posts.length)return false
  const total=a.loaded+a.hidden
  return (t.expected===undefined||total===t.expected)&&(!t.publicCount||t.publicCount.total===total)
}
const textOf=(p:Post)=>p.text.trim()
const looksLikeUi=(p:Post)=>/^(load (more|previous)|sign in to|you must be logged in|an error occurred|something went wrong|reload page|subscribe\s+notifications|加载更多|请先登录|网页加载失败)/i.test(textOf(p))

// Always include the source title/opening and newest visible post. Prefer
// anomalous samples and cover the middle and both ends, bounded per request.
export function makePacket(t:Thread,goal:string):Packet{
  const posts=t.posts.filter(p=>p.id===1||!p.mediaOnly),ids=new Set<number>()
  const add=(p?:Post)=>{if(p&&ids.size<8)ids.add(p.id)}
  add(posts[0]);add(posts.at(-1))
  add(posts.find(looksLikeUi));add(posts.find(p=>p.outsideParent));add(posts.find(p=>!!p.unresolved))
  for(const ratio of [.5,.25,.75])add(posts[Math.round((posts.length-1)*ratio)])
  for(const p of posts){if(ids.size===8)break;add(p)}
  const samples=posts.filter(p=>ids.has(p.id)).map(p=>{
    const raw=p.mediaOnly?t.title||'首帖无文字':textOf(p),limit=p.id===1?440:300
    const text=raw.slice(0,limit).replace(/[\uD800-\uDBFF]$/,'')
    return {id:p.id,text,cut:text.length<raw.length}
  })
  return {title:t.title,goal:goal.trim(),samples}
}

export function sameCapture(a:Thread,b:Thread){
  const content=(t:Thread)=>JSON.stringify([t.url,t.title,t.kind,t.section,t.partial,t.expected,t.oversized,t.canExpand,
    t.publicSource,t.audit,t.posts.map(p=>[p.anchor,p.author,p.text,p.own,p.quotes,p.parent,p.outsideParent,p.unresolved,p.position,p.viaList,p.mediaOnly])])
  return content(a)===content(b)
}
export function matches(r:Review|undefined,t:Thread,m:Model,goal:string){
  return r?.thread===t&&r.options.provider===m.provider&&r.options.model===m.model&&r.packet.goal===goal.trim()
}
export function findings(r:Review){
  const {verdict,packet}=r
  const topic=verdict.topic==='mismatch'?'与预期主题不符':verdict.topic==='unsure'?'无法确认主题一致':
    verdict.topic==='match'?'主题相符':''
  const problems=packet.samples.filter(s=>verdict['m'+s.id]!=='post').map(({id})=>{
    const state=verdict['m'+id]
    return {id,reason:state==='ui'?'疑似网页控件':state==='mixed'?'疑似混入多条发言':'无法判断',uncertain:state==='unsure'}
  })
  const blocked=verdict.topic==='mismatch'||problems.some(i=>!i.uncertain)
  const uncertain=verdict.topic==='unsure'||problems.some(i=>i.uncertain)
  const summary=[topic,problems.length?problems.length+' 条待核对':'未发现明显的网页控件或拼接内容'].filter(Boolean).join(' · ')
  return {summary,problems,blocked,uncertain}
}

export function coverageNotice(thread:Thread,expected?:number){
  const {gaps,label}=coverageInfo(thread)
  const n=thread.audit?.loaded??thread.posts.length
  if(!gaps.length&&expected&&expected>n)gaps.push('比示例记录少 '+(expected-n)+' 条')
  const brief=thread.audit?.hidden?'另有 '+thread.audit.hidden+' 条折叠或缺正文':gaps[0]??''
  return {brief,detail:[label,...gaps].join('。')}
}

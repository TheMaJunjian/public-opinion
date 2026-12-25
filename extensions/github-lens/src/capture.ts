import {maxReadablePosts} from '../helper/graph.mjs'
/** Read only rendered, labelled posts in the current conversation. No session, API or hidden JSON. */
import {pageAt} from './pages'
import {paging} from './pagination'
import {collectHN} from './hackerNews'
export interface Post {
  id: number
  // Display numbers run through the whole thread. Model IDs remain local.
  position?: number
  contextOnly?: boolean
  outsideParent?: boolean
  anchor: string
  author: string
  time: string
  text: string
  own: string
  code?: string[]
  parent?: number
  quotes: number[]
  unresolved?: number
  mediaOnly?: boolean
  viaList?: boolean
}
export interface ExtraPost {anchor:string;author:string;text:string;time:string}
export interface Thread {
  url: string
  title: string
  kind: string
  repository: string
  number: string
  posts: Post[]
  captured: string
  partial: boolean
  whole?: boolean
  section?: {number:number;first:number;more:boolean}
  oversized?: number
  expected?: number
  canExpand?: boolean
  publicSource?: boolean
  publicCount?: {total:number;at:string}
  audit?: {loaded:number;duplicates:number;conflicts:number;skipped:number;pending:boolean
    hidden?:number;media?:number;recovered?:number;issueIds?:string[]}
}

const squish = (s:string) => s.replace(/\s+/g,' ').trim()
const bodySelector = '.js-comment-body,[data-testid="markdown-body"],.comment-body.markdown-body,.markdown-body'
const boxes = '[id^="discussioncomment-"],[id^="discussion-"],[id^="issuecomment-"],[id^="issue-"],[id^="pullrequestreview-"],[id^="discussion_r"]'
const anchorPattern = /^(?:discussioncomment-|discussion-|issuecomment-|issue-|pullrequestreview-|discussion_r)\d+$/
function findBox(el: Element) {
  let cur:Element|null = el
  while (cur) {
    if (cur.matches(boxes) && anchorPattern.test(cur.id)) return cur
    cur=cur.parentElement
  }
  return null
}
function rootOf(body:Element) {
  return body.closest('.react-issue-comment,[data-testid="issue-body"],[data-testid="issue-comment"],.js-comment,.timeline-comment,.review-comment,.pull-request-review') ?? findBox(body)
}
function author(box:Element) {
  // GitHub can display both the login and the full name. Only the profile
  // path in a dedicated author header is stable. Never use a body mention.
  const profile=box.querySelector<HTMLAnchorElement>('a[data-testid="issue-body-header-author"][href],a[data-testid="avatar-link"][href],a.author[href]')
  const login=profile?.pathname.match(/^\/([-\w]{1,60})\/?$/)?.[1]
  if(profile&&!profile.closest(bodySelector)&&profile.origin==='https://github.com'&&login)return login
  const person=Array.from(box.querySelectorAll<HTMLAnchorElement>('a[href]')).find(a=> {
    const label=a.textContent?.trim()
    return label && !a.closest('.markdown-body') && /^[-\w]+(?:\[bot\])?$/.test(label)
      && (a.pathname.toLowerCase()==='/'+label.toLowerCase() || a.matches('.author,[data-testid="issue-body-header-author"],[data-testid="avatar-link"]'))
  })
  return person?.textContent?.trim().slice(0,60) || 'GitHub'
}
function isVisible(el:HTMLElement) {
  return !el.closest('[hidden],[aria-hidden="true"],.minimized-comment,template,form textarea,details:not([open])')
    && !!el.getClientRects().length && getComputedStyle(el).visibility!=='hidden'
}
function readParts(body:HTMLElement,raw:string) {
  // innerText honours collapsed <details>, visibility and code line breaks.
  const quotes=Array.from(body.querySelectorAll<HTMLElement>('blockquote'))
    .filter(q=>isVisible(q)&&!q.parentElement?.closest('blockquote')).map(q=>q.innerText.trim()).filter(Boolean)
  let own=raw
  for (const q of quotes) own=own.replace(q,'')
  const code=Array.from(body.querySelectorAll<HTMLElement>('pre')).filter(isVisible).map(el=>el.innerText)
  return {raw,own:own.trim(),quotes,code}
}
export function collect(doc:Document, href:string, requested?:number,extra:ExtraPost[]=[],whole=false) {
  const page=pageAt(href)
  if(!page)throw Error('请在 GitHub 讨论、议题、拉取请求或 Hacker News 主题页打开。')
  const {url,kind,number,repository}=page
  const bookmark=Number(new URL(href).hash.match(/^#gonglun-section-(\d+)$/)?.[1])||1
  const wanted=requested??bookmark
  if(!Number.isSafeInteger(wanted)||wanted<1)throw Error('无效的分段序号。')
  if(kind==='item')return collectHN(doc,page,wanted,whole)
  const posts:Post[]=[], anchors=new Map<string,number>(), seen=new Map<string,string>()
  const elements=new Map<string,HTMLElement>()
  const {pending,next}=paging(doc,url)
  let duplicates=0,conflicts=0,skipped=0,loaded=0,media=0,recovered=0
  const hidden=kind==='issues'?Array.from(doc.querySelectorAll<HTMLElement>('.react-issue-comment,[data-testid="issue-comment"]'))
    .filter(x=>!x.parentElement?.closest('.react-issue-comment,[data-testid="issue-comment"]')&&!x.closest(bodySelector)&&
      isVisible(x)&&(!x.querySelector(bodySelector)||!!x.querySelector('.minimized-comment')||
      !!x.querySelector('details:not([open]) .markdown-body'))).length:0
  let bytes=0,count=0,position=0,section=1,first=1,more=false,oversized=0
  function reserve(length:number){
    loaded++
    if(more)return false
    if(count>=(whole?maxReadablePosts:150)||bytes+length>(whole?4500000:600000)){
      if(section===wanted){more=true;return false}
      section++;first=position+1;count=1;bytes=posts[0].text.length
    }
    count++;position++;bytes+=length
    return position===1||section===wanted
  }
  const nodes=doc.querySelectorAll<HTMLElement>(bodySelector)
  for (const body of nodes) {
    if (body.parentElement?.closest(bodySelector) || !isVisible(body)) continue
    const box=rootOf(body)
    if (!box) continue
    const wrapper=findBox(body)
    const link=Array.from(box.querySelectorAll<HTMLAnchorElement>('a[href*="#"]')).find(a=>
      !a.closest('.markdown-body')&&anchorPattern.test(a.hash.slice(1))&&a.origin==='https://github.com'&&a.pathname===new URL(url).pathname)
    const anchor=wrapper?.id || link?.hash.slice(1)
    if (!anchor || !anchorPattern.test(anchor)) { skipped++; continue }
    const raw=body.innerText.trim()
    const mediaOnly=!raw&&Array.from(body.querySelectorAll<HTMLElement>('img,video,audio,picture')).some(isVisible)
    if (!raw&&!mediaOnly) {skipped++; continue}
    if(seen.has(anchor)){
      if(seen.get(anchor)===raw)duplicates++
      else conflicts++
      continue
    }
    seen.set(anchor,raw)
    if(mediaOnly)media++
    if (raw.length>60000) {
      if(!posts.length) throw Error('首帖过长（超过 6 万字符）。为避免截断原文，本次不读取。')
      oversized++;continue
    }
    if(!reserve(raw.length))continue
    const {own,quotes,code}=readParts(body,raw)
    let parent:number|undefined
    let outsideParent=false
    if (wrapper) {
      const ancestor=wrapper.parentElement?.closest('[id^="discussioncomment-"],[id^="discussion_r"]')
      if (ancestor) {
        parent=anchors.get(ancestor.id)
        outsideParent=!parent
      }
    }
    const quotedIds=new Set<number>()
    let unresolved=0
    for (const rawQuote of quotes) {
      const quote=squish(rawQuote)
      if(quote.length<20){unresolved++;continue}
      const matches=posts.filter(p=>squish(p.own).includes(quote))
      if(matches.length===1)quotedIds.add(matches[0].id)
      else unresolved++
    }
    const stamp=box.querySelector('relative-time,time')
    const id=posts.length+1
    posts.push({id,position,author:author(box),anchor,text:raw,own,code,parent,quotes:[...quotedIds],...(mediaOnly?{mediaOnly:true}:{}),...(unresolved?{unresolved}:{}),
      ...(position===1&&wanted>1?{contextOnly:true}:{}),...(outsideParent?{outsideParent:true}:{}),
      time:stamp?.getAttribute('datetime')||stamp?.textContent?.trim()||''})
    anchors.set(anchor,id); elements.set(anchor,body)
  }
  if (!posts.length) throw Error('未找到已加载的 GitHub 发言。请展开讨论并等待网页加载，再点重新读取。')
  // List supplements are appended, never substituted for an on-page record.
  // They do not acquire a reply target or a quotation by proximity.
  const issueIds=kind==='issues'?[...seen.keys()].filter(k=>k.startsWith('issuecomment-')):undefined
  if(issueIds&&!hidden&&!skipped&&!conflicts&&!oversized){
    for(const p of extra){
      if(seen.has(p.anchor)||!/^issuecomment-[1-9]\d{0,15}$/.test(p.anchor)||!p.text.trim()||p.text.length>60000)continue
      seen.set(p.anchor,p.text);recovered++
      if(!reserve(p.text.length))continue
      posts.push({id:posts.length+1,position,anchor:p.anchor,text:p.text,own:p.text,author:p.author,time:p.time,quotes:[],viaList:true})
    }
  }
  if(section!==wanted)throw Error('该段尚未加载或内容已经变化。请展开评论，或返回第 1 段。')
  if (!/^(issue-|discussion-)\d+$/.test(posts[0].anchor)) throw Error('还没有读取到首帖。请在讨论顶部展开正文后重试。')
  const title=squish(doc.querySelector('h1')?.innerText || doc.title).replace(new RegExp('\\s*(?:-\\s*)?#'+number+'$'),'').slice(0,300)
  const volume=more||section>1?{number:section,first,more}:undefined
  const counts=doc.querySelector('#discussion-comment-count')?.textContent?.replace(/,/g,'')
  const comments=counts?.match(/(\d+)\s+comments?\b/i)
  const replies=counts?.match(/(\d+)\s+repl(?:y|ies)\b/i)
  const expected=comments?1+Number(comments[1])+Number(replies?.[1]??0):undefined
  const canExpand=!!next
  const partial=pending||!!hidden||!!conflicts||!!skipped||!!oversized||(!volume&&posts.some(p=>p.outsideParent))||
    (expected!==undefined&&loaded!==expected)
  return {thread:{url,title,kind,number,repository,posts,captured:new Date().toISOString(),partial,
    section:volume,oversized,expected,canExpand,audit:{loaded,duplicates,conflicts,skipped,pending,media,hidden,recovered,issueIds}} satisfies Thread,elements}
}

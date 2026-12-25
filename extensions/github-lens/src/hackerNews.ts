import {maxReadablePosts} from '../helper/graph.mjs'
import type {Thread,Post} from './capture'
import type {Page} from './pages'

// HN has ordered depth-first rows, not one enclosing element per branch.
// Track skipped ancestors too. A hidden reply must not inherit an unrelated parent.
export function collectHN(doc:Document,page:Page,wanted:number,whole=false){
  const root=doc.querySelector<HTMLElement>('tr.athing.submission')
  const heading=root?.querySelector<HTMLElement>('.titleline>a')
  const info=root?.nextElementSibling
  const title=heading?.innerText.trim().slice(0,300)
  if(!root||!heading||!info||!title||root.id!==page.number)throw Error('请打开 Hacker News 主题页，等首帖加载完成。')
  const description=info.nextElementSibling?.querySelector<HTMLElement>('.toptext')
  const visible=(e:HTMLElement)=>!!e.getClientRects().length&&!e.closest('[hidden],[aria-hidden="true"],.noshow')&&getComputedStyle(e).visibility==='visible'
  const top=description&&visible(description)?description.innerText.trim():''
  const body=top?title+'\n\n'+top:title
  if(body.length>60000)throw Error('首帖超过 6 万字符。请直接阅读原页。')
  function metadata(box:Element){
    const age=box.querySelector('.age')?.getAttribute('title')?.split(' ')[0]
    return {author:box.querySelector('a[href^="user?id="]')?.textContent?.trim().slice(0,60)||'HN',
      time:age&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(age)?age+'Z':''}
  }
  const posts:Post[]=[{id:1,position:1,anchor:root.id,text:body,own:body,...metadata(info),quotes:[],
    ...(wanted>1?{contextOnly:true}:{})}]
  const elements=new Map([[root.id,top?description!:heading]])
  const depths:Array<string|undefined>=[]
  const anchors=new Map([[root.id,1]])
  const seen=new Set([root.id])
  let bytes=body.length,count=1,position=1,section=1,first=1,more=false,oversized=0
  let partial=!!doc.querySelector('a.morelink')
  const rows=doc.querySelectorAll<HTMLElement>('.comment-tree tr.athing.comtr')
  for(const row of rows){
    const rawDepth=row.querySelector('.ind')?.getAttribute('indent')??''
    if(!/^\d{1,3}$/.test(rawDepth)){depths.length=0;partial=true;continue}
    const depth=Number(rawDepth)
    depths.length=depth
    const ancestor=depths[depth-1]
    const el=row.querySelector<HTMLElement>('.commtext')
    const anchor=row.id
    if(!el||!visible(el)||!/^\d{1,14}$/.test(anchor)||seen.has(anchor)){partial=true;continue}
    const text=el.innerText.trim()
    if(!text||/^\[(?:deleted|dead|flagged)\]$/.test(text)){partial=true;continue}
    if(text.length>60000){oversized++;continue}
    seen.add(anchor)
    depths.push(anchor)
    if(count>=(whole?maxReadablePosts:150)||bytes+text.length>(whole?4500000:600000)){
      if(section===wanted){more=true;break}
      first=position+1;section++;count=1;bytes=body.length
    }
    bytes+=text.length;position++;count++
    if(section!==wanted)continue
    const parent=ancestor?anchors.get(ancestor):undefined
    const id=posts.length+1
    const parts=text.split(/\n/),quotes=new Set<number>()
    const clean=(v:string)=>v.replace(/\s+/g,' ').trim()
    const quoted=(v:string)=>/^>\s*\S/.test(v)
    for(const q of parts.filter(quoted)){
      const fragment=clean(q.replace(/^>+\s*/,''))
      if(fragment.length<20)continue
      const matches=posts.filter(p=>clean(p.own).includes(fragment))
      if(matches.length===1)quotes.add(matches[0].id)
    }
    const own=parts.filter(s=>!quoted(s)).join('\n').trim()
    posts.push({id,position,anchor,text,own,...metadata(row.querySelector('.comhead')??row),
      code:Array.from(el.querySelectorAll<HTMLElement>('pre')).filter(visible).map(e=>e.innerText),
      quotes:[...quotes],parent,...(depth&&!parent?{outsideParent:true}:{})})
    elements.set(anchor,el);anchors.set(anchor,id)
  }
  if(section!==wanted)throw Error('未读取到该段，请先展开回复。')
  const {url,kind,number,repository}=page
  return {thread:{url,kind,number,repository,title,posts,captured:new Date().toISOString(),partial,oversized,
    section:more||section>1?{number:section,first,more}:undefined} satisfies Thread,elements}
}

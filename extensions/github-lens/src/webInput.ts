import {hash} from '../helper/graph.mjs'
import {readBatch,type SourceMessage} from './inputs'
import type {InputReader} from './readers'

export interface WebPage { tabId:number; href:string; host:string; source:string }
export interface Recipe { row:string; body:string; author:string; id:string; reply:string }
export const initialRecipe:Recipe={row:'.comment',body:'.body',author:'.author',id:'id',reply:''}
export async function selectedPage(fragment:string):Promise<WebPage|undefined> {
  const match=/^#tab=(\d+)$/.exec(fragment)
  if(!match)return
  const tabId=Number(match[1])
  const {url}=await chrome.tabs.get(tabId)
  if(!url||!/^https?:\/\//.test(url))return
  const host=new URL(url).host
  // The persistent source identifier never contains private query parameters.
  return {tabId,href:url,host,source:'web:'+host+':'+(await hash(url))}
}

/** Runs in the isolated world of the single tab the user activated. Keep
 * self-contained. Only rendered text and the chosen ID fields can leave it. */
export function extractRows(href:string, recipe:Recipe) {
  if(location.href!==href)return {error:'网页地址已变化，请在目标页重新点插件。'}
  const attribute=(key:string)=>/^(?:id|data-[a-z0-9_.:-]{1,60})$/i.test(key)
  if(!attribute(recipe.id)||recipe.reply&&!attribute(recipe.reply))return {error:'编号字段只能是 id 或 data- 开头的属性。'}
  if(!recipe.row||Object.values(recipe).some(v=>typeof v!=='string'||v.length>200))
    return {error:'请填写有效的发言元素选择器。'}
  const visible=(el:Element|null):el is HTMLElement=>!!el && el instanceof HTMLElement &&
    !el.closest('[hidden],[aria-hidden=true],template,script,style,form,input,textarea,select,[contenteditable]:not([contenteditable=false]),details:not([open])')
    && el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})
  // innerText already omits display:none, but it can still include
  // descendants marked aria-hidden or made invisible with opacity.
  const readable=(root:HTMLElement)=>{
    const hidden=new Set<Element>()
    for(const node of root.querySelectorAll('*')){
      if(node.hasAttribute('hidden')||node.getAttribute('aria-hidden')==='true'||
          getComputedStyle(node).opacity==='0')hidden.add(node)
    }
    if(!hidden.size)return root.innerText.trim()
    const pieces:string[]=[]
    const append=(node:Node)=>{
      if(node.nodeType===Node.TEXT_NODE){pieces.push(node.textContent||'');return}
      if(!(node instanceof HTMLElement)||hidden.has(node)||node.matches('script,style,template,noscript'))return
      const style=getComputedStyle(node)
      if(style.display==='none'||style.visibility!=='visible')return
      const line=node.tagName==='BR'||style.display==='block'
      if(line)pieces.push('\n')
      for(const child of node.childNodes)append(child)
      if(line)pieces.push('\n')
    }
    append(root)
    return pieces.join('').replace(/\n{3,}/g,'\n\n').trim()
  }
  const label=(s:string,length:number)=>s.replace(/[\p{Cc}\p{Cf}\s]+/gu,' ').slice(0,length).trim()
  try {
    const messages:SourceMessage[]=[]
    let bytes=0,skipped=0
    const rows=document.querySelectorAll(recipe.row)
    if(rows.length>5000)return {error:'匹配范围太大，请缩小发言元素的选择范围。'}
    for(const el of rows) {
      if(!visible(el))continue
      const id=el.getAttribute(recipe.id)?.trim()
      const body=recipe.body?el.querySelector(recipe.body):el
      if(!id||!visible(body)||body.querySelector('form,input,textarea,select,[contenteditable]:not([contenteditable=false])')){
        skipped++
        continue
      }
      const text=readable(body)
      if(!text){skipped++;continue}
      bytes+=text.length
      if(bytes>4500000||messages.length>=2000)return {error:'当前选择超过 2,000 条或 450 万字符，请缩小范围。'}
      const name=recipe.author?el.querySelector(recipe.author):null
      const author=visible(name)&&!name.querySelector('input,textarea,form,select,[contenteditable]')?label(readable(name),120):''
      const replyTo=recipe.reply?el.getAttribute(recipe.reply)?.trim():''
      if(id.length>200||(replyTo?.length??0)>200)return {error:'消息编号过长，请检查编号属性。'}
      messages.push({id,text,...(author?{author}:{}),...(replyTo?{replyTo}:{})})
    }
    if(!messages.length)return {error:'没有匹配带编号的可见发言，请检查选择器和编号属性。'}
    return {title:label(document.title,300),messages,skipped}
  } catch {return {error:'选择器格式有误，请使用 CSS 选择器。'}}
}

export function webInput(page:WebPage, recipe:Recipe):InputReader {
  return {name:page.host, async read(signal) {
    signal.throwIfAborted()
    const result=await chrome.scripting.executeScript({
      target:{tabId:page.tabId},func:extractRows,args:[page.href,recipe]
    }).catch(()=>{throw Error('无法访问原页。请保持原标签页打开，并从该页点击插件。')})
    signal.throwIfAborted()
    const data=result[0]?.result
    if(!data?.messages)throw Error(data?.error||'无法读取原页。')
    return {batch:readBatch({source:page.source,title:data.title||page.host,messages:data.messages}),partial:!!data.skipped}
  }}
}

// A short-lived browser highlight. Do not insert HTML into a user's comment or
// alter their text selection. If the line no longer exists, show the whole post.
export function showSource(body:HTMLElement,text?:string){
  body.scrollIntoView({block:'center',behavior:'instant'})
  const pulse=()=>body.animate([{backgroundColor:'#e3aa3959'},{backgroundColor:'transparent'}],{duration:2100})
  if(!text||text.length>1200||!CSS.highlights||typeof Highlight==='undefined'){pulse();return}
  const nodes:Array<{start:number;end:number;node:Text}>=[]
  const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT)
  let original='',item
  while((item=walker.nextNode())){
    const node=item as Text,parent=node.parentElement
    if(!parent||parent.closest('blockquote,[hidden],[aria-hidden=true],details:not([open])')||!parent.getClientRects().length)continue
    const start=original.length
    original+=node.data
    nodes.push({node,start,end:original.length})
  }
  const pos=original.indexOf(text)
  const first=nodes.find(n=>n.start<=pos&&n.end>pos)
  const last=nodes.find(n=>n.start<pos+text.length&&n.end>=pos+text.length)
  if(!first||!last||pos!==original.lastIndexOf(text)){pulse();return}
  const range=new Range()
  range.setStart(first.node,pos-first.start)
  range.setEnd(last.node,pos+text.length-last.start)
  if(range.toString()!==text){pulse();return}
  const bounds=range.getBoundingClientRect()
  if(!bounds.height){pulse();return}
  if(bounds.top<80||bounds.bottom>innerHeight-50)
    window.scrollBy({top:bounds.top+bounds.height/2-innerHeight/2,behavior:'instant'})
  const style=document.createElement('style')
  const name='gonglun-lens-source'
  style.textContent='::highlight(gonglun-lens-source){background-color:#ffe19a;color:#20251d}'
  document.documentElement.append(style)
  const highlight=new Highlight(range)
  CSS.highlights.set(name,highlight)
  window.setTimeout(()=>{
    if(CSS.highlights.get(name)===highlight)CSS.highlights.delete(name)
    style.remove()
  },5500)
}

// Only trusted, visible GitHub paging controls are candidates for a user-initiated
// read. Text inside a comment or a suggested action from a model is never a control.
const content='.markdown-body,.js-comment-body,[data-testid="markdown-body"],.comment-body,blockquote,pre,template,[contenteditable],[hidden],[aria-hidden=true],details:not([open])'
export function paging(doc:Document,url:string){
  const page=new URL(url)
  const isIssue=/\/(?:issues|pull)\/\d+$/.test(page.pathname)
  let next:HTMLButtonElement|undefined,pending=false
  for(const b of doc.querySelectorAll<HTMLElement>('button,.js-load-more-comments,.ajax-pagination-btn')){
    if(b.closest(content)||!b.getClientRects().length||getComputedStyle(b).visibility==='hidden')continue
    const id=b.getAttribute('data-testid')||''
    const label=(b.innerText||b.getAttribute('aria-label')||'').replace(/\s+/g,' ').trim()
    const top=/^issue-timeline-load-more-(?:load-)?(?:top|bottom)$/.test(id)
    const previous=/^(?:Load (?:previous|more|earlier|next) activity|加载之前的活动|加载更多动态)$/i.test(label)
    const reply=b.getAttribute('data-disable-with')==='Loading more replies...'
    const ajax=b.matches('.ajax-pagination-btn')
    if(!top&&!previous&&!reply&&!ajax&&id!=='load-more-activity'&&!b.matches('.js-load-more-comments'))continue
    pending=true
    if(next||!(b instanceof HTMLButtonElement)||b.disabled||b.getAttribute('aria-disabled')==='true'||
      b.matches('[form],[formmethod],[formaction],[formtarget],[formnovalidate],[popovertarget]'))continue
    const form=b.form
    if(!form){
      if(isIssue&&b.type==='button'&&!b.closest('[id^="issuecomment-"],[data-testid="issue-comment"],.js-comment')&&
        (top&&!!b.closest('[data-testid^="issue-timeline-load-more-container-"]')&&/^Load more$/i.test(label)
          ||previous&&!!b.closest('.react-comments-container,[data-testid="issue-viewer-comments-container"]')))next=b
      continue
    }
    if(isIssue||form.method!=='get'||form.target||!form.contains(b)||form.closest(content))continue
    const action=new URL(form.action)
    if(action.origin!==page.origin||action.username||action.password||action.hash)continue
    const tail=action.pathname.slice(page.pathname.length)
    if(!action.pathname.startsWith(page.pathname+'/'))continue
    if(reply&&/^\/comments\/\d+\/threads$/.test(tail)&&!action.search||
      ajax&&tail==='/pages'&&form.matches('.js-ajax-pagination')&&
      action.search&&Array.from(action.searchParams).every(([k,v])=>/^(before|after)$/.test(k)&&/^[\w=+/-]{1,512}$/.test(v)))next=b
  }
  return {next,pending}
}

// Stop on a stale route, a missing public marker or lack of progress. Never
// click repeatedly without a new set of rendered posts. The page owns all I/O.
export async function expandVisible(doc:Document,url:string,allowed:()=>boolean){
  const signature=()=>Array.from(doc.querySelectorAll<HTMLElement>('[id^="issuecomment-"],[id^="discussioncomment-"],[data-testid="issue-comment"],.markdown-body'))
    .map(node=>node.id||node.tagName).join(',')
  const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
  const start=Date.now()
  for(let n=0;n<12&&Date.now()-start<30000;n++){
    if(!allowed())throw Error('原页已改变，已停止补读。')
    const b=paging(doc,url).next
    if(!b){
      if(!n)throw Error('未找到可安全展开的按钮。请在原页展开评论后重新读取。')
      return
    }
    const before=signature()
    b.click()
    for(let j=0;j<40;j++){
      await pause(160)
      if(!allowed())throw Error('补读已停止，重新读取即可查看当前发言。')
      if(signature()!==before){await pause(350);break}
      if(j===39)return
    }
  }
}

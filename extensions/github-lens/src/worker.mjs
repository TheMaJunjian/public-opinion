import {pageAt} from './pages.ts'
import {discover} from './discover.mjs'
import examples from './samples.json'
import topics from './guides.json'
import {guideRows} from '../helper/recipes.mjs'
import {validRows} from '../helper/graph.mjs'
import {readerOnly} from './edition.ts'
const samples=__GL_READER__?{}:examples
import {approved,covered,invitation} from './consent.mjs'

// Chrome can start navigating before an unpacked extension has registered.
// Only finish an explicit TryView launch in its original tab. Installing the
// extension normally never creates or redirects a tab.
if(!__GL_READER__){
  const studio=chrome.runtime.getURL('studio.html')
  const resumeTrial=async()=>{
    const tabs=await chrome.tabs.query({url:studio+'*'})
    for(const tab of tabs){
      if(tab.id!=null&&(tab.pendingUrl||tab.url)===studio+'?trial=1')
        await chrome.tabs.update(tab.id,{url:studio}).catch(()=>{})
    }
  }
  chrome.runtime.onInstalled.addListener(resumeTrial)
  chrome.runtime.onStartup.addListener(resumeTrial)
}

// Configuration is packaged by the operator, never supplied by page markup.
let settings
const channel=()=>settings??=fetch(chrome.runtime.getURL('channel.json')).then(r=>r.json()).catch(()=>null)
chrome.action.onClicked.addListener(async tab=>{
  if(!readerOnly&&!pageAt(tab.url??'')){
    // activeTab is only used after the user chooses a selector and asks
    // for a preview in the extension's own top-level page.
    const source=/^https?:\/\//.test(tab.url??'')?'#tab='+tab.id:''
    await chrome.tabs.create({url:chrome.runtime.getURL('studio.html')+source})
    return
  }
  try{
    if(!pageAt(tab.url??''))throw Error()
    await chrome.scripting.executeScript({target:{tabId:tab.id},files:['entry.js']})
    if(!await chrome.tabs.sendMessage(tab.id,{op:'open'},{frameId:0}))throw Error()
    await chrome.action.setBadgeText({text:'',tabId:tab.id})
    await chrome.action.setTitle({title:'公论 · 打开讨论消息图',tabId:tab.id})
  }catch{
    await chrome.action.setBadgeText({text:'?',tabId:tab.id})
    await chrome.action.setTitle({tabId:tab.id,title:readerOnly?'请打开可确认公开的 GitHub 讨论、议题或拉取请求对话页':'请打开 GitHub 的 Discussion、Issue、PR 或 Hacker News 主题页'})
  }
})

const ongoing=new Set()
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local'||!changes.indexConsent)return
  for(const pending of ongoing)pending.abort()
})
async function lookup(page,m){
  const {auto=true,indexConsent}=await chrome.storage.local.get(['auto','indexConsent'])
  if(m.automatic&&auto===false)return {auto}
  const config=await channel()
  const linked=covered(config,page)
  const permission=linked?invitation(config,indexConsent,auto):{auto}
  const enabled=linked&&permission.enabled===true
  const selected=linked&&!enabled?null:config
  const ac=new AbortController()
  const query=async(url,opts)=>{
    if(!enabled||!approved(config,(await chrome.storage.local.get('indexConsent')).indexConsent))
      throw Error('尚未授权目录访问。')
    return fetch(url,{...opts,signal:AbortSignal.any([ac.signal,opts.signal])})
  }
  if(enabled)ongoing.add(ac)
  try{
    const result=await discover(page,m.section,enabled?{}:samples,selected,query,m.fresh===true,
      file=>fetch(chrome.runtime.getURL(file)))
    if(enabled&&(ac.signal.aborted||!approved(config,(await chrome.storage.local.get('indexConsent')).indexConsent)))
      return invitation(config,null,auto)
    if(m.section===1&&(!readerOnly||linked&&config.scope==='public')){
      const topic=topics.find(x=>x.url.toLowerCase()===page.url.toLowerCase())
      if(topic){
        try{
          const book=await fetch(chrome.runtime.getURL('guides/'+topic.key+'.json')).then(r=>r.json())
          // The public GitHub reader ships only hash/number tuples, with
          // neither page text nor the model helper. An offline reader stays empty.
          const packaged=readerOnly?book:book.url===topic.url?guideRows(book):null
          if(validRows(packaged)){
            if(!result.rows)return {...permission,...result,rows:packaged,source:'sample'}
            // Keep immutable example rows independent of the remote revision.
            // They may fill a gap locally but must never be re-published.
            if(result.source==='channel')return {...permission,...result,packaged}
          }
        }catch{/* A reader may have been packaged without examples. */}
      }
    }
    return {...permission,...result}
  }finally{ongoing.delete(ac)}
}
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  if(sender.id!==chrome.runtime.id||sender.tab?.id==null)return
  const page=pageAt(sender.url??'')
  if(sender.frameId===0&&page&&m?.op==='discover'&&Number.isSafeInteger(m.section)&&m.section>0&&m.section<=9999){
    lookup(page,m).then(reply,()=>reply({failed:true}))
    return true
  }
  // The extension frame can only address its own tab. A capability is also
  // verified in the top frame. Embedding index.html confers no access.
  if(sender.frameId===0||!sender.url?.startsWith(chrome.runtime.getURL('index.html'))||
    !['read','close','locate','expand','halt','verify','refresh'].includes(m?.op))return
  chrome.tabs.sendMessage(sender.tab.id,m,{frameId:0}).then(reply,()=>reply(null))
  return true
})

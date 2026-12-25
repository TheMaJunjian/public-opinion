import {createRoot} from 'react-dom/client'
import {useCallback,useEffect,useMemo,useState} from 'react'
import '../../../frontend/src/index.css'
import '../../../frontend/src/theme/index.css'
import './style.css'
import './showcase.css'
import {createLocalMessageFile} from '../../../frontend/src/utils/localMessageFile'
import {LocalDiscussion} from '../../../frontend/src/utils/localDiscussion'
import {validateExportForViewing} from '../../../frontend/src/utils/exportArchive'
import type {ExportData} from '../../../frontend/src/api/client'
import Workbench,{type Opened} from './Workbench'

const title='离线编辑发生冲突，应该保留哪一版？'
const text=[
  '两个人离线编辑同一份文档，重新联网后保留哪一版？',
  '保留最后保存的版本。比较两次保存时间就行。',
  '如果两人改的是不同段落，两个改动都应该保留。',
  '无论怎样合并，先保留原来的两份草稿，方便撤销。',
  '一台电脑的时钟快了十分钟，旧稿反而会覆盖新稿。',
  '可以跟共同底稿比较，找出各自修改的段落。',
  '冲突解决后，原来的两份草稿还要留多久？',
  '同一段被双方改过才让人选择，其他段落自动合并。'
]
const labels=['议题','提议','提议','提议','反例','做法','追问','修订']
const edges:[number,number,string][]=[
  [2,1,'提议'],[3,1,'提议'],[4,1,'提议'],[5,2,'反例'],[6,3,'做法'],[7,4,'追问'],[8,3,'修订']
]
async function assemble(){
  let data:ExportData=createLocalMessageFile()
  data.scope.title='公论 · 模拟讨论 · '+title
  data.view={username:'记录者',mode:'graph',messageFilter:{hideJoin:true,hideSettlement:true},homeFilter:null,
    cleanFilters:[],classificationId:null,discussion:{mode:'discussion',collapsed:[]}}
  const tx=new LocalDiscussion(data,'演示')
  const ids=['']
  for(const [i,line] of text.entries()){
    const r=await tx.createMessage('root',{content:'0'+(i+1)+'  ·  '+labels[i]+'\n'+line})
    ids.push(r.id)
  }
  for(const [from,to,label] of edges){
    await tx.createRelation('root',{relationType:'REFERENCE',sourceMessageId:ids[from],
      targetRefs:[{kind:'message',messageId:ids[to]}],payload:{label}})
  }
  await tx.commit(async next=>{data=next})
  data.viewerUsername='记录者'
  data.view!.username='记录者'
  const short=new Map(ids.slice(1).map((id,n)=>[id,'demo-0'+(n+1)]))
  const clear=JSON.stringify(data,(key,val)=>['id','messageId','sourceMessageId'].includes(key)&&typeof val==='string'?short.get(val)??val:val)
  return validateExportForViewing(JSON.parse(clear)).data
}
function measure(){return Math.max(.5,Math.min(1,Math.floor(100*Math.min(window.innerWidth/1670,(window.innerHeight-100)/791))/100))}
function Showcase({data}:{data:ExportData}){
  const [zoom,size]=useState(measure)
  const [message,notify]=useState('')
  const [tip,setTip]=useState(false)
  const reset=useCallback(()=>window.location.reload(),[])
  useEffect(()=>{
    const refresh=()=>size(measure())
    window.addEventListener('resize',refresh)
    return ()=>window.removeEventListener('resize',refresh)
  },[])
  const viewer=useMemo<Opened>(()=>({data,discussionLayoutId:(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-',''),back:()=>setTip(true),excerpts:new Map(),
    warn:notify,save:async()=>notify('本地编辑仅在本次演示有效。请下载阅览文件以保留改动。')}),[data])
  return <>
    <header className="tour">
      <b>公论</b><span className="tour-label">模拟讨论</span>
      <strong>{title}</strong>
      <button onClick={()=>setTip(true)}>怎么体验</button>
      <button onClick={()=>size(s=>Math.max(.48,s-.08))} aria-label="缩小">−</button>
      <button onClick={()=>size(measure())} aria-label="适应窗口">{Math.round(zoom*100)}%</button>
      <button onClick={()=>size(s=>Math.min(1.2,s+.08))} aria-label="放大">+</button>
    </header>
    <div className="tour-hint">
      <span>{message||'第 05 条反例在质疑哪个提议？在工作台右上角切换消息表和消息图，对照两种读法。'}</span>
      <small>仅本机 · 刷新清空编辑</small>
    </div>
    <Workbench opened={viewer} zoom={zoom}/>
    {tip&&<div className="tour-mask" role="presentation" onClick={()=>setTip(false)}>
      <section role="dialog" aria-modal="true" aria-label="怎么体验" onClick={e=>e.stopPropagation()}>
        <h2>同一组发言，两种读法</h2>
        <p>消息表按时间排列。消息图把同一提议下的反例、追问和修订放在一起。点「切换为消息表」或「切换为消息图」来回对照。</p>
        <p>沿第 05 条的连线，可以找到第 02 条按时间覆盖的提议。再看看第 08 条从哪条建议发展而来。</p>
        <p>8 条发言和 7 条关系都是为演示编写的。这里使用公论的真实工作台，没有接入网站、模型或公共索引。贡献点未在这次演示中模拟。</p>
        <p>「本地发送」仅在本页生效。刷新会清空编辑，改动需要保留时请先点「下载阅览文件」。浏览器可能记住界面偏好。</p>
        <div><button onClick={reset}>重置演示</button><button autoFocus onClick={()=>setTip(false)}>返回讨论</button></div>
      </section>
    </div>}
  </>
}
const target=document.getElementById('root')!
assemble().then(data=>createRoot(target).render(<Showcase data={data}/>)).catch(()=>{
  target.textContent='请在最新的 Chrome 或 Edge 浏览器中打开完整演示文件。'
})

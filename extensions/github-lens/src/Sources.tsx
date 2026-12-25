import {useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {Modal} from './Dialogs'
import {readSourceFile} from './inputs'
import {candidates,ingest,type IngestResult} from './ingest'
import {fileInput,type InputReader} from './readers'
import {LocalInputBusy,type LocalDocumentChange,type OfferComments} from '../../../frontend/src/context/LocalDocumentHost'

type Props = { change:LocalDocumentChange | null; offer:OfferComments|null; original?:InputReader }
const message = (e:unknown) => e instanceof Error ? e.message : '无法完成读取。'
const interval = 3000
type Picker = (options: {multiple:false;types:{description:string;accept:Record<string,string[]>}[]})=>Promise<FileSystemFileHandle[]>
const pick = window.self === window.top ? (window as Window & {showOpenFilePicker?:Picker}).showOpenFilePicker : undefined

function summary(r:IngestResult, partial?:boolean) {
  return ['新增 '+r.added+' 条发言', '补入 '+r.linked+' 条关系', r.unchanged?'已有 '+r.unchanged+' 条':'',
    r.conflicts?r.conflicts+' 条已变更，保留工作稿原文':'', r.pending?r.pending+' 条关系待核对':'',
    partial?'仅当前可见部分':''].filter(Boolean).join(' · ')
}

/** Input is read outside the workbench lock. Resolve references against the
 * current revision only after the live host has finished its latest edit. */
export function Sources({change,offer,original}:Props) {
  const [open,show]=useState(false)
  const [active,follow]=useState<InputReader>()
  const [busy,loading]=useState(false)
  const [status,report]=useState('')
  const [error,warn]=useState('')
  const [added,total]=useState(0)
  const [review,moderate]=useState(false)
  const sink=useRef(offer)
  const running=useRef<AbortController>()
  const current=useRef(change)
  const upload=useRef<HTMLInputElement>(null)
  useLayoutEffect(()=>{current.current=change},[change])
  useLayoutEffect(()=>{
    sink.current=offer
    if(review&&!offer&&running.current){
      stop()
      warn('主持窗口已关闭，已停止送入待选。')
    }
  },[offer,review])
  useLayoutEffect(()=>()=>{running.current?.abort()},[])

  function stop() {
    running.current?.abort()
    running.current=undefined
    loading(false)
    follow(undefined)
  }
  async function start(reader:InputReader,repeat=false) {
    stop()
    const ac = new AbortController()
    const {signal} = ac
    running.current=ac
    if(repeat)follow(reader)
    warn('');report('');total(0)
    let timer:number|undefined
    signal.addEventListener('abort',()=>window.clearTimeout(timer),{once:true})
    const step = async () => {
      try {
        if (signal.aborted || repeat && document.hidden) return
        loading(true)
        const input = await reader.read(signal)
        signal.throwIfAborted()
        if(!input){report('等待新发言，JSONL 每条请以换行结束。');return}
        if(review) {
          const lines=await candidates(input.batch,input.page)
          signal.throwIfAborted()
          if(!sink.current)throw Error('请先打开直播主持窗口。')
          const {added,overflow}=sink.current(lines)
          if(!overflow)input.acknowledge?.()
          total(n=>n+added)
          report('送入待选 '+added+' 条，未写入工作稿。'+(overflow?'待选区已满，还有 '+overflow+' 条，请先处理后续读。':''))
          if(!repeat)stop()
          return
        }
        if(!current.current)throw Error('工作台仍在打开，请稍后重试。')
        let result:IngestResult|undefined
        await current.current(async data=>{
          result=await ingest(data,input.batch,input.page)
          signal.throwIfAborted()
          return result.data
        })
        if(signal.aborted||!result)return
        input.acknowledge?.()
        if(result.added||result.linked)input.afterDisplay?.()
        const count=result.added
        total(n=>n+count)
        report(summary(result,input.partial))
        if(!repeat)stop()
      } catch(e) {
        if(signal.aborted)return
        if(repeat&&e instanceof LocalInputBusy){report('工作稿正在保存，稍后继续读取。');return}
        stop()
        warn(message(e))
      } finally {
        if(!signal.aborted) {
          loading(false)
          if(repeat)timer=window.setTimeout(step,interval)
        }
      }
    }
    await step()
  }
  async function choose() {
    if(!pick)return
    try {
      const [handle]=await pick.call(window,{multiple:false,types:[{description:'通用发言数据',accept:{'application/json':['.json','.jsonl']}}]})
      if(handle)await start(fileInput(handle),true)
    } catch(e) {if(!(e instanceof DOMException&&e.name==='AbortError'))warn(message(e))}
  }
  const disabled=!change||busy||!!active||review&&!offer
  return <>
    <button className="gv-sources" type="button" onClick={()=>show(true)} aria-label="消息来源" title={error||'接入文件或跟读原帖'}>
      {error?'来源 · 已停止':active?(review?'● 送入待选':'● 跟读中')+' +'+added:'消息来源'}
    </button>
    {open&&createPortal(<Modal title="消息来源" close={()=>show(false)}>
      <div className="gv-route">
        <label><input type="checkbox" checked={review} disabled={busy||!!active||(!offer&&!review)}
          onChange={event=>{moderate(event.target.checked);report('');warn('')}}/>新发言先送到主持人待选区</label>
        <p>{review?'主持人逐条选关系后才会上屏。关闭主持窗口会停止跟读并清空待选。':
          '直接合并到工作稿，保留原文、批注和直播追问。'+(!offer?'如需筛选，请先打开「直播主持」。':'')}</p>
      </div>
      {original&&<section className="ln-section">
        <strong>{original.name}</strong>
        <p>只读网页已加载的发言。跟读时每 3 秒检查一次，不调用模型或共享目录。</p>
        <div className="ln-row gv-reader-buttons">
          <button className="ln-primary" disabled={disabled} onClick={()=>void start(original)}>更新原帖</button>
          <button className="ln-secondary" disabled={disabled} onClick={()=>void start(original,true)}>跟读原帖</button>
          {original.expand&&<button className="ln-secondary" disabled={disabled} title="在原页尝试展开加载更多评论，然后合并到当前工作稿"
            onClick={()=>void start({name:original.name,read:original.expand!})}>展开并补读</button>}
        </div>
      </section>}
      <section className="ln-section">
        <strong>其他平台</strong>
        <p>导入通用 JSON 或 JSONL 文件。请只接入获准使用的文字。</p>
        <div className="ln-row">
          <button className="ln-secondary" disabled={disabled} onClick={()=>upload.current?.click()}>合并文件</button>
          {pick&&<button className="ln-secondary" disabled={disabled} onClick={()=>void choose()}>跟读文件</button>}
        </div>
        <input hidden ref={upload} type="file" aria-label="合并通用消息文件" accept=".json,.jsonl" onChange={e=>{
          const file=e.currentTarget.files?.[0]
          e.currentTarget.value=''
          if(file)void start({name:file.name,read:async()=>({batch:await readSourceFile(file)})})
        }}/>
      </section>
      <p>窗口识别、粘贴弹幕和弹幕文件从工作台「直播主持」进入。待选内容仅在主持窗口可见。</p>
      {active&&<div className="ln-row"><strong className="ln-fill">{active.name} · 跟读已新增 {added} 条</strong>
        <button className="ln-secondary" onClick={stop}>停止跟读</button></div>}
      {busy&&!active&&<button className="ln-secondary" onClick={stop}>停止读取</button>}
      {error&&<p className="ln-alert" role="alert">{error}</p>}
      <footer className="ln-row"><span className="ln-fill" role="status">{busy?'正在读取…':status}</span>
        <button className="ln-primary" onClick={()=>show(false)}>回到讨论</button></footer>
    </Modal>,document.body)}
  </>
}

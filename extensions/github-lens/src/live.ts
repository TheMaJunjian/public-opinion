import {registerWindowCommentReader, type OpticalRow} from '../../../frontend/src/utils/windowCommentFeed'
import {setLocalCommentMatcher} from '../../../frontend/src/utils/localCommentFeed'
import {createCommentMatcher, type CommentMatcher, type CommentWeights} from '../../../frontend/src/utils/localCommentInference'

// Each capture has its own worker. The semantic model starts only when a
// host requests a suggestion. A reader never downloads a runtime or weights.
function runner<T>(name:'optical'|'meaning') {
  const worker = new Worker(chrome.runtime.getURL('offline/' + name + '.mjs'), {type:'module'})
  const queue = new Map<number, {resolve:(value:T)=>void; reject:(error:Error)=>void; timer:number}>()
  let counter = 0, closed = false
  function close(error = Error('本机识别已停止。')) {
    if (closed) return
    closed = true
    worker.terminate()
    for (const p of queue.values()) { window.clearTimeout(p.timer); p.reject(error) }
    queue.clear()
  }
  worker.onerror = () => close(Error('浏览器无法启动本机识别，请检查插件安装。'))
  worker.onmessage = ({data}) => {
    const req = queue.get(data.id)
    if (!req) return
    if (data.error) { close(Error('本机识别失败，请重试或切换到手动主持。')); return }
    window.clearTimeout(req.timer)
    queue.delete(data.id)
    req.resolve(data)
  }
  function run(input:object, transfer:Transferable[] = []) {
    return new Promise<T>((resolve,reject) => {
      if (closed) return reject(Error('本机识别已停止。'))
      const id = ++counter
      const timer = window.setTimeout(() => close(Error('本机识别超时，请重试。')),30000)
      queue.set(id,{resolve,reject,timer})
      try { worker.postMessage({...input,id}, transfer) }
      catch { close(Error('无法传入识别内容。')) }
    })
  }
  return {run,close}
}

function optical() {
  const reader = runner<{rows:OpticalRow[]}>('optical')
  return {
    close:() => reader.close(),
    async recognize(pic:ImageBitmap, format:string) {
      try { return (await reader.run({pic,format}, [pic])).rows }
      catch (e) { pic.close(); throw e }
    }
  }
}

async function semantic() {
  const response = await fetch(chrome.runtime.getURL('offline/comment-intent.json'))
  if (!response.ok) throw Error('缺少本机关系模型。')
  const weights = await response.json() as CommentWeights
  const worker = runner<{vectors:Float32Array[]}>('meaning')
  const cache = new Map<string,Float32Array>()
  const match = createCommentMatcher(async (texts, signal) => {
    const missing = [...new Set(texts.filter(t => !cache.has(t)))]
    for (let i=0;i<missing.length;i+=8) {
      signal?.throwIfAborted()
      const slice = missing.slice(i,i+8)
      const {vectors} = await worker.run({texts:slice})
      signal?.throwIfAborted()
      slice.forEach((text,j) => cache.set(text,vectors[j]))
    }
    const rows = texts.map(t => cache.get(t)!)
    while (cache.size > 512) cache.delete(cache.keys().next().value!)
    return rows
  }, weights)
  return {match, close:() => {cache.clear(); worker.close()}}
}

export function registerLive() {
  registerWindowCommentReader(optical)
  let ready:ReturnType<typeof semantic> | undefined
  let idle:number | undefined
  const release = () => {
    if (idle) window.clearTimeout(idle)
    void ready?.then(m => m.close(), () => {})
    ready = undefined
  }
  const match:CommentMatcher = async (text,candidates,options) => {
    if (idle) window.clearTimeout(idle)
    const active = ready ??= semantic()
    try { return await (await active).match(text,candidates,options) }
    catch (e) { if (!options.signal?.aborted && ready === active) release(); throw e }
    finally { if (ready === active) idle = window.setTimeout(release,120000) }
  }
  setLocalCommentMatcher(match)
  window.addEventListener('pagehide', release)
  return release
}

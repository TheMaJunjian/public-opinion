// MV3 workers load only packaged modules. No blob: scripts, CDN or eval.
import * as ort from './ort.wasm.min.mjs'
ort.env.wasm.numThreads = 1
ort.env.wasm.proxy = false
ort.env.wasm.wasmPaths = new URL('./', import.meta.url).href
export {ort}

async function asset(name) {
  const response = await fetch(new URL(name, import.meta.url))
  if (!response.ok) throw Error('缺少本机模型资源')
  return response
}
export const model = async name => new Uint8Array(await (await asset(name)).arrayBuffer())
export const vocabulary = async name => (await asset(name)).text()

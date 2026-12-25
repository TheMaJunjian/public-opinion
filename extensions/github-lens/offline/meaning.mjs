import {ort, model, vocabulary} from './runtime.mjs'
// Runs in a dedicated worker. The vocabulary, weights and runtime are provided by the bundle.
const words = new Map();
let session;
const isSingle = /[\p{Script=Han}\p{P}\p{S}]/u;
function tokens(text) {
  const out = [words.get('[CLS]')];
  for (const part of text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/([\p{Script=Han}\p{P}\p{S}])/gu,' $1 ').trim().split(/\s+/u)) {
    if (!part) continue;
    if (words.has(part)) out.push(words.get(part));
    else if (isSingle.test(part) || part.length>100) out.push(words.get('[UNK]'));
    else {
      let indexes = [], start = 0;
      while (start < part.length) {
        let end=part.length, found;
        for (; end>start; --end) {
          found=words.get((start?'##':'')+part.slice(start,end));
          if(found!==undefined) break;
        }
        if(found===undefined) { indexes=[words.get('[UNK]')]; break; }
        indexes.push(found);
        start=end;
      }
      out.push(...indexes);
    }
    if(out.length>95) break;
  }
  return [...out.slice(0,95),words.get('[SEP]')];
}
async function encode(texts) {
  const list=texts.map(tokens), n=list.length, m=Math.max(...list.map(t=>t.length));
  const ids=new BigInt64Array(n*m), mask=new BigInt64Array(n*m), types=new BigInt64Array(n*m);
  list.forEach((row,i)=>row.forEach((t,j)=>{ids[i*m+j]=BigInt(t);mask[i*m+j]=1n;}));
  const input={};
  for (const key of session.inputNames) input[key]=new ort.Tensor('int64',({input_ids:ids,attention_mask:mask,token_type_ids:types})[key], [n,m]);
  const result=await session.run(input);
  const o=result.last_hidden_state||result[session.outputNames[0]], d=o.dims.at(-1), stride=o.dims.length===3?m*d:d;
  return list.map((_,i)=>{
    const v=o.data.slice(i*stride,i*stride+d);
    const norm=Math.sqrt(v.reduce((s,x)=>s+x*x,0))||1;
    return v.map(x=>x/norm);
  });
}
let ready
async function start(){
  const vocab=await vocabulary('vocab.txt')
  for(const [i,t] of vocab.split(/\r?\n/).entries())words.set(t,i)
  session=await ort.InferenceSession.create(await model('model_quantized.onnx'),{executionProviders:['wasm'],graphOptimizationLevel:'all'})
}
self.onmessage=async ({data:{id,texts}})=>{
  try{
    ready??=start()
    await ready
    self.postMessage({id,vectors:await encode(texts)})
  }catch(e){self.postMessage({id,error:String(e?.message||e).slice(0,250)})}
}

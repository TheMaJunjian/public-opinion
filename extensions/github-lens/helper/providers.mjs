import {modelRequest,validateResult,instruction,apiModel,localModel} from './engine.mjs'
import {readLocal} from './local.mjs'
import {auditInstruction,auditRequest,auditVerdict,localAudit} from './audit.mjs'
import {credential,configured} from './vault.mjs'

const ollama='http://127.0.0.1:11434'
const endpoint='https://api.openai.com/v1/responses'
const good=name=>typeof name==='string'&&/^[\w.:/-]{1,128}$/.test(name)&&!/(cloud|remote)/i.test(name)
const local=m=>!m.remote_model&&!m.remote_host&&!m.remoteModel&&!m.remoteHost&&
  (!m.capabilities||m.capabilities.includes('completion'))

async function post(url,payload,signal,key,request){
  const headers={'Content-Type':'application/json'}
  if(key)headers.Authorization='Bearer '+key
  const response=await request(url,{method:'POST',headers,body:JSON.stringify(payload),redirect:'error',signal})
  if(!response.ok){
    if(key){
      if(response.status===401)throw Error('OpenAI 未接受密钥。请重新录入或检查密钥是否已撤销。')
      if(response.status===429){
        const data=await response.json().catch(()=>({}))
        throw Error(data?.error?.code==='insufficient_quota'?'OpenAI 额度不足，请检查账户。':'OpenAI 请求受限，稍后可手动重试。')
      }
      if(response.status===403)throw Error('当前项目无权调用此 OpenAI 模型。')
      throw Error('OpenAI 请求失败，HTTP '+response.status+'。未自动重试。')
    }
    throw Error('本机 Ollama 请求失败，HTTP '+response.status+'。请确认模型可用于对话。')
  }
  return response.json()
}

export async function installed(request=fetch){
  const response=await request(ollama+'/api/tags',{signal:AbortSignal.timeout(3200),redirect:'error'})
  if(!response.ok)throw Error('Ollama 不可用。')
  const {models}=await response.json()
  return models.filter(m=>good(m.name)&&local(m)).map(m=>m.name).sort((a,b)=>Number(b===localModel)-Number(a===localModel))
}

export async function status(){
  let models=[],online=true
  try{models=await installed()}catch{online=false}
  return {version:3,captureAudit:true,relationsOnly:true,online,models,apiModel,configured:configured()}
}

// Separate server endpoints bind the operation. A relation confirmation cannot
// authorize a cloud audit. No user data can supply a tool, URL or header.
export const analyze=(job,signal,deps)=>infer(false,job,signal,deps)
export const audit=(job,signal,deps)=>infer(true,job,signal,deps)
async function infer(review,{provider,model,batch,packet,confirmed,auditConfirmed},signal,{request=fetch,getKey=credential}={}){
  const started=Date.now()
  const {schema,input}=review?auditRequest(packet):modelRequest(batch)
  const system=review?auditInstruction:instruction
  const finish=answer=>review?{verdict:auditVerdict(packet,answer)}:validateResult(batch,answer)
  const api=provider==='openai'
  let message,usage
  if(api){
    if((review?auditConfirmed:confirmed)!==true||model!==apiModel)throw Error('请先确认本次发送范围与 OpenAI 模型。')
    const key=await getKey()
    const result=await post(endpoint,{
      model,store:false,instructions:system,input,
      reasoning:{effort:'none'},max_output_tokens:review?500:1900,
      text:{format:{type:'json_schema',name:review?'gonglun_capture_check':'gonglun_relations',strict:true,schema}}
    },signal,key,request)
    if(result.status!=='completed')throw Error('OpenAI 没有完整返回结果，本批已跳过。')
    message=result.output?.find(r=>r.type==='message')?.content?.find(c=>c.type==='output_text')?.text
    usage={input:result.usage?.input_tokens,output:result.usage?.output_tokens,model:result.model}
  }else if(provider==='local'){
    if(!good(model)||!(await installed(request)).includes(model))throw Error('请选择已安装的本地对话模型。')
    const info=await post(ollama+'/api/show',{model},signal,null,request)
    if(!local(info))throw Error('仅支持本机已安装的非远程对话模型。')
    usage={input:0,output:0,model}
    const ask=async(system,content,format,limit)=>{
      signal?.throwIfAborted()
      const result=await post(ollama+'/api/chat',{
        model,stream:false,think:false,format,
        messages:[{role:'system',content:system},{role:'user',content}],
        options:{temperature:0,num_ctx:8192,num_predict:limit,seed:42}
      },signal,null,request)
      if(result.done_reason==='length'||!result.done)throw Error('本机模型输出不完整，本批已跳过。')
      usage.input+=result.prompt_eval_count??0;usage.output+=result.eval_count??0
      try{return JSON.parse(result.message.content)}
      catch{throw Error('模型没有返回有效的结构化结果。')}
    }
    const answer=review?await localAudit(packet,ask):await readLocal(batch,schema,ask)
    return {...finish(answer),usage,time:Date.now()-started}
  }else throw Error('请选择本地模型或 OpenAI。')
  let answer
  try {answer=JSON.parse(message)} catch {throw Error('模型没有返回有效的结构化结果。')}
  return {...finish(answer),usage,time:Date.now()-started}
}

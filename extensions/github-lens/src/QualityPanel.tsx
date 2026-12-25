import type {ReactNode} from 'react'
import type {Thread} from './capture'
import {coverageInfo,findings,type Review} from './quality'
import {locate} from './transport'

export function Quality({thread,review,action,expand,comparison}:{
  thread:Thread;review?:Review;action?:ReactNode;expand?:ReactNode;comparison?:ReactNode
}){
  const {label,gaps,notes,limited}=coverageInfo(thread)
  const r=review?.thread===thread?review:undefined
  const f=r&&findings(r)
  return <section className="ln-quality" aria-label="采集检查">
    <div className="ln-row">
      <b className="ln-fill">{label}</b>{action}
    </div>
    {comparison}
    {limited&&<div className="ln-alert">{gaps.join('。')}。{expand||'已读内容仍可使用。'}</div>}
    {!!notes.length&&<div className="ln-muted">{thread.section?'本段 · ':''}{notes.join(' · ')}</div>}
    {r&&f&&<div className={f.blocked?'ln-alert':'ln-report'} role="status">
      <b>{r.options.provider==='local'?'本机':'OpenAI'}抽查 {r.packet.samples.length} 条 · {f.summary}</b>
      {f.blocked&&<p>未继续整理。请核对预期主题和原页，必要时重新读取。</p>}
      {f.uncertain&&!f.blocked&&<p>可以继续整理可用文字，本次不自动共享。</p>}
      <details><summary>核对抽样依据</summary>
        <p>{r.options.model} · {(r.time/1000).toFixed(1)} 秒
          {r.options.provider==='openai'&&' · 输入 '+r.usage.input+' / 输出 '+r.usage.output+' tokens'}</p>
        {r.packet.goal&&<p>预期主题　{r.packet.goal}</p>}
        <p>只判断下列节选。原站计数与漏页由程序检查，模型无法证明整帖完整。</p>
        {r.packet.samples.map(s=>{
          const p=thread.posts[s.id-1]
          const problem=f.problems.find(v=>v.id===p.id)
          return <div className="ln-evidence" key={p.anchor}>
            <button className="ln-link" onClick={()=>void locate(p.anchor)}>原帖 #{p.position??p.id} ↗</button>
            <b>{problem?.reason??'像一条发言'}</b>
            <p>{s.text}{s.cut?'…':''}</p>
          </div>
        })}
      </details>
    </div>}
  </section>
}

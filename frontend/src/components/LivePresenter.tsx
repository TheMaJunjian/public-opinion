import { getLocale, systemLabel, translate } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LocalDocumentHostContext } from '../context/LocalDocumentHost';
import { publicPostSource, sourceMessageLabel } from '../utils/publicPostSource';
import { createPortal } from 'react-dom';
import type { ExportData } from '../api/client';
import type { useLocalCommentFeed } from '../hooks/useLocalCommentFeed';
import { type CommentLine, type HostPlacement, hostExamples, parseCommentLines, pendingComments, previewLocalComment } from '../utils/localCommentFeed';
import { activeText, canTakeDown, decisions, hostAgenda } from '../utils/localCommentReview';
import { dialogStyles } from './dialogStyles';
import { LocalCommentReview } from './LocalCommentReview';
import { WindowCommentCapture } from './WindowCommentCapture';

type Feed = NonNullable<ReturnType<typeof useLocalCommentFeed>>;
type Props = {feed:Feed; data:ExportData};
type Mode = 'manual'|'suggest'|'auto';
const modes = [['manual','手动主持'],['suggest','AI 建议'],['auto','自动上屏']] as const;
const choices = ['赞同','反对','补充','追问','回复'] as const;
const maxPending = 200;

// The pop-out contains controls and a volatile queue only. It has no second
// renderer or copy of the meeting. React commits to the original workbench.
function prepare(win:Window) {
  const doc=win.document;
  doc.title=translate('直播主持 · 公论');
  doc.documentElement.lang=getLocale();
  const tokens=getComputedStyle(document.documentElement);
  for (const name of ['surface-page','surface-panel','surface-card','surface-hover','border-default','text-primary','text-secondary',
    'text-muted','selection-accent','selection-bg','location-accent','fragment-accent','fragment-bg','dialog-surface',
    'dialog-body-color','button-radius','button-primary-bg','button-primary-text','button-secondary-text',
    'button-secondary-bg','button-secondary-border','button-min-height']) {
    doc.documentElement.style.setProperty('--'+name,tokens.getPropertyValue('--'+name));
  }
  doc.documentElement.style.colorScheme=tokens.colorScheme;
  const style=doc.createElement('style');
  style.textContent=`
    *{box-sizing:border-box} body{margin:0;background:var(--surface-page);color:var(--text-primary);font:14px/1.5 "Microsoft YaHei UI",system-ui,sans-serif}
    :lang(en) body{font-family:system-ui,"Microsoft YaHei UI",sans-serif} :lang(en) h1{font-family:Georgia,"Times New Roman",SimSun,serif}
    h1,h2,p{margin:0} h1{font:600 22px/1.4 "Songti SC",SimSun,serif} h2{font-size:14px}
    .host{max-width:820px;margin:auto;padding:16px;display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
    header,.row,.bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap} header,.bar{justify-content:space-between}
    .brand{padding-left:10px;border-left:3px solid var(--selection-accent)}
    .status{font-size:12px;color:var(--text-secondary)} .running{color:var(--location-accent);font-weight:600}
    button,select,input,textarea{font:inherit;color:inherit;background:var(--surface-card);border:1px solid var(--border-default);border-radius:6px;min-height:35px;padding:6px 10px}
    button{cursor:pointer}button:hover{background:var(--surface-hover)}button:active{transform:translateY(1px)}
    button:disabled{opacity:.45;cursor:default;transform:none}
    button:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid var(--location-accent);outline-offset:1px}
    .primary,.primary:hover{background:var(--text-primary);color:var(--surface-page);border-color:var(--text-primary);font-weight:600}
    .grid{display:grid;gap:8px;grid-template-columns:minmax(0,1fr)}
    .modes,.actions{display:grid;gap:5px;grid-template-columns:repeat(3,minmax(0,1fr))}
    .modes{background:var(--surface-panel);padding:4px;border:1px solid var(--border-default);border-radius:8px}
    .modes button{background:transparent;border-color:transparent;padding:5px 2px;font-size:13px}
    .modes button[aria-pressed=true]{background:var(--surface-card);border-color:var(--border-default);font-weight:600}
    .modes button:last-child[aria-pressed=true],.danger{color:var(--selection-accent)}
    .card{border:1px solid var(--border-default);border-radius:10px;padding:12px;background:var(--surface-card)}
    select,textarea{width:100%;min-width:0}textarea{resize:vertical;min-height:72px}input[type=checkbox]{min-height:0;accent-color:var(--location-accent)}
    small,.info{font-size:12px;line-height:1.6;color:var(--text-secondary)}small{display:block}
    .queue{display:grid;gap:4px;max-height:clamp(132px,25vh,320px);overflow:auto;overscroll-behavior:contain;padding:2px}
    .queue button{display:flex;align-items:center;gap:10px;text-align:left;width:100%;min-width:0;padding:8px 10px}
    .queue button b{white-space:nowrap}
    .queue button span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1}
    .queue button b{font-size:12px;font-variant-numeric:tabular-nums;color:var(--text-muted);font-weight:400;min-width:2ch}
    .queue button[aria-pressed=true]{border-color:var(--selection-accent);background:var(--selection-bg)}
    .queue button[aria-pressed=true] b{color:var(--selection-accent);font-weight:700}
    .window-capture{flex:1 0 100%;min-width:0;order:2}
    .window-crop{position:relative;overflow:hidden;touch-action:none;user-select:none;cursor:crosshair;justify-self:center;background:var(--surface-panel)}
    .window-crop video{display:block;width:100%;height:100%;pointer-events:none;object-fit:fill}
    .window-box{position:absolute;pointer-events:none;outline:2px solid var(--location-accent);box-shadow:0 0 0 9999px color-mix(in srgb,var(--text-primary) 40%,transparent)}
    .window-results{overflow:auto;max-height:128px;border-left:2px solid var(--location-accent);padding-left:10px;overflow-wrap:anywhere}
    .window-results p+p{margin-top:5px}
    .empty{padding:15px 4px;text-align:center;color:var(--text-secondary)}
    .quote{font-size:16px;font-weight:550;max-height:115px;overflow:auto;overflow-wrap:anywhere}
    .actions button{font-size:14px;padding:7px 3px}
    .pro{color:var(--location-accent);font-weight:600}.con{color:var(--selection-accent);font-weight:600}
    .advice{border-radius:7px;padding:9px 10px;background:var(--fragment-bg);color:var(--fragment-accent);font-size:13px;overflow-wrap:anywhere}
    .check{display:flex;gap:4px;align-items:center;font-size:13px} .minor{min-height:28px;padding:3px 9px;font-size:13px}
    .feedback{overflow-wrap:anywhere;border-left:2px solid var(--location-accent);padding-left:9px;font-size:13px}
    .recent{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
    .agenda{padding:9px 12px}.agenda summary{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .agenda summary b{margin-right:12px}.agenda .grid{max-height:29vh;overflow:auto;overscroll-behavior:contain}
    .topic{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:6px;align-items:center;padding:7px 0;border-top:1px solid var(--border-default)}
    .topic div{font-size:13px;overflow-wrap:anywhere}.topic b{margin-right:7px;font-size:12px}
    summary{cursor:pointer;font-size:13px}details[open]>summary{margin-bottom:6px;font-weight:600}
    @media(max-width:410px){.host{padding:10px;gap:9px}.card{padding:9px}.row{gap:5px}button{font-size:13px;padding:5px 8px}}
  `;
  doc.head.append(style);
}

function Controls({feed,data,win}:{win:Window}&Props) {
  const t = useTranslation();
  const [mode,setMode]=useState<Mode>('manual');
  const [queue,setQueue]=useState<CommentLine[]>([]);
  const [selected,setSelected]=useState(''),[filter,setFilter]=useState('');
  const [anchor,setAnchor]=useState('');
  const [paste,setPaste]=useState(false),[draft,setDraft]=useState('');
  const [response,setResponse]=useState(''),[replyId,setReplyId]=useState<string>();
  const [collapsed,setCollapsed]=useState(false);
  const [posted,setPosted]=useState('');
  const [spoken,setSpoken]=useState<Set<string>>(()=>new Set());
  const agendaPanel=useRef<HTMLDetailsElement>(null);
  const replyBox=useRef<HTMLTextAreaElement>(null);
  const [busy,setBusy]=useState(false),[status,setStatus]=useState('');
  const [advice,setAdvice]=useState<HostPlacement>();
  const [reason,setReason]=useState('');
  const [autoPrompt,setAutoPrompt]=useState(false);
  const [reading,setReading]=useState(false);
  useLayoutEffect(() => {
    win.document.title = t('直播主持 · 公论');
    win.document.documentElement.lang = getLocale();
    win.document.documentElement.dir = document.documentElement.dir;
  }, [t, win]);
  const [proof,setProof]=useState<{id:string;text:string}>();
  const held=useRef(new Set<string>()),state=useRef({mode,size:0});
  const host=useContext(LocalDocumentHostContext);
  const latestData=useRef(data);
  useLayoutEffect(()=>{latestData.current=data;},[data]);
  useLayoutEffect(()=>host?.bindReview?.(lines=>{
    if(win.closed)return {added:0,overflow:lines.length};
    const known=new Set(latestData.current.messages.map(m=>m.id));
    const fresh=lines.filter(line=>line.candidate&&!known.has(line.candidate.recordId)&&!held.current.has(line.id));
    const accepted=fresh.slice(0,Math.max(0,maxPending-state.current.size));
    if(accepted.length)receive(accepted,new Set());
    return {added:accepted.length,overflow:fresh.length-accepted.length};
  }),[host,win]);
  const items=data.messages.filter(activeText);
  const selectedRow=items.find(m=>m.id===feed.selectionId);
  const target=items.find(m=>m.id===anchor);
  const author=(row:ExportData['messages'][number])=>publicPostSource(row)?.author||sourceMessageLabel(row)?.author||row.author;
  const answerTo=items.find(m=>m.id===replyId);
  const speaker=feed.host().name;
  const agenda=useMemo(()=>hostAgenda(data,speaker).filter(item=>!spoken.has(item.row.id)),[data,speaker,spoken]);
  const first=agenda[0];
  const actors=useRef(new Map<string,number>());
  const visible=filter.trim() ? queue.filter(line=>line.text.includes(filter.trim())) : queue;
  const current=visible.find(r=>r.id===selected)??visible[0];
  const proposed=current?.candidate?.parentId && items.find(m=>m.id===current.candidate?.parentId);
  const optical=current?.id.startsWith('window:');
  const editing=!!current && proof?.id===current.id;
  const last=items.slice().reverse().find(m=>canTakeDown(m)&&decisions(m).length);
  const examples=hostExamples(data);
  useLayoutEffect(()=>{state.current={mode,size:queue.length};},[mode,queue.length]);
  useLayoutEffect(()=>{if(selectedRow)setAnchor(selectedRow.id);},[selectedRow?.id]);
  useLayoutEffect(()=>{
    if(replyId!==undefined&&!collapsed)replyBox.current?.focus();
  },[replyId,collapsed]);
  // Only an explicit host action moves the live viewport. Wait for the native
  // discussion to include a new answer before revealing it in a virtualized graph.
  useEffect(()=>{
    if(!posted || !data.messages.some(row=>row.id===posted))return;
    feed.locate(posted);
    setPosted('');
  },[posted,data]);
  useEffect(()=>{
    setAdvice(undefined);setReason('');
    if(mode!=='suggest'||!current||editing)return;
    const controller=new AbortController();
    setReason(t('正在本机判断…'));
    void previewLocalComment(data,current,controller.signal).then(result=>{
      if(controller.signal.aborted)return;
      if(result){setAdvice(result);setReason('');}
      else setReason(t('没把握，暂不上屏。可以手动选择。'));
    },()=>{if(!controller.signal.aborted)setReason(t('模型不可用，可手动选择。'));});
    return ()=>controller.abort();
  },[mode,current,data,editing]);
  function receive(lines:CommentLine[],removed:ReadonlySet<string>) {
    const fresh=lines.filter(line=>!removed.has(line.id)&&!held.current.has(line.id));
    // Two independent sources can deliver before React paints the queue.
    state.current.size+=fresh.length;
    for(const line of fresh){
      if(!line.id.startsWith('window:'))held.current.add(line.id);
      if(line.actor&&!actors.current.has(line.actor))actors.current.set(line.actor,actors.current.size+1);
    }
    setQueue(old=>[...old.filter(line=>!removed.has(line.id)),...fresh]);
  }
  async function add(lines:readonly CommentLine[]) {
    const fresh=await pendingComments(data,lines);
    if (state.current.size+fresh.length>maxPending) throw new Error(t('待选区最多放 200 条，请先处理一部分。'));
    if (!fresh.some(m=>!held.current.has(m.id))) setStatus(t('这些弹幕已经处理过或在待选区。'));
    else setStatus(t('已放入待选区，主窗口不会显示待选内容。'));
    receive(fresh,new Set());
  }
  async function act(job:()=>Promise<void>){
    if (busy)return;
    setBusy(true);setStatus('');
    try{await job();}catch(err){setStatus(err instanceof Error?err.message:t('未能处理，请重试。'));}
    finally{setBusy(false);}
  }
  function drop(){
    if (!current)return;
    setQueue(old=>old.filter(m=>m.id!==current.id));setSelected('');
    setAdvice(undefined);
  }
  function place(intent:HostPlacement['intent'],to=target?.id) {
    if (!current || editing || intent!=='独立发言'&&!to) return;
    void act(async()=>{
      setStatus(await feed.place(current,{intent,targetId:to??''}));
      drop();
    });
  }
  const recommended=advice&&items.find(m=>m.id===advice.targetId);
  function startAnswer(id:string) {
    if(agendaPanel.current)agendaPanel.current.open=false;
    if(replyId===undefined){setAnchor(id);setReplyId(id);if(id)feed.locate(id);}
    setCollapsed(false);
  }
  return <main className="host" onKeyDown={event=>event.stopPropagation()}>
    <header><h1 className="brand">{t('公论 · 直播主持')}</h1>
      <span className={feed.active||reading?'status running':'status'}>{reading?t('窗口共享中'):feed.active?t('● 正在跟读'):t('未跟读文件')}</span></header>
    <div className="grid">
      <div className="row">
        <WindowCommentCapture owner={win} disabled={busy||feed.active}
          onActive={active=>{setReading(active);setAutoPrompt(false);if(active&&mode==='auto')setMode('manual');}}
          room={()=>Math.max(0,maxPending-state.current.size)}
          add={texts=>{
            const batch=crypto.randomUUID();
            receive(texts.map((text,i)=>({text,id:'window:'+batch+'/'+i,literal:true})),new Set());
          }}/>
        <button className="primary" disabled={reading||!feed.active&&!feed.available} onClick={()=>feed.active?feed.stop():void feed.connectHost({
          owner:win,automatic:()=>state.current.mode==='auto',held:id=>held.current.has(id),room:()=>maxPending-state.current.size,receive,
        })}>{feed.active?t('停止跟读'):t('选择弹幕文件')}</button>
        <button onClick={()=>setPaste(!paste)}>{paste?t('收起输入'):t('粘贴弹幕')}</button>
        {!!examples.length&&<button disabled={busy} onClick={()=>void act(()=>add(examples))}>{t('加载演练弹幕')}</button>}
      </div>
      {paste&&<div className="card grid">
        <textarea aria-label={t('粘贴弹幕原话')} placeholder={t('每行一句。只会加入待选区。')} value={draft} onChange={e=>setDraft(e.target.value)} />
        <button disabled={busy||!draft.trim()} onClick={()=>void act(async()=>{
          const key=crypto.randomUUID();
          await add(parseCommentLines(draft.split(/\r?\n/),1,false,false).map((v,i)=>({...v,id:'paste:'+key+'/'+i})));
          setDraft('');setPaste(false);
        })}>{t('加入待选区')}</button>
      </div>}
      <div className="modes" role="group" aria-label={t('主持方式')}>{modes.map(([value,title])=>
        <button key={value} aria-pressed={mode===value} disabled={busy||value!=='manual'&&!feed.modelAvailable||feed.active&&!feed.hosting||reading&&value==='auto'}
          onClick={()=>{if(value==='auto'&&mode!=='auto')setAutoPrompt(true);else{setAutoPrompt(false);setMode(value);setStatus('');}}}>{t(title)}</button>)}</div>
      {autoPrompt?<div className="card grid"><strong>{t('自动处理后续读到的弹幕？')}</strong>
        <small>{t('获准展示的文件内容会自动进入消息图，模型可能误判。待选区和粘贴的发言仍需手动确认。')}</small>
        <div className="row"><button className="primary" onClick={()=>{setMode('auto');setAutoPrompt(false);}}>{t('开启自动上屏')}</button>
          <button onClick={()=>setAutoPrompt(false)}>{t('取消')}</button></div></div>:
      <small>{feed.active&&!feed.hosting?t('主窗口正在批量上屏。请先停止跟读，再选择主持方式。'):
        mode==='manual'?(reading?t('只识别选区里的文字。关系由主播选择，窗口弹幕不会自动上屏。'):t('自己挑弹幕，点一次关系即可上屏。手动档不推断关系。')):
        mode==='suggest'?t('本机 AI 只给建议，确认后上屏。也可直接点关系覆盖建议。'):
        t('后续文件评论自动上屏。切回手动档即可接管，旧待选保持原样。')}</small>}
      {!feed.available&&<small>{t('浏览器不支持跟读，可用粘贴或换桌面 Chrome、Edge。')}</small>}
      {feed.error&&<small role="alert" className="danger">{feed.error}</small>}
    </div>
    {(!!first||!!spoken.size)&&<details ref={agendaPanel} className="card agenda">
      <summary><b>{t('待回应 · {0}', agenda.length)}</b>
        {first?<span>{first.votes?t('{0} 赞', first.votes):t('追问')} · {first.row.content}</span>:t('本轮已回应')}</summary>
      <small>{t('按直接赞同数排列，包含标为「追问」的发言。主播回复后自动移出。')}</small>
      <div className="grid">{agenda.map(({row,votes,question})=>
        <div className="topic" key={row.id}>
          <div>{votes>0&&<b className="pro">{t('{0} 赞', votes)}</b>}{question&&<b>{t('追问')}</b>}{row.content}</div>
          <button className="minor" disabled={busy||replyId!==undefined} onClick={()=>startAnswer(row.id)}>{t('答复')}</button>
          <button className="minor" disabled={busy||row.id===replyId} onClick={()=>setSpoken(old=>new Set(old).add(row.id))}>{t('口头已答')}</button>
        </div>)}</div>
      {!!spoken.size&&<button className="minor" onClick={()=>setSpoken(new Set())}>{t('恢复口头已答的条目')}</button>}
      <small>{t('「口头已答」只在本窗口临时隐藏，不向公论写入内容。')}</small>
    </details>}
    <section className="card grid">
      <div className="bar"><h2>{t('待选弹幕 · {0}', queue.length)}</h2>{current&&<button className="minor" disabled={busy||editing} onClick={()=>{drop();setStatus(t('已跳过，没有写入公论。'));}}>{t('跳过这条')}</button>}</div>
      {feed.active&&feed.queueFull&&<small role="alert" className="danger">{feed.report}</small>}
      {(queue.length>8||filter)&&<input type="search" aria-label={t('筛选待选弹幕')} placeholder={t('输入关键词筛选待选弹幕')} disabled={editing} value={filter} onChange={e=>setFilter(e.target.value)}/>}
      {visible.length?<div className="queue">{visible.map(r=><button key={r.id} aria-pressed={current===r} disabled={busy||editing}
        onClick={()=>{if(r!==current){setSelected(r.id);setStatus('');setAdvice(undefined);}}}>
        <b title={t('主持窗口中的临时代号')}>{r.candidate?t('来源发言'):r.id.startsWith('window:')?t('读窗'):r.actor?t('观众 {0}',String(actors.current.get(r.actor)).padStart(2,'0')):t('匿名')}</b>
        <span>{r.text}</span></button>)}</div>:filter?<div className="empty">{t('没有符合条件的弹幕。')}</div>:
        <div className="empty">{reading?t('从窗口读到的新弹幕会显示在这里。'):mode==='auto'?t('自动上屏已开启，粘贴的发言仍可单独选择。'):t('尚无弹幕，候选只出现在这里。')}</div>}
      {current&&<>
        <div className="quote">{current.text}</div>
        {proposed&&<button className="minor" onClick={()=>setAnchor(proposed.id)}>{t('原帖回复对象')} · {proposed.content?.slice(0,70)}</button>}
        {optical?<div className="bar">
          <small>{t('窗口文字可能有误。匿名处理，不计人数。')}</small>
          {!editing&&<button className="minor" disabled={busy} onClick={()=>setProof({id:current.id,text:current.text})}>{t('校对文字')}</button>}
        </div>:!current.actor&&<small>{t('匿名发言可以标明立场，不增加人数。')}</small>}
        {editing&&proof&&<div className="grid">
          <textarea aria-label={t('校对窗口文字')} maxLength={1024} value={proof.text} onChange={e=>setProof({...proof,text:e.target.value})}/>
          <div className="row"><button className="minor" onClick={()=>setProof(undefined)}>{t('取消校对')}</button>
            <button className="primary" disabled={!proof.text.trim()||/\p{Cc}/u.test(proof.text.trim())} onClick={()=>{
              setQueue(old=>old.map(item=>item.id===proof.id?{...item,text:proof.text.trim()}:item));
              setProof(undefined);setFilter('');setSelected(proof.id);setStatus(t('待选文字已校对，尚未上屏。'));
            }}>{t('保存到待选')}</button></div>
        </div>}
        {mode==='suggest'&&!editing&&<div className="advice grid">
          {advice&&recommended?<><span>{t('建议「{0}」→ {1}', systemLabel(advice.intent), recommended.content)}</span>
            <button className="primary" disabled={busy} onClick={()=>place(advice.intent,advice.targetId)}>{t('按建议上屏')}</button></>:reason}
        </div>}
      </>}
      <div className="bar"><h2>{t('回复对象')}</h2><small>{t('也可点主窗口中的发言')}</small>
        {target&&<button className="minor" disabled={busy} onClick={()=>feed.locate(target.id)}>{t('主窗口定位')}</button>}
        <button className="minor" disabled={busy||replyId!==undefined&&!collapsed} onClick={()=>startAnswer(target?.id??'')}>{collapsed?t('继续草稿'):target?t('主播答复'):t('主播发起话题')}</button>
      </div>
      <select aria-label={t('当前回复对象')} value={target?.id??''} onChange={e=>setAnchor(e.target.value)}>
        <option value="">{t('挑一条发言或直接作为新话题')}</option>
        {items.slice().reverse().map(row=><option key={row.id} value={row.id}>{row.content?.slice(0,78)} · {author(row)}</option>)}
      </select>
      {replyId!==undefined&&!collapsed&&<div className="advice grid">
        <strong>{replyId?t('答复「{0}」', answerTo?.content?.slice(0,68)??t('原发言已下屏')):t('发起独立话题')}</strong>
        <textarea ref={replyBox} value={response} maxLength={1024} aria-label={t('主播答复草稿')} placeholder={t('这段草稿只在主持窗口里显示')} onChange={e=>setResponse(e.target.value)} />
        <div className="bar">
          <span>{feed.host().name||t('请先在主窗口填写发言人')}</span>
          <div className="row">
            {response&&<button className="minor" disabled={busy} onClick={()=>setCollapsed(true)}>{t('收起草稿')}</button>}
            <button className="minor" disabled={busy} onClick={()=>{setReplyId(undefined);setResponse('');}}>{response?t('放弃草稿'):t('取消')}</button>
            <button className="primary" disabled={busy||!response.trim()||!!replyId&&!answerTo||!feed.host().name.trim()}
              onClick={()=>void act(async()=>{
                setPosted(await feed.reply(replyId,response));
                setStatus(replyId?t('主播已答复，已连到指定发言。'):t('话题已上屏。'));
                setResponse('');setReplyId(undefined);
              })}>{replyId?t('发送答复'):t('发布话题')}</button>
          </div>
        </div>
      </div>}
      <div className="actions">
        {choices.map((label,i)=><button disabled={busy||editing||!current||!target} className={i===0?'pro':i===1?'con':''}
          key={label} onClick={()=>place(label)}>{t(label)}</button>)}
        <button disabled={busy||editing||!current} className="primary" onClick={()=>place('独立发言')}>{t('独立发言')}</button>
      </div>
    </section>
    {status&&<div role="status" className="feedback">{status}</div>}
    <section className="card grid">
      <div className="bar"><h2>{t('消息图')}</h2>
        <label className="check"><input type="checkbox" checked={feed.ranked} onChange={e=>feed.setRanked(e.target.checked)}/>{t('赞同多的排前面')}</label></div>
      {last&&<div className="bar"><div className="recent">{t('最近上屏 · {0}', last.content)}</div>
        <button className="minor danger" disabled={busy} title={t('当前讨论中的原文将被下屏占位替换')} onClick={()=>void act(async()=>{
          await feed.remove(last.id);setStatus(t('已下屏，关联票数已撤下。'));
        })}>{t('下屏')}</button></div>}
      <LocalCommentReview data={data} feed={feed} presenter={mode} />
      <details><summary>{t('计数和纠错')}</summary>
        <label className="check"><input type="checkbox" disabled={feed.active} checked={feed.countStances} onChange={e=>feed.setCountStances(e.target.checked)}/>{t('按观众代号计赞反，同一目标每人一次')}</label>
        <label className="check"><input type="checkbox" disabled={feed.active} checked={feed.allowClarifications} onChange={e=>feed.setAllowClarifications(e.target.checked)}/>{t('自动档根据本人澄清修正 AI 判断')}</label>
        <small>{t('跟读中先停止再调整。主播确认的关系不会被 AI 自动修改。')}</small>
      </details>
      {feed.report&&!feed.queueFull&&<small>{feed.report}</small>}
    </section>
    <small>{t('直播伴侣只捕获公论主窗口。待选内容仅在本窗口临时保留，关闭会停止本窗口的跟读并清空待选。仅使用获准展示的弹幕。')}</small>
  </main>;
}

export function LivePresenter({feed,data}:Props) {
  const t = useTranslation();
  const [popup,setPopup]=useState<Window|null>(null);
  const [blocked,setBlocked]=useState(false);
  const live=useRef(feed);
  useLayoutEffect(()=>{live.current=feed;});
  useLayoutEffect(()=>{
    if (!popup) return;
    const close=()=>{if(live.current.hosting)live.current.stop();setPopup(null);};
    popup.addEventListener('pagehide',close);
    return ()=>{popup.removeEventListener('pagehide',close);if(!popup.closed)popup.close();};
  },[popup]);
  function open(){
    if (popup&&!popup.closed){popup.focus();return;}
    const win=window.open('about:blank','_blank','popup,width=510,height=900,resizable=yes,scrollbars=yes');
    if (!win){setBlocked(true);return;}
    prepare(win);setBlocked(false);setPopup(win);
  }
  return <>
    <button type="button" className="workbench-toolbar-action" style={dialogStyles.button} onClick={open}>{t('直播主持')}</button>
    {blocked&&<small role="alert">{t('请允许打开主持窗口，建议用桌面 Chrome 或 Edge。')}</small>}
    {popup&&!popup.closed&&createPortal(<Controls data={data} feed={feed} win={popup}/>,popup.document.body)}
  </>;
}

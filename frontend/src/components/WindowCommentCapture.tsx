import { useTranslation } from '../i18n/useTranslation';
import {useLayoutEffect, useRef, useState, type PointerEvent} from 'react';
import {captureRect, fullWindow, windowCommentReader, type Crop, type WindowFormat} from '../utils/windowCommentFeed';
import {selectMessageWindow, stopSharing, WindowCapture} from '../utils/windowCommentCapture';

type Props={
  owner:Window;
  disabled:boolean;
  onActive:(active:boolean)=>void;
  room:()=>number;
  add:(texts:string[])=>void;
};
type Stage='idle'|'choosing'|'range'|'test'|'running';
const boundary=(n:number)=>Math.max(0,Math.min(n,1));

export function WindowCommentCapture(props:Props) {
  const t = useTranslation();
  const {owner}=props;
  const latest=useRef(props);
  const [stage,setStage]=useState<Stage>('idle');
  const [message,setMessage]=useState('');
  const [preview,setPreview]=useState<string[]>([]);
  const [count,setCount]=useState(0);
  const [format,setFormat]=useState<WindowFormat>('auto');
  const [skip,setSkip]=useState(false);
  const [area,setArea]=useState<Crop>();
  const [size,setSize]=useState({width:1,height:1});
  const source=useRef<WindowCapture>();
  const media=useRef<HTMLVideoElement>(null);
  const generation=useRef(0);
  const drag=useRef<{x:number;y:number;pointer:number}>();
  const createReader=windowCommentReader();
  const running=stage==='running',picking=stage==='range'||stage==='test';
  useLayoutEffect(()=>{latest.current=props;});
  useLayoutEffect(()=>{
    function dispose(){
      generation.current++;
      source.current?.close();source.current=undefined;
    }
    owner.addEventListener('pagehide',dispose);
    return ()=>{owner.removeEventListener('pagehide',dispose);dispose();};
  },[owner]);

  if(!createReader)return null;
  function end(note:string){
    generation.current++;
    source.current?.close();source.current=undefined;
    setStage('idle');setPreview([]);setArea(undefined);setMessage(note);
    setCount(0);drag.current=undefined;
    latest.current.onActive(false);
  }
  async function choose(){
    if(!createReader||props.disabled||stage!=='idle')return;
    const id=++generation.current;
    props.onActive(true);
    setStage('choosing');setMessage(t('选择获准读取的消息窗口。请勿选择公论或整个屏幕。'));
    setFormat('auto');setSkip(false);
    try{
      const stream=await selectMessageWindow(owner);
      if(id!==generation.current||owner.closed||!media.current){stopSharing(stream);return;}
      const ended=()=>{if(id===generation.current)end(t('共享已结束。已保留待选弹幕。'));};
      let session:WindowCapture;
      try{session=new WindowCapture(owner,stream,media.current,createReader,ended);}catch(err){stopSharing(stream);throw err;}
      source.current=session;
      const size=await session.ready();
      if(id!==generation.current)return;
      setSize(size);setMessage('');setStage('range');
    }catch(err){
      if(id!==generation.current)return;
      const name=err!==null && typeof err==='object' && 'name' in err ? String(err.name) : '';
      end(name==='NotAllowedError'||name==='AbortError'?t('未共享窗口，未读取任何内容。'):
        name==='NotReadableError'?t('无法读取这个窗口，请保持展开或选择直播伴侣主窗口。'):
        err instanceof Error?err.message:t('无法选择窗口，请使用桌面 Chrome 或 Edge。'));
    }
  }
  function point(e:PointerEvent<HTMLDivElement>){
    const bounds=e.currentTarget.getBoundingClientRect();
    return {x:boundary((e.clientX-bounds.left)/bounds.width),y:boundary((e.clientY-bounds.top)/bounds.height)};
  }
  function move(e:PointerEvent<HTMLDivElement>){
    const start=drag.current;
    if(!start||start.pointer!==e.pointerId||stage!=='range')return;
    const to=point(e);
    setArea({x:Math.min(start.x,to.x),y:Math.min(start.y,to.y),w:Math.abs(to.x-start.x),h:Math.abs(to.y-start.y)});
  }
  function run(test:boolean){
    const active=source.current;
    if(!area||!active||stage!=='range')return;
    try {captureRect(area,size.width,size.height);}
    catch(err){setMessage(err instanceof Error?err.message:t('请重新框选。'));return;}
    const id=generation.current;
    setPreview([]);setMessage(t('正在本机识别选区…'));
    const options={area,format,...size};
    if(test){
      setStage('test');
      void active.preview(options).then(texts=>{
        if(generation.current!==id)return;
        setStage('range');setPreview(texts);
        setMessage(texts.length?t('试读到 {0} 条，尚未加入待选。', texts.length):t('没有读到评论。试试放大字体或调整范围和格式。'));
      }).catch(err=>{if(id===generation.current)end(err instanceof Error?err.message:t('试读失败，请重选窗口。'));});
    }else{
      setStage('running');
      active.follow({...options,skipFirst:skip,
        room:()=>latest.current.room(),
        receive:texts=>{latest.current.add(texts);setCount(n=>n+texts.length);},
        report:setMessage,error:end});
    }
  }
  return <>
    <button type="button" className={stage==='idle'?'primary':'danger'} disabled={stage==='idle'&&props.disabled}
      title={t('仅在本机识别已获准使用的窗口，文字只进待选区')}
      onClick={()=>stage==='idle'?void choose():end(t('已停止读窗。已保留待选弹幕。'))}>{stage==='idle'?t('读取弹幕窗口'):t('停止读窗')}</button>
    <div className="window-capture" hidden={stage==='idle'&&!message}>
      {stage==='choosing'&&<small>{message}</small>}
      {stage==='idle'&&message&&<div className="bar"><small role="status">{message}</small>
        <button className="minor" onClick={()=>setMessage('')}>{t('收起提示')}</button></div>}
      {running&&<div className="card grid">
        <div className="bar"><b className="running">{t('正在读窗 · 已加入 {0} 条', count)}</b>
          <button className="minor" onClick={()=>{
            source.current?.pause();setStage('range');setMessage(t('已暂停识别，窗口共享仍在继续。'));setPreview([]);
          }}>{t('调整选区')}</button></div>
        <small role="status">{message}</small>
        <small>{t('只进待选，不计人数。滚动太快可能漏读，已撤回的内容请手动下屏。')}</small>
      </div>}
      <section className="card" hidden={!picking}>
        <div className="grid">
          <div className="bar"><h2>{t('框选弹幕文字')}</h2><button className="minor" disabled={stage==='test'} onClick={()=>{
            setArea(fullWindow);setPreview([]);setMessage('');
          }}>{t('使用整个窗口')}</button></div>
          <small>{t('只圈消息列表，避开标题、输入框和直播画面。仅在本机识别，请确认已获平台和相关权利人许可。')}</small>
          <div className="window-crop" aria-label={t('框选窗口内弹幕区域')}
            style={{width:'min(100%, '+Math.round(275*size.width/size.height)+'px)',aspectRatio:size.width+'/'+size.height}}
            onPointerDown={event=>{
              if(stage!=='range'||event.button!==0)return;
              event.preventDefault();event.currentTarget.setPointerCapture(event.pointerId);
              drag.current={...point(event),pointer:event.pointerId};setPreview([]);setArea(undefined);setMessage('');
            }} onPointerMove={move} onPointerUp={event=>{move(event);drag.current=undefined;}}
            onPointerCancel={()=>{drag.current=undefined;setArea(undefined);}}>
            <video ref={media} muted playsInline aria-label={t('所选窗口的实时预览')}/>
            {area&&<div className="window-box" style={{left:area.x*100+'%',top:area.y*100+'%',width:area.w*100+'%',height:area.h*100+'%'}}/>}
          </div>
          <select aria-label={t('弹幕格式')} value={format} disabled={stage==='test'} onChange={e=>{
            setFormat(e.target.value as WindowFormat);setPreview([]);setMessage('');
          }}>
            <option value="auto">{t('自动 · 彩色昵称或昵称加冒号')}</option>
            <option value="named">{t('昵称加冒号 · 只取后面的正文')}</option>
            <option value="plain">{t('纯正文 · 每行一条，保留整行')}</option>
          </select>
          {format==='plain'&&<small className="danger">{t('整行可能带有昵称和提示文字，请逐条校对。')}</small>}
          <label className="check"><input type="checkbox" checked={skip} onChange={e=>setSkip(e.target.checked)}/>{t('跳过首屏，只收之后新出现的弹幕')}</label>
          <div className="row">
            <button disabled={!area||stage==='test'} onClick={()=>run(true)}>{t('试读一次')}</button>
            <button className="primary" disabled={!area||stage==='test'} onClick={()=>run(false)}>{t('开始加入待选')}</button>
          </div>
          {picking&&message&&<small role="status">{message}</small>}
          {!!preview.length&&<div className="window-results" aria-label={t('试读结果')}>{preview.map((line,index)=><p key={index}>{line}</p>)}</div>}
        </div>
      </section>
    </div>
  </>;
}

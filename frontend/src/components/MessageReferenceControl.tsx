import { useTranslation } from '../i18n/useTranslation';
import {Suspense,useLayoutEffect,useRef,useState,type CSSProperties,type MouseEvent} from 'react';
import {MessageDisplayMarker} from './LazyMessageDisplayHints';

/** Shared message identity, summary, navigation and copy interactions. */
export default function MessageReferenceControl({messageId,type,summary,onNavigate,ariaLabel,navigateLabel,status,disabled=false,style,wholeMessage=true,initialView='id',copyMode='id',truncateSummary=true}:{
  messageId:string;type:string;summary?:string;onNavigate?:(id:string)=>void;ariaLabel?:string;navigateLabel?:string;status?:string;disabled?:boolean;style?:CSSProperties;wholeMessage?:boolean;initialView?:'id'|'summary';copyMode?:'id'|'displayed';truncateSummary?:boolean;
}){
  const t = useTranslation();
  const [showSummary,setShowSummary]=useState(initialView==='summary'),[copyStatus,setCopyStatus]=useState('');
  const pending=useRef<ReturnType<typeof setTimeout>|null>(null);
  const latest=useRef({onNavigate,disabled});latest.current={onNavigate,disabled};
  const cancelClick=()=>{if(pending.current!==null){clearTimeout(pending.current);pending.current=null;}};
  useLayoutEffect(()=>{
    setShowSummary(initialView==='summary');
    setCopyStatus('');
    return cancelClick;
  },[messageId,initialView]);
  const click=(event:MouseEvent,action:()=>void)=>{
    event.stopPropagation();cancelClick();if(disabled||event.detail>1)return;
    setCopyStatus('');
    // Keyboard activation has no competing double click.
    if(event.detail===0){action();return;}
    pending.current=setTimeout(()=>{pending.current=null;if(!latest.current.disabled)action();},500);
  };
  const copy=async(event:MouseEvent)=>{
    event.preventDefault();event.stopPropagation();cancelClick();if(disabled)return;
    if(copyText && !summary?.trim()){setCopyStatus(t('暂无可复制的文本'));return;}
    try{await navigator.clipboard.writeText(copyText?summary!:messageId);setCopyStatus(copyText?t('已复制文本'):t('已复制消息 ID'));}
    catch{setCopyStatus(t('复制失败，请重试'));}
  };
  const copyText=copyMode==='displayed'&&showSummary;
  const copyHint=copyText?t('双击复制完整文本'):t('双击复制消息 ID');
  const content=summary?.replace(/\s+/g,' ').trim()||t('（暂无摘要）');
  const preview=truncateSummary&&content.length>64?`${content.slice(0,64)}…`:content;
  const label=ariaLabel??t('消息 {0}', messageId);
  const button:CSSProperties={border:0,padding:0,background:'transparent',color:'inherit',font:'inherit',cursor:disabled?'default':'pointer',overflowWrap:'anywhere',textAlign:'left'};
  return <span role="group" aria-label={label} data-message-reference={messageId} style={{display:'inline',overflowWrap:'anywhere',...style}}>
    <button type="button" aria-label={ariaLabel??t('切换消息 {0} 的摘要和 ID', messageId)} aria-pressed={showSummary} disabled={disabled}
      title={t('单击切换摘要和 ID；{0}', copyHint)} onClick={event=>click(event,()=>setShowSummary(value=>!value))} onDoubleClick={copy}
      style={{...button,color:'var(--ink-a5b4fc)'}}>{t('【{0}】', type)}</button>{' '}
    <button type="button" aria-label={navigateLabel??t('跳转到{0}', label)} disabled={disabled||!onNavigate}
      title={t('单击跳转到消息；{0}\n{1}', copyHint, messageId)} onClick={event=>click(event,()=>latest.current.onNavigate?.(messageId))} onDoubleClick={copy}
      data-message-reference-value style={{...button,color:'var(--ink-bae6fd)',fontFamily:showSummary?'inherit':'monospace',textDecoration:'underline',textUnderlineOffset:2}}>{showSummary?preview:messageId}</button>
    {wholeMessage&&<Suspense fallback={null}><MessageDisplayMarker messageId={messageId} compact /></Suspense>}
    {status&&<span style={{color:'var(--ink-94a3b8)'}}> · {status}</span>}
    {copyStatus&&<span role="status" style={{color:'var(--ink-94a3b8)',marginLeft:6}}>{copyStatus}</span>}
  </span>;
}

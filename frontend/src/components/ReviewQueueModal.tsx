import { useErrorNotice, useTranslation } from '../i18n/useTranslation';
import {useEffect,useState} from 'react';
import {useLocation,useNavigate} from 'react-router-dom';
import {getReviewQueue} from '../api/client';
import PromptModal from './PromptModal';
import {dialogStyles as styles} from './dialogStyles';
import {reviewStatusLabel} from './ModerationContext';

export default function ReviewQueueModal({onClose}:{onClose:()=>void}){
  const t = useTranslation();
  const navigate=useNavigate(),location=useLocation();
  const [page,setPage]=useState<Awaited<ReturnType<typeof getReviewQueue>>|null>(null),[error, setError] = useErrorNotice(),[busy,setBusy]=useState(false);
  async function load(before?:string,signal?:AbortSignal){setBusy(true);setError('');try{const next=await getReviewQueue(before,signal);if(!signal?.aborted)setPage(old=>({...next,items:before?[...old?.items??[],...next.items]:next.items}));}catch(e){if(!signal?.aborted)setError(e instanceof Error ? e : '加载失败');}finally{if(!signal?.aborted)setBusy(false);}}
  useEffect(()=>{const abort=new AbortController();void load(undefined,abort.signal);return()=>abort.abort();},[]);
  return <PromptModal open title={t('审核队列')} hideActions onConfirm={onClose} onCancel={onClose} onClose={onClose} dialogProps={{style:{width:'min(680px, calc(100vw - 24px))'}}} message={<div style={{whiteSpace:'normal'}}>
    <p>{t('打开待审版本即可提交审核，已有押注的版本也可以发起结算。')}</p>
    {error&&<p role="alert">{error}</p>}
    {page?.items.map(item=><button key={item.caseId} type="button" style={{...styles.button,display:'block',width:'100%',textAlign:'left',marginTop:8,overflowWrap:'anywhere'}} onClick={()=>{if(location.pathname.startsWith('/messages'))window.dispatchEvent(new CustomEvent('gonglun:open-review',{detail:{messageId:item.messageId,revision:item.revision}}));else navigate(`/messages?review=${encodeURIComponent(item.messageId)}&reviewRevision=${item.revision}`);onClose();}}>{t('{0} · {1} · 通过 {2} / 不通过 {3} 点', reviewStatusLabel[item.status], item.author?.name??t('受限内容'), item.pass, item.reject)}<br/><small>{t('{0} · 版本 {1}', item.messageId, item.revision)}</small>
    </button>)}
    {!busy&&page&&!page.items.length&&<p>{t('暂无待处理内容')}</p>}{busy&&<p role="status">{t('正在加载…')}</p>}
    {page?.nextCursor&&<button type="button" disabled={busy} style={styles.button} onClick={()=>void load(page.nextCursor!)}>{t('加载更多')}</button>}
    <button type="button" disabled={busy} style={{...styles.button,marginTop:12}} onClick={()=>void load()}>{t('刷新列表')}</button>
  </div>}/>;
}

import { getLocale, translate } from '../i18n/messages';
import { useErrorNotice, useTranslation } from '../i18n/useTranslation';
import {useContext,useEffect,useMemo,useRef,useState} from 'react';
import {reviewEconomy,reviewResult,type ReviewVerdict,type NativeMessageView,type ReviewEligibility} from '@gonglun/core';
import {api} from '../api';
import {ModerationContext,reviewStatusLabel} from './ModerationContext';
import ThemeIcon from '../theme/ThemeIcon';
import {ReviewDetailContext,useReviewDetail} from '../hooks/useReviewDetail';
import ArbitrationVoteForm from './ArbitrationVoteForm';
import PromptModal from './PromptModal';
import {useOptionalAuth} from '../context/AuthContext';

const button='record-action px-3 py-1.5 border border-[color:var(--border-default)] rounded text-xs font-medium disabled:opacity-50';
const field={width:'100%',padding:6,border:'1px solid var(--border-default)',borderRadius:4,background:'var(--surface-card)',color:'var(--text-primary)'};
const eligibilityLabels:Partial<Record<ReviewEligibility,string>>={
  get 'login-required'() { return translate('登录后，只要能阅读被审核消息，就可以提交审核。'); },
  get closed() { return translate('本轮审核窗口已结束，当前不能追加审核。'); },
  get 'content-restricted'() { return translate('当前无权查看被审核正文，暂不能提交审核。'); },
};
interface Props {
  messageId:string;revision?:number;
  onRecords?:(ids:string[],target?:NativeMessageView)=>Promise<void>;
}
export default function ReviewPanel({messageId:cardId,revision:cardRevision,onRecords}:Props){
  const t = useTranslation();
  const user=useOptionalAuth()?.user;
  const moderation=useContext(ModerationContext);
  const addressed=moderation?.activeId===cardId?moderation.activeTarget:undefined;
  const messageId=addressed?.messageId??cardId,revision=addressed?.revision??cardRevision;
  const settledCallback=useRef(moderation?.onSettled);settledCallback.current=moderation?.onSettled;
  const shared=useContext(ReviewDetailContext);
  const sharedRevision=shared?.revision??shared?.detail?.summary.revision;
  const sharedCase=shared?.messageId===messageId&&(revision===undefined||sharedRevision===undefined||sharedRevision===revision);
  const local=useReviewDetail(sharedCase?undefined:messageId,revision);
  const {detail,error:loadError,refresh:load,records,target}=sharedCase?shared!:local;
  const [reason,setReason]=useState(''),[amount,setAmount]=useState('2');
  const [direction,setDirection]=useState<ReviewVerdict>('pass');
  const [confirmSettle,setConfirmSettle]=useState(false);
  const [pendingAction,setPendingAction]=useState<string|null>(null),[error, setError] = useErrorNotice(),[notice,setNotice]=useState('');
  const busy=pendingAction!==null;
  const mutationPending=useRef(false);
  const recordsCallback=useRef(onRecords);recordsCallback.current=onRecords;
  useEffect(()=>{
    setError('');setNotice('');setReason('');setDirection('pass');setConfirmSettle(false);setAmount(String(detail?reviewEconomy(detail.policy).minWager:2));
  },[messageId,revision,detail?.summary.caseId,detail?.summary.round]);
  const stakes=useMemo(()=>(detail?.stakes??[]).filter(stake=>stake.user&&(stake.side==='PRO'||stake.side==='CON')&&stake.amount>0),[detail?.stakes]);
  const myStakes=stakes.filter(stake=>stake.user.id===user?.id);
  useEffect(()=>{const ids=records.map(record=>record.id);void (target?recordsCallback.current?.(ids,target):recordsCallback.current?.(ids))?.catch(e=>setError(e instanceof Error ? e : '加载失败'));},[records,target]);
  async function act(action:'review'|'review-appeal'|'review-settle'|'review-finalize',verdict?:ReviewVerdict){
    if(!detail||mutationPending.current)return;
    const wager=Number(amount),minimum=reviewEconomy(detail.policy).minWager;
    if(action==='review'&&(!Number.isSafeInteger(wager)||wager<minimum)){setError(t('审核押注至少 {0} 点', minimum));return;}
    if(action==='review-appeal'&&!reason.trim()){setError('请填写复核理由');return;}
    mutationPending.current=true;setPendingAction(action);setError('');setNotice('');
    try{
      const side=action==='review-appeal'?(detail.appealVerdict??(detail.summary.status==='unknown'?direction:detail.summary.status==='approved'?'reject':'pass')):verdict;
      const result=await api.sendReviewAction(detail,action,reason.trim(),side,action==='review'?wager:undefined);
      window.dispatchEvent(new CustomEvent('relation-created',{detail:result}));window.dispatchEvent(new Event('points-refresh'));
      window.dispatchEvent(new CustomEvent('stakes-refresh',{detail:{messageId}}));
      setReason('');setAmount(String(minimum));setConfirmSettle(false);setNotice(action==='review'?t('投票已记录'):t('已记录本次审核操作'));
      try{
        const updated=await load();
        if((action==='review-settle'||action==='review-finalize')&&updated?.summary.finalized){
          setNotice(t('结算完成：{0}', reviewStatusLabel[updated.summary.status]));
          settledCallback.current?.(updated.summary);
        }
      }catch{setNotice(t('操作已获服务器确认，但最新数据读取失败。请刷新查看，勿重复提交。'));}
    }catch(e){setError(e instanceof Error ? e : '提交失败');}finally{mutationPending.current=false;setPendingAction(null);}
  }
  const summary=detail?.summary,settled=summary?.status==='approved'||summary?.status==='rejected'||summary?.status==='unknown';
  const result=summary?reviewResult(summary):'unknown';
  const canReview=!!detail?.canReview&&!target?.restricted&&!summary?.finalized;
  const economy=detail?reviewEconomy(detail.policy):null;
  const protocol=detail?.costs?.protocol??1;
  const reasonFee=detail?.costs?.reasonFee??(detail?.policy.enabled?detail.policy.fee:0);
  const reasonDeposit=detail?.costs?.reasonDeposit??(detail?.policy.enabled?detail.policy.deposit:0);
  const reasonCost=detail?.costs?.reasonTotal??protocol+1+reasonFee+reasonDeposit;
  const appealCost=(detail?.costs?.appealTotal??(economy?protocol+economy.appealFee+economy.appealDeposit:0))+reasonCost;
  const voteCost=protocol+Number(amount)+(reason.trim()?reasonCost:0);
  const reasonQuote=<p className="text-xs">{t('理由独立发布，需 {0} 点（价值 1、协议费 {1}、审核费 {2}、审核自押 {3}）。', reasonCost, protocol, reasonFee, reasonDeposit)}</p>;
  const subject=moderation?.subjectLabel?.(messageId)??(target?.parts?.some(part=>part.type==='relation'&&part.relation==='review-reason')?t('这条理由'):undefined);
  const appealVerdict=detail?.appealVerdict??(summary?.status==='unknown'?direction:summary?.status==='approved'?'reject':'pass');
  const eligibility=target?.restricted?'content-restricted':summary?.finalized?'closed':detail?.reviewEligibility;
  const canSettle=!!detail?.canSettle&&!target?.restricted&&!summary?.finalized;
  const status=<>{(error||loadError)&&<p role="alert" className="text-xs text-[color:var(--ink-f87171)]">{error||loadError}</p>}{notice&&<p role="status" className="text-xs">{notice}</p>}
    {!detail&&!error&&!loadError&&<p role="status" className="text-sm text-[color:var(--text-muted)]">{t('正在加载审核记录…')}</p>}
    {eligibility&&eligibilityLabels[eligibility]&&<p className="text-xs text-[color:var(--text-muted)]">{eligibilityLabels[eligibility]}</p>}</>;
  return <section aria-label={t('审核仲裁')} className="settlement-panel border border-[color:var(--border-default)] rounded-lg p-4 bg-[color:var(--surface-card)] space-y-4" onClick={event=>event.stopPropagation()}>
    <div className="flex items-center justify-between gap-2"><h3 className="font-semibold text-[color:var(--text-primary)] text-sm"><ThemeIcon name="review" fallback="🛡️"/> {subject?t('审核这条理由'):t('审核仲裁')}</h3></div>
    {status}
    {detail&&summary&&economy&&<>
      <div className="text-xs text-[color:var(--text-muted)]">{t('累计押注（含自押）')}</div>
      <div className="grid grid-cols-2 gap-3 text-xs">
        {(['pass','reject'] as const).map(verdict=><div key={verdict} className={`border rounded px-3 py-2 text-center ${verdict==='pass'?'bg-[color:var(--surface-f0fdf4)] border-[color:var(--line-bbf7d0)]':'bg-[color:var(--surface-fef2f2)] border-[color:var(--line-fecaca)]'}`}>
          <div style={{fontSize:18,fontWeight:600,color:verdict==='pass'?'var(--ink-4ade80)':'var(--ink-f87171)'}}>{t('{0} 点', summary[verdict])}</div>
          <div>{t('{0}押注', verdict==='pass'?t('通过'):t('不通过'))}</div>
          <div className="text-[color:var(--text-muted)]">{t('含自押 {0} 点', summary[verdict==='pass'?'selfPass':'selfReject']??0)}</div>
        </div>)}
      </div>
      <div className="border border-[color:var(--line-a5b4fc-2)] bg-[color:var(--surface-eef2ff)] rounded-lg p-3 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[color:var(--ink-3730a3)]"><ThemeIcon name="review" fallback="🛡️"/>{t(' 审核仲裁')}</span>
          <button type="button" disabled={busy||!canSettle} onClick={()=>setConfirmSettle(true)}
            title={summary.finalized?t('资金已划转'):summary.pass+summary.reject===0?t('暂无可结算的押注'):!canSettle?t('登录后可结算有权阅读的版本'):t('结算并立即分配资金')}
            className={`px-2 py-1 text-[color:var(--ink-fff-2)] text-xs font-medium rounded transition-colors ${busy||!canSettle?'bg-[color:var(--surface-9ca3af)] cursor-not-allowed':'bg-[color:var(--surface-f59e0b)] hover:bg-[color:var(--surface-d97706)]'}`}>
            {pendingAction==='review-settle'||pendingAction==='review-finalize'?t('结算中...'):summary.finalized?t('已结算'):t('结算')}
          </button>
        </div>
        <p className="text-xs text-[color:var(--text-muted)]">{reviewStatusLabel[summary.status]}</p>
        <div>
          <div className="text-xs text-[color:var(--text-muted)] mb-1">{t('投票权重（按累计押注点数计算，含自押）')}</div>
          {result==='unknown'&&summary.pass+summary.reject>0&&<p className="text-xs text-[color:var(--ink-fbbf24)] mb-1">{t('当前平局，结算结果为未定（UNKNOWN），退还双方押注本金。')}</p>}
          <div className="flex items-stretch gap-1 text-center text-xs">
            <div className="flex-1 bg-[color:var(--surface-card)] rounded px-2 py-1 border border-[color:var(--border-default)]"><div className="font-semibold text-[color:var(--ink-166534)]">{summary.pass}</div><div>{t('通过（PRO）')}</div></div>
            <span className="flex items-center px-1">{result==='pass'?'>':result==='reject'?'<':'='}</span>
            <div className="flex-1 bg-[color:var(--surface-card)] rounded px-2 py-1 border border-[color:var(--border-default)]"><div className="font-semibold text-[color:var(--ink-991b1b)]">{summary.reject}</div><div>{t('不通过（CON）')}</div></div>
          </div>
        </div>
        <p className="text-xs text-[color:var(--text-muted)]">{t('按双方累计押注决定结果，不设人数门槛或逐级扩审。自押参与权重与分配，不领取参与报酬。')}</p>
        {summary.finalized&&summary.releaseAt&&<p className="text-xs">{t('资金已划转 · {0}', new Date(summary.releaseAt).toLocaleString(getLocale()))}</p>}
        {user&&<div className="text-xs text-[color:var(--text-muted)]">{t('我的押注：PRO {0} 点 · CON {1} 点', myStakes.filter(stake=>stake.side==='PRO').reduce((total,stake)=>total+stake.amount,0), myStakes.filter(stake=>stake.side==='CON').reduce((total,stake)=>total+stake.amount,0))}</div>}
        {canReview&&<>
          <ArbitrationVoteForm direction={direction} onDirection={value=>setDirection(value as ReviewVerdict)}
            options={[{value:'pass',label:t('通过（PRO）')},{value:'reject',label:t('不通过（CON）')}]}
            amount={amount} onAmount={setAmount} minimum={economy.minWager} busy={busy} disabled={detail.available!==undefined&&detail.available<voteCost} voting={pendingAction==='review'} onVote={()=>void act('review',direction)}/>
          <details className="text-xs"><summary style={{cursor:'pointer'}}>{t('填写审核理由（可选）')}</summary><textarea aria-label={t('审核理由')} value={reason} maxLength={50000} disabled={busy} onChange={e=>setReason(e.target.value)} rows={3} style={field}/></details>
          {!!reason.trim()&&<>{reasonQuote}<p className="text-xs">{t('本次投票共需 {0} 点。', voteCost)}</p></>}
        </>}
        {!!stakes.length&&<div>
          <div className="text-xs text-[color:var(--text-muted)] mb-1">{t('记录 ({0}):', stakes.length)}</div>
          <ul aria-label={t('审核押注记录')} className="divide-y divide-[color:var(--border-default)] max-h-32 overflow-y-auto bg-[color:var(--surface-card)] rounded">
            {stakes.map(stake=><li key={stake.id} className="py-1 flex justify-between px-1.5 rounded text-xs">
              <span className="text-[color:var(--text-primary)]">{stake.user.username}</span>
              <span className={stake.side==='PRO'?'text-[color:var(--ink-utility-green-700)]':'text-[color:var(--ink-utility-red-700)]'}>{t('{0} {1}点', stake.side, stake.amount)}</span>
            </li>)}
          </ul>
        </div>}
      </div>
      <div className="flex gap-2 flex-wrap">
        {detail.canAppeal&&settled&&<button type="button" className={button} disabled={busy||detail.available!==undefined&&detail.available<appealCost} onClick={()=>void act('review-appeal')}>{t('申请复核')}</button>}
        <button type="button" className={button} disabled={busy} onClick={()=>void load().catch(e=>setError(e instanceof Error ? e : '加载失败'))}>{t('刷新')}</button>
      </div>
      {detail.canAppeal&&summary.status==='unknown'&&<label className="text-xs">{t('复核自押方向 ')}<select aria-label={t('复核自押方向')} value={direction} disabled={busy} onChange={event=>setDirection(event.target.value as ReviewVerdict)}><option value="pass">{t('通过（PRO）')}</option><option value="reject">{t('不通过（CON）')}</option></select></label>}
      {detail.canAppeal&&settled&&<label style={{display:'block',fontSize:12}}>{t('复核理由（必填）')}<textarea aria-label={t('复核理由')} value={reason} maxLength={50000} disabled={busy} onChange={e=>setReason(e.target.value)} rows={3} style={field}/></label>}
      {detail.canAppeal&&settled&&<>{reasonQuote}<p className="text-xs">{t('本次复核需 ')}{appealCost}{t(' 点，含复核费 ')}{economy.appealFee}{t('、自押')}{appealVerdict==='pass'?t('通过'):t('不通过')} {economy.appealDeposit}{t('、协议费 ')}{protocol}{t(' 和理由 ')}{reasonCost}{t('。')}{detail.available!==undefined?t('可用 {0} 点。', detail.available):''}</p></>}
      <details className="text-xs text-[color:var(--text-muted)]"><summary style={{cursor:'pointer'}}>{t('资金与奖励：审核费 {0} · 累计自押 {1}', summary.fee, summary.deposit)}</summary>
        <p>{t('本轮前 {0} 名不同有效审核者各得 {1} 点，已占用 {2} 个名额；剩余预算退付款人。', summary.rewardSlots??economy.rewardSlots, summary.rewardAmount??economy.rewardAmount, summary.rewardCount??0)}</p>
        <p>{t('发布自押支持通过，复核自押支持所申请的相反结论。自押与审核押注合并结算，胜方按投入比例取回本金并分享反方押注。')}</p>
        <p>{t('平局为未定（UNKNOWN），退还双方押注本金；再次复核可选择自押方向。')}</p>
        <p>{t('复核冲正旧押注与自押分配，已完成参与报酬保留。每次操作另付协议费，新增费用须有足够可用点。')}</p>
      </details>
      <PromptModal open={confirmSettle} title={t('确认结算')} confirmText={busy?t('结算中...'):t('确认结算')} confirmDisabled={busy} cancelText={t('取消')} danger
        message={t('通过方押注 {0} 点，不通过方押注 {1} 点（均含自押）。\n按累计押注点数结算，当前结果：{2}。\n确认后立即分配押注与自押资金，并结清本轮审核参与报酬。\n本次操作另付协议费 {3} 点。', summary.pass, summary.reject, result==='pass'?t('通过（PRO）'):result==='reject'?t('不通过（CON）'):t('未定（UNKNOWN），退还双方押注本金'), detail.costs?.protocol??1)}
        onConfirm={()=>{if(canSettle)void act(settled?'review-finalize':'review-settle');}} onCancel={()=>{if(!busy)setConfirmSettle(false);}}/>
    </>}
  </section>;
}

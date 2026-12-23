import { systemLabel } from '../../i18n/messages';
import { useTranslation } from '../../i18n/useTranslation';
import { useState } from 'react';
import type { InvitationReward, InvitationView, InvitationVote } from '@gonglun/core';
import { CostAndSubmit } from './Shared';
import { sendAction } from './commands';

const decisions = {
  CONFIRM: ['确认支付', '只勾选你认可的回答。确认后不能再对该问提出异议。该问的出资人全部确认后立即支付。'],
  DISPUTE: ['提出异议', '只暂停所选问题的支付。受邀人有 24 小时补答，随后由独立与会者裁决。'],
  REVIEW: ['参与裁决', '请按原约定核对每一问。同一意见可一起提交，意见不同请分开投票。每问只能投一次。'],
  RETURN: ['主动退回', '所选问题的报酬原路退回各出资人，已结算的问题不受影响。'],
} as const;
type Decision = keyof typeof decisions;
const amounts = (items: InvitationReward[]) => items.reduce((sum, i) => sum + i.amount, 0);

function eligible(row: InvitationView, owner?: string) {
  if (!owner || !row.rewards || row.state !== 'answered' || !row.question.text) return [];
  const active = row.rewards.filter(r => r.dueAt && Date.parse(r.dueAt) > Date.now());
  const pending = active.filter(i => i.settlement === 'pending' && i.myShare && !i.confirmed);
  const actions: { type: Decision; items: InvitationReward[] }[] = owner === row.invitee.id
    ? [{ type: 'RETURN', items: active }]
    : [{ type: 'CONFIRM', items: pending.filter(i => !i.unavailable) },
      { type: 'DISPUTE', items: pending }, { type: 'REVIEW', items: active.filter(i => i.canReview) }];
  return actions.filter(option => option.items.length);
}

export function useRewardSelection(row: InvitationView, owner?: string) {
  const t = useTranslation();
  const [action, setAction] = useState<Decision>();
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const options = eligible(row, owner);
  const available = options.find(o => o.type === action)?.items ?? [];
  const selected = available.filter(r => picked.includes(r.number));
  function choose(next?: Decision) {
    setAction(next);
    setPicked([]);
  }
  function control(number: number) {
    if (!action || !available.some(r => r.number === number)) return null;
    const checked = picked.includes(number);
    return <label className="invite-check reward-check">
      <input type="checkbox" aria-label={t('选择第 {0} 问', number)} disabled={busy} checked={checked}
        onChange={e => setPicked(e.target.checked ? [...picked, number] : picked.filter(n => n !== number))} />
      {checked ? t('已选') : t('选择')}
    </label>;
  }
  const all = selected.length === available.length;
  const toolbar = action ? <div className="invite-highlight reward-tools">
    <div className="reader-row">
      <strong>{systemLabel(decisions[action][0])}</strong>
      <div className="invite-links">
        <button type="button" className="invite-link" disabled={busy || !available.length}
          onClick={() => setPicked(all ? [] : available.map(i => i.number))}>{all ? t('取消全选') : t('全选可操作的 {0} 问', available.length)}</button>
        <button type="button" className="reader-quiet" disabled={busy} onClick={() => choose()}>{t('取消')}</button>
      </div>
    </div>
    <p>{systemLabel(decisions[action][1])}</p>
    {available.length > 0 && available.length < (row.items?.length ?? 0) &&
      <p className="reader-note">{t('下方仅列出可操作的 {0} 问，保留原题号。', available.length)}</p>}
    {!available.length && <p role="status">{t('操作期限已到，请刷新进度。')}</p>}
  </div> : options.length > 0 && <div className="invite-links">
    {options.map(({ type }, index) => <button key={type} type="button" onClick={() => choose(type)}
      className={index || type === 'RETURN' ? 'invite-secondary' : 'reader-primary'}>{systemLabel(decisions[type][0])}</button>)}
  </div>;
  return { action, toolbar, control, available, selected, busy, setBusy };
}

type Selection = ReturnType<typeof useRewardSelection>;
export function DecisionForm({ owner, id, selection, done }: {
  owner: string; id: string; selection: Selection; done: () => void;
}) {
  const t = useTranslation();
  const { action, selected, busy, setBusy } = selection;
  const [content, setContent] = useState('');
  const [vote, setVote] = useState<InvitationVote>();
  if (!action) return null;
  const numbers = selected.map(i => i.number);
  const total = amounts(selected);
  const mine = selected.reduce((sum, i) => sum + (i.myShare ?? 0), 0);
  const ready = selected.filter(i => i.confirmations + 1 === i.contributors);
  const immediately = amounts(ready);
  const needsReason = action === 'REVIEW' || action === 'DISPUTE';
  const valid = !!numbers.length && (!needsReason || !!content.trim()) && (action !== 'REVIEW' || !!vote);
  const label = action === 'CONFIRM' ? (numbers.length > 4 ? t('确认已选的 {0} 问', numbers.length) : t('确认第 {0} 问', numbers.join(t('、')))) :
    action === 'RETURN' ? t('确认退回 {0} 点', total) : action === 'DISPUTE' ? t('提交异议') : t('提交裁决意见');

  async function submit(version: number) {
    if (!action || !valid) return;
    await sendAction(owner, id, version, action === 'REVIEW' ? { type: action, content, vote: vote!, itemNumbers: numbers } :
      action === 'DISPUTE' ? { type: action, content, itemNumbers: numbers } : { type: action, itemNumbers: numbers });
    done();
  }

  return <fieldset disabled={busy} className="invite-stack reward-confirm">
    <div role="status" className="invite-highlight">
      {!numbers.length ? t('请勾选上方要处理的问题。') : <>
        <strong>{t('已选第 {0} 问 · 报酬共 {1} 点', numbers.join(t('、')), total)}</strong>
        {mine > 0 && <span>{t('，其中我出资 {0} 点', mine)}</span>}
        {action === 'CONFIRM' && <p>
          {immediately > 0 && t('确认后可立即支付 {0} 点。', immediately)}
          {total > immediately && (immediately ? t('另有 ') : '') + (total - immediately) + t(' 点仍需其他出资人确认。')}{t('报酬从已锁定的点数中支付。')}</p>}
        {action === 'DISPUTE' && <p>{t('所选报酬继续锁定，其他问题按各自的进度结算。')}</p>}
      </>}
    </div>
    {action === 'REVIEW' && <div className="invite-tabs" role="group" aria-label={t('裁决意见')}>
      <button type="button" aria-pressed={vote === 'pay'} onClick={() => setVote('pay')}>{t('支付给受邀人')}</button>
      <button type="button" aria-pressed={vote === 'refund'} onClick={() => setVote('refund')}>{t('退回出资人')}</button>
    </div>}
    {needsReason && <label>{action === 'REVIEW' ? t('公开裁决理由') : t('公开异议理由')}
      <textarea value={content} rows={4} maxLength={3000} placeholder={t('请按题号说明判断依据。')}
        onChange={event => setContent(event.target.value)} />
    </label>}
    <CostAndSubmit owner={owner} label={numbers.length ? label : systemLabel(decisions[action][0])}
      kind={needsReason ? 'reason' : 'relation'} disabled={!valid} busy={busy} setBusy={setBusy} submit={submit} />
  </fieldset>;
}

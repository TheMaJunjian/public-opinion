import { translate } from '../../i18n/messages';
import { useTranslation } from '../../i18n/useTranslation';
import { rewardTotals, type InvitationOutcome, type InvitationReward, type InvitationView } from '@gonglun/core';
import type { ReactNode } from 'react';
import { dateTime, Person } from './Shared';

export const outcomes: Record<InvitationOutcome, string> = {
  get declined() { return translate('本人已婉拒，未作承诺。'); }, get expired() { return translate('未作承诺，邀请已到期。'); }, get overdue() { return translate('承诺期限内没有提交回答。'); },
  get unfunded() { return translate('期限内未凑齐报酬。'); }, get returned() { return translate('受邀人退回了本笔出资。'); }, get confirmed() { return translate('全部出资人已确认支付。'); },
  get unopposed() { return translate('确认期内没有异议，已自动支付。'); }, get 'review-pay'() { return translate('裁决结果为支付给受邀人。'); },
  get 'review-refund'() { return translate('裁决结果为退回出资人。'); }, get 'no-majority'() { return translate('裁决人数不足或票数相同，按约退回出资。'); },
  get restricted() { return translate('交付内容无法公开核对，已退回出资。'); }, get unanswered() { return translate('原期限内未作答，已退回出资。'); },
  get itemized() { return translate('已逐项结算，各问结果见上方记录。'); },
};

export function RewardSummary({ rewards }: { rewards: InvitationReward[] }) {
  const t = useTranslation();
  const total = rewardTotals(rewards);
  return <div className="reward-summary" aria-label={t('逐项报酬进度')}>
    <div className="reader-row">
      <strong>{t('逐项结算')}</strong>
      <div className="invite-meta">
        <span data-balance="paid">{t('已支付 ')}<b>{total.paid}</b>{t(' 点')}</span>
        <span data-balance="locked">{t('仍锁定 ')}<b>{total.locked}</b>{t(' 点')}</span>
        <span data-balance="refunded">{t('已退回 ')}<b>{total.refunded}</b>{t(' 点')}</span>
      </div>
    </div>
    <div className="reward-track" aria-hidden="true">
      {rewards.map(i => <span key={i.number} data-balance={i.settlement === 'paid' || i.settlement === 'refunded'
        ? i.settlement : 'locked'} style={{ flexGrow: i.amount }} />)}
    </div>
  </div>;
}

export function rewardDeadline(item: InvitationReward) {
  if (!item.dueAt) return;
  const supplement = item.settlement === 'disputed' && item.reviewStartsAt && Date.parse(item.reviewStartsAt) > Date.now();
  return { supplement: !!supplement, label: supplement ? translate('补答') : item.settlement === 'disputed' ? translate('裁决') : item.settlement === 'pending' ? translate('确认') : translate('回答'),
    date: supplement ? item.reviewStartsAt! : item.dueAt };
}

export function RewardLine({ reward, row, control }: {
  reward: InvitationReward; row: InvitationView; control?: ReactNode;
}) {
  const t = useTranslation();
  const { settlement, amount, myShare, confirmations, contributors, reviewStartsAt, votes, objection } = reward;
  const active = row.state === 'answered';
  const deadline = active ? rewardDeadline(reward) : undefined;
  const status = settlement === 'paid' ? t('已支付') : settlement === 'refunded' ? (amount ? t('已退回') : t('已结束')) :
    settlement === 'pending' ? t('待确认') : settlement === 'disputed' ? (deadline?.supplement ? t('补答期') : t('裁决中')) :
      active ? t('待回答 · 已锁定') : amount ? t('已锁定') : t('待出资');
  return <div className="reward-line">
    <div className="reader-row">
      <div className="invite-meta">
        <strong>{t('{0} 点', amount)}</strong>
        <span className="invite-status" data-state={settlement}>{status}</span>
        {!!myShare && <span>{t('我出资 {0} 点', myShare)}{reward.confirmed && settlement === 'pending' && t(' · 已确认')}</span>}
        {settlement === 'pending' && contributors > 1 && <span>{t('{0} / {1} 人确认', confirmations, contributors)}</span>}
      </div>
      {control}
    </div>
    {deadline && <div className="invite-meta">
      <time dateTime={deadline.date}>{t('{0}截止 {1}', deadline.label, dateTime(deadline.date))}</time>
      {settlement === 'locked' && <span>{t('未答退回')}</span>}
      {settlement === 'pending' && <span>{reward.unavailable ? t('到期仍不可见则退回') : t('无异议自动支付')}</span>}
      {deadline.supplement && <span>{reward.supplemented ? t('已提交补答') : t('可补答一次')}</span>}
    </div>}
    {objection && <div className="invite-warning">
      {objection.restricted ? t('异议理由暂不可见') : <>
        <strong><Person person={objection.actor} />{t(' 的异议')}</strong>
        <p className="invite-public-text">{objection.reason ?? t('理由暂不可见')}</p>
      </>}
    </div>}
    {reviewStartsAt && <div className="invite-meta">
      <span>{t('{0} · 支付 {1} 票 · 退回 {2} 票', reward.outcome ? t('结算时有效票') : t('当前有效票'), votes.pay, votes.refund)}</span>
      {reward.myVote && <span>{t('我支持{0}', reward.myVote === 'pay' ? t('支付') : t('退回'))}{reward.myVoteCounted === false && (reward.outcome ? t('（结算时未计入）') : t('（理由暂不可见，未计入）'))}
        {reward.myVoteCounted && (reward.outcome ? t('（已计入）') : t('（暂计入）'))}</span>}
    </div>}
    {active && reward.outcome && <span>{outcomes[reward.outcome]}</span>}
  </div>;
}

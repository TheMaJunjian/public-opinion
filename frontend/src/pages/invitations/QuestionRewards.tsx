import { rewardTotals, type InvitationOutcome, type InvitationReward, type InvitationView } from '@gonglun/core';
import type { ReactNode } from 'react';
import { dateTime, Person } from './Shared';

export const outcomes: Record<InvitationOutcome, string> = {
  declined: '本人已婉拒，未作承诺。', expired: '未作承诺，邀请已到期。', overdue: '承诺期限内没有提交回答。',
  unfunded: '期限内未凑齐报酬。', returned: '受邀人退回了本笔出资。', confirmed: '全部出资人已确认支付。',
  unopposed: '确认期内没有异议，已自动支付。', 'review-pay': '裁决结果为支付给受邀人。',
  'review-refund': '裁决结果为退回出资人。', 'no-majority': '裁决人数不足或票数相同，按约退回出资。',
  restricted: '交付内容无法公开核对，已退回出资。', unanswered: '原期限内未作答，已退回出资。',
  itemized: '已逐项结算，各问结果见上方记录。',
};

export function RewardSummary({ rewards }: { rewards: InvitationReward[] }) {
  const total = rewardTotals(rewards);
  return <div className="reward-summary" aria-label="逐项报酬进度">
    <div className="reader-row">
      <strong>逐项结算</strong>
      <div className="invite-meta">
        <span data-balance="paid">已支付 <b>{total.paid}</b> 点</span>
        <span data-balance="locked">仍锁定 <b>{total.locked}</b> 点</span>
        <span data-balance="refunded">已退回 <b>{total.refunded}</b> 点</span>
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
  return { label: supplement ? '补答' : item.settlement === 'disputed' ? '裁决' : item.settlement === 'pending' ? '确认' : '回答',
    date: supplement ? item.reviewStartsAt! : item.dueAt };
}

export function RewardLine({ reward, row, control }: {
  reward: InvitationReward; row: InvitationView; control?: ReactNode;
}) {
  const { settlement, amount, myShare, confirmations, contributors, reviewStartsAt, votes, objection } = reward;
  const active = row.state === 'answered';
  const deadline = active && rewardDeadline(reward);
  const status = settlement === 'paid' ? '已支付' : settlement === 'refunded' ? (amount ? '已退回' : '已结束') :
    settlement === 'pending' ? '待确认' : settlement === 'disputed' ? (deadline && deadline.label === '补答' ? '补答期' : '裁决中') :
      active ? '待回答 · 已锁定' : amount ? '已锁定' : '待出资';
  return <div className="reward-line">
    <div className="reader-row">
      <div className="invite-meta">
        <strong>{amount} 点</strong>
        <span className="invite-status" data-state={settlement}>{status}</span>
        {!!myShare && <span>我出资 {myShare} 点{reward.confirmed && settlement === 'pending' && ' · 已确认'}</span>}
        {settlement === 'pending' && contributors > 1 && <span>{confirmations} / {contributors} 人确认</span>}
      </div>
      {control}
    </div>
    {deadline && <div className="invite-meta">
      <time dateTime={deadline.date}>{deadline.label}截止 {dateTime(deadline.date)}</time>
      {settlement === 'locked' && <span>未答退回</span>}
      {settlement === 'pending' && <span>{reward.unavailable ? '到期仍不可见则退回' : '无异议自动支付'}</span>}
      {deadline.label === '补答' && <span>{reward.supplemented ? '已提交补答' : '可补答一次'}</span>}
    </div>}
    {objection && <div className="invite-warning">
      {objection.restricted ? '异议理由暂不可见' : <>
        <strong><Person person={objection.actor} /> 的异议</strong>
        <p className="invite-public-text">{objection.reason ?? '理由暂不可见'}</p>
      </>}
    </div>}
    {reviewStartsAt && <div className="invite-meta">
      <span>{reward.outcome ? '结算时有效票' : '当前有效票'} · 支付 {votes.pay} 票 · 退回 {votes.refund} 票</span>
      {reward.myVote && <span>我支持{reward.myVote === 'pay' ? '支付' : '退回'}
        {reward.myVoteCounted === false && (reward.outcome ? '（结算时未计入）' : '（理由暂不可见，未计入）')}
        {reward.myVoteCounted && (reward.outcome ? '（已计入）' : '（暂计入）')}</span>}
    </div>}
    {active && reward.outcome && <span>{outcomes[reward.outcome]}</span>}
  </div>;
}

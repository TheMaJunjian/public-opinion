import { Link } from 'react-router-dom';
import { invitationFragment, invitationLabels, invitationTaskLabels, rewardMinimum, rewardTotals, type InvitationTask, type InvitationView } from '@gonglun/core';
import { discussionPath, invitationPath, invitePath } from '../../utils/discussionRoutes';
import { dateTime, Person } from './Shared';
import { rewardDeadline } from './QuestionRewards';

const settlementLabels = { locked: '已锁定', pending: '待确认', disputed: '异议处理中', paid: '已支付', refunded: '已退回', mixed: '部分支付 · 部分退回', none: '' };
export function Status({ row }: { row: Pick<InvitationView, 'state' | 'settlement' | 'itemProgress' | 'rewards'> }) {
  return <div className="invite-statuses">
    <span className="invite-status" data-state={row.state}>{row.rewards && row.state === 'answered' && row.itemProgress &&
      row.itemProgress.matched < row.itemProgress.total ? '部分回应' : invitationLabels[row.state]}</span>
    {row.settlement !== 'none' && <span className="invite-status" data-state={row.settlement}>{row.state === 'answered' && row.settlement === 'locked' ? '余款锁定' : settlementLabels[row.settlement]}</span>}
  </div>;
}
export function Deadline({ row, task }: { row: InvitationView; task?: InvitationTask }) {
  if (!row.dueAt) return null;
  if (row.state === 'answered' && row.rewards) {
    const upcoming = row.rewards.flatMap(item => {
      const term = rewardDeadline(item);
      if (!term || Date.parse(term.date) <= Date.now()) return [];
      if (task === 'check' && (!item.myShare || item.confirmed || item.settlement !== 'pending')) return [];
      if (task === 'complete' && item.settlement !== 'locked') return [];
      if (task === 'supplement' && (term.label !== '补答' || item.supplemented)) return [];
      return [{ ...term, number: item.number }];
    }).sort((a, b) => a.date.localeCompare(b.date));
    const next = upcoming[0];
    if (!next) return <span>等待到期结算</span>;
    const numbers = upcoming.filter(i => i.date === next.date && i.label === next.label).map(i => i.number);
    return <time dateTime={next.date} className="reader-note">
      第 {numbers.join('、')} 问{next.label}截止 {dateTime(next.date)}</time>;
  }
  const review = row.settlement === 'disputed' && row.reviewStartsAt && Date.parse(row.reviewStartsAt) > Date.now();
  const date = review ? row.reviewStartsAt! : row.dueAt;
  const label = review ? '补答' : row.settlement === 'disputed' ? '裁决' : row.settlement === 'pending' ? '确认'
    : row.state === 'funding' ? '出资' : row.state === 'promised' ? '回应' : '邀请';
  return <time dateTime={date} className="reader-note">{label}截止 {dateTime(date)}</time>;
}
export function Money({ row, compact }: { row: Pick<InvitationView, 'policy' | 'state' | 'amount' | 'rewards'>; compact?: boolean }) {
  const totals = row.rewards && row.state === 'answered' && !compact && rewardTotals(row.rewards);
  return <>
    <span>{row.policy.pricing === 'deposit' ? '联系押金' : row.rewards ? '逐项报酬' : '报酬'} {row.amount}
      {row.state === 'funding' && ' / ' + rewardMinimum(row.policy, row.rewards?.length)} 点</span>
    {totals && <span>已支付 {totals.paid} 点 · 仍锁定 {totals.locked} 点 · 已退回 {totals.refunded} 点</span>}
  </>;
}
export function ItemProgress({ row }: { row: Pick<InvitationView, 'state' | 'itemProgress'> }) {
  if (!row.itemProgress) return null;
  const { matched, total } = row.itemProgress;
  return <span className="invite-progress">{row.state === 'answered'
    ? '已对应 ' + matched + ' / ' + total + ' 问' : '共 ' + total + ' 问'}</span>;
}
export function InvitedFragment({ text }: { text?: string }) {
  return text ? <blockquote className="invite-fragment"><strong>受邀片段</strong>&#x3000;{text}</blockquote> : null;
}
/** The whole pool and the signed-in member's contribution are different amounts. */
export function MyShare({ row }: { row: InvitationView }) {
  const amount = row.myContribution;
  if (amount === undefined) return null;
  if (amount === 0) return <span>我未出资</span>;
  if (row.settlement === 'refunded') return <span>我的 {amount} 点已退回</span>;
  if (row.settlement === 'paid') return <span>我的 {amount} 点已支付</span>;
  if (row.rewards && row.state === 'answered') {
    const totals = rewardTotals(row.rewards, true);
    return <span>我出资 {amount} 点{totals.locked > 0 && ' · 仍锁定 ' + totals.locked + ' 点'}
      {totals.paid > 0 && ' · 支付 ' + totals.paid + ' 点'}{totals.refunded > 0 && ' · 退回 ' + totals.refunded + ' 点'}</span>;
  }
  return <span>我出资 {amount} 点{row.confirmed && row.settlement === 'pending' && '（已确认）'}</span>;
}

function NextStep({ row, task }: { row: InvitationView; task: InvitationTask }) {
  const note = {
    decide: '对方希望你回应，你还没有作出承诺。',
    respond: '你已承诺回应，请在截止前提交回答。',
    complete: '还有问题未回答。可继续回答，原期限内未答的部分会退回。',
    check: row.rewards ? '请逐问核对回答。可先确认已履约的部分，有异议的问项可单独暂停支付。' : row.answer?.text ? `你出资 ${row.myContribution} 点。请核对回答，可确认支付或提出异议。到期无人提出异议时将自动支付。` :
      '回答暂不可见，无法确认支付。请查看详情了解异议与退款进度。',
    supplement: row.rewards ? '出资人已提出异议，裁决开始前每问可补答一次。' : '出资人已提出异议，裁决开始前还可以补答一次。',
  }[task];
  return <div className="invite-highlight">{note}</div>;
}

export function InvitationCard({ row, compact = false, task }: { row: InvitationView; compact?: boolean; task?: InvitationTask }) {
  if (row.restricted) return <article className={compact ? 'invite-compact' : 'reader-card'}>
    <p className="reader-note">这条邀请关联的原文暂时无法公开查看。</p>
  </article>;
  const fragment = invitationFragment(row.question);
  return <article className={compact ? 'invite-compact' : 'reader-card invite-list-item'}>
    <div className="reader-row">
      <div><Person person={row.inviter} /> <span className="reader-note">请</span> <Person person={row.invitee} /> 回应</div>
      <Status row={row} />
    </div>
    {task && <NextStep task={task} row={row} />}
    {compact ? <InvitedFragment text={fragment} /> :
      <Link to={invitationPath(row.id)} className="invite-list-question">
        {fragment && <span className="reader-note">受邀片段&#x3000;</span>}{row.question.text ?? '原文暂不可见'}
      </Link>}
    {!compact && row.answer && <p className="invite-snippet"><strong>{row.invitee.username}</strong>&#x3000;{row.answer.text ?? '回答暂不可见'}</p>}
    <div className="reader-row">
      <div className="invite-meta reader-note">
        {!compact && <span>原文 · {row.question.author.username}</span>}
        <span>第 {row.question.reference.revision} 版</span>
        <ItemProgress row={row} />
        {row.requirement === 'evidence' && <span>需提交依据</span>}
        <Money row={row} />
        <span>{row.supporters + 1} 人参与</span>
        {(task !== 'check' || row.rewards) && <MyShare row={row} />}
        <Deadline row={row} task={task} />
      </div>
      {task && row.question.currentRevision === row.question.reference.revision &&
        <Link className="invite-link" to={discussionPath(row.question.reference.messageId) + '&people=mine'}>查看我的参与</Link>}
      <Link className="invite-link" to={invitationPath(row.id)}>{task ? invitationTaskLabels[task] : '查看详情'} →</Link>
    </div>
  </article>;
}
export function EmptyInvitations({ description }: { description: string }) {
  return <div className="reader-card invite-stack"><h2>{description}</h2>
    <p>在一条公开发言旁点「请回应」，可以分别邀请作者和其他与会者。也可以先选人，再写问题。</p>
    <div><Link className="invite-link" to={invitePath()}>发起公开邀请 →</Link></div>
  </div>;
}

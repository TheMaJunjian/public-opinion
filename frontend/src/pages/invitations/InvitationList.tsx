import { systemLabel, translate } from '../../i18n/messages';
import { useTranslation } from '../../i18n/useTranslation';
import { Link } from 'react-router-dom';
import { invitationFragment, invitationLabels, invitationTaskLabels, rewardMinimum, rewardTotals, type InvitationTask, type InvitationView } from '@gonglun/core';
import { discussionPath, invitationPath, invitePath } from '../../utils/discussionRoutes';
import { dateTime, Person } from './Shared';
import { rewardDeadline } from './QuestionRewards';

const settlementLabels = { get locked() { return translate('已锁定'); }, get pending() { return translate('待确认'); }, get disputed() { return translate('异议处理中'); }, get paid() { return translate('已支付'); }, get refunded() { return translate('已退回'); }, get mixed() { return translate('部分支付 · 部分退回'); }, none: '' };
export function Status({ row }: { row: Pick<InvitationView, 'state' | 'settlement' | 'itemProgress' | 'rewards'> }) {
  const t = useTranslation();
  return <div className="invite-statuses">
    <span className="invite-status" data-state={row.state}>{row.rewards && row.state === 'answered' && row.itemProgress &&
      row.itemProgress.matched < row.itemProgress.total ? t('部分回应') : systemLabel(invitationLabels[row.state])}</span>
    {row.settlement !== 'none' && <span className="invite-status" data-state={row.settlement}>{row.state === 'answered' && row.settlement === 'locked' ? t('余款锁定') : settlementLabels[row.settlement]}</span>}
  </div>;
}
export function Deadline({ row, task }: { row: InvitationView; task?: InvitationTask }) {
  const t = useTranslation();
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
    if (!next) return <span>{t('等待到期结算')}</span>;
    const numbers = upcoming.filter(i => i.date === next.date && i.label === next.label).map(i => i.number);
    return <time dateTime={next.date} className="reader-note">{t('第 {0} 问{1}截止 {2}', numbers.join('、'), next.label, dateTime(next.date))}</time>;
  }
  const review = row.settlement === 'disputed' && row.reviewStartsAt && Date.parse(row.reviewStartsAt) > Date.now();
  const date = review ? row.reviewStartsAt! : row.dueAt;
  const label = review ? t('补答') : row.settlement === 'disputed' ? t('裁决') : row.settlement === 'pending' ? t('确认')
    : row.state === 'funding' ? t('出资') : row.state === 'promised' ? t('回应') : t('邀请');
  return <time dateTime={date} className="reader-note">{t('{0}截止 {1}', label, dateTime(date))}</time>;
}
export function Money({ row, compact }: { row: Pick<InvitationView, 'policy' | 'state' | 'amount' | 'rewards'>; compact?: boolean }) {
  const t = useTranslation();
  const totals = row.rewards && row.state === 'answered' && !compact && rewardTotals(row.rewards);
  return <>
    <span>{row.policy.pricing === 'deposit' ? t('联系押金') : row.rewards ? t('逐项报酬') : t('报酬')} {row.amount}
      {row.state === 'funding' && ' / ' + rewardMinimum(row.policy, row.rewards?.length)}{t(' 点')}</span>
    {totals && <span>{t('已支付 {0} 点 · 仍锁定 {1} 点 · 已退回 {2} 点', totals.paid, totals.locked, totals.refunded)}</span>}
  </>;
}
export function ItemProgress({ row }: { row: Pick<InvitationView, 'state' | 'itemProgress'> }) {
  const t = useTranslation();
  if (!row.itemProgress) return null;
  const { matched, total } = row.itemProgress;
  return <span className="invite-progress">{row.state === 'answered'
    ? t('已对应 {0} / {1} 问', matched, total) : t('共 {0} 问', total)}</span>;
}
export function InvitedFragment({ text }: { text?: string }) {
  const t = useTranslation();
  return text ? <blockquote className="invite-fragment"><strong>{t('受邀片段')}</strong>&#x3000;{text}</blockquote> : null;
}
/** The whole pool and the signed-in member's contribution are different amounts. */
export function MyShare({ row }: { row: InvitationView }) {
  const t = useTranslation();
  const amount = row.myContribution;
  if (amount === undefined) return null;
  if (amount === 0) return <span>{t('我未出资')}</span>;
  if (row.settlement === 'refunded') return <span>{t('我的 {0} 点已退回', amount)}</span>;
  if (row.settlement === 'paid') return <span>{t('我的 {0} 点已支付', amount)}</span>;
  if (row.rewards && row.state === 'answered') {
    const totals = rewardTotals(row.rewards, true);
    return <span>{t('我出资 {0} 点', amount)}{totals.locked > 0 && t(' · 仍锁定 ') + totals.locked + t(' 点')}
      {totals.paid > 0 && t(' · 支付 ') + totals.paid + t(' 点')}{totals.refunded > 0 && t(' · 退回 ') + totals.refunded + t(' 点')}</span>;
  }
  return <span>{t('我出资 {0} 点', amount)}{row.confirmed && row.settlement === 'pending' && t('（已确认）')}</span>;
}

function NextStep({ row, task }: { row: InvitationView; task: InvitationTask }) {
  const t = useTranslation();
  const note = {
    decide: t('对方希望你回应，你还没有作出承诺。'),
    respond: t('你已承诺回应，请在截止前提交回答。'),
    complete: t('还有问题未回答。可继续回答，原期限内未答的部分会退回。'),
    check: row.rewards ? t('请逐问核对回答。可先确认已履约的部分，有异议的问项可单独暂停支付。') : row.answer?.text ? t('你出资 {0} 点。请核对回答，可确认支付或提出异议。到期无人提出异议时将自动支付。', row.myContribution) :
      t('回答暂不可见，无法确认支付。请查看详情了解异议与退款进度。'),
    supplement: row.rewards ? t('出资人已提出异议，裁决开始前每问可补答一次。') : t('出资人已提出异议，裁决开始前还可以补答一次。'),
  }[task];
  return <div className="invite-highlight">{note}</div>;
}

export function InvitationCard({ row, compact = false, task }: { row: InvitationView; compact?: boolean; task?: InvitationTask }) {
  const t = useTranslation();
  if (row.restricted) return <article className={compact ? 'invite-compact' : 'reader-card'}>
    <p className="reader-note">{t('这条邀请关联的原文暂时无法公开查看。')}</p>
  </article>;
  const fragment = invitationFragment(row.question);
  return <article className={compact ? 'invite-compact' : 'reader-card invite-list-item'}>
    <div className="reader-row">
      <div><Person person={row.inviter} /> <span className="reader-note">{t(' 请 ')}</span> <Person person={row.invitee} />{t(' 回应')}</div>
      <Status row={row} />
    </div>
    {task && <NextStep task={task} row={row} />}
    {compact ? <InvitedFragment text={fragment} /> :
      <Link to={invitationPath(row.id)} className="invite-list-question">
        {fragment && <span className="reader-note">{t('受邀片段　')}</span>}{row.question.text ?? t('原文暂不可见')}
      </Link>}
    {!compact && row.answer && <p className="invite-snippet"><strong>{row.invitee.username}</strong>&#x3000;{row.answer.text ?? t('回答暂不可见')}</p>}
    <div className="reader-row">
      <div className="invite-meta reader-note">
        {!compact && <span>{t('原文 · {0}', row.question.author.username)}</span>}
        <span>{t('第 {0} 版', row.question.reference.revision)}</span>
        <ItemProgress row={row} />
        {row.requirement === 'evidence' && <span>{t('需提交依据')}</span>}
        <Money row={row} />
        <span>{t('{0} 人参与', row.supporters + 1)}</span>
        {(task !== 'check' || row.rewards) && <MyShare row={row} />}
        <Deadline row={row} task={task} />
      </div>
      {task && row.question.currentRevision === row.question.reference.revision &&
        <Link className="invite-link" to={discussionPath(row.question.reference.messageId) + '&people=mine'}>{t('查看我的参与')}</Link>}
      <Link className="invite-link" to={invitationPath(row.id)}>{task ? systemLabel(invitationTaskLabels[task]) : t('查看详情')} →</Link>
    </div>
  </article>;
}
export function EmptyInvitations({ description }: { description: string }) {
  const t = useTranslation();
  return <div className="reader-card invite-stack"><h2>{description}</h2>
    <p>{t('在一条公开发言旁点「请回应」，可以分别邀请作者和其他与会者。也可以先选人，再写问题。')}</p>
    <div><Link className="invite-link" to={invitePath()}>{t('发起公开邀请 →')}</Link></div>
  </div>;
}

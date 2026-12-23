import { systemLabel, translate } from '../../i18n/messages';
import { useErrorNotice, useTranslation } from '../../i18n/useTranslation';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { contactWaivers, invitationActions, invitationFragment, invitationItemSlice, type InvitationAction, type InvitationMessage, type InvitationView } from '@gonglun/core';
import { api } from '../../api';
import { refreshNotifications } from '../../data/notifications';
import { discussionPath, graphPath, invitationPath, invitePath } from '../../utils/discussionRoutes';
import { CopyPublicLink } from '../discussion/DiscussionShare';
import { dateTime, failure, Loading, PageHeader, Person, usePage } from './Shared';
import { Deadline, Money, MyShare, Status } from './InvitationList';
import InvitationActions from './InvitationActions';
import ItemComparison from './ItemComparison';
import { outcomes } from './QuestionRewards';
import { composeAnswers } from './fragmentDraft';
import { repeatInvitationPath } from '../../utils/invitationSelection';

const actions: Record<InvitationAction, string> = { ...invitationActions, get answer() { return translate('提交回答'); }, get supplement() { return translate('补充回答'); } };
/** Collapse a duplicate transcript only when every word is already shown.
 * Context between selected passages and any deposit explanation stay visible. */
function fullyQuoted(row: InvitationView, side: 'question' | 'answer' | 'supplement', message = row[side]) {
  if (!message?.text || !row.items) return false;
  const slices = row.items.flatMap(item => {
    const fragment = item[side], slice = fragment && invitationItemSlice(message, fragment);
    return slice ? [{ ...slice, number: item.number }] : [];
  }).sort((a, b) => a.start - b.start);
  if (side !== 'question' && composeAnswers(Object.fromEntries(slices.map(s => [s.number, s.text]))).text === message.text) return true;
  let end = 0;
  for (const slice of slices) {
    if (message.text.slice(end, slice.start).trim()) return false;
    end = Math.max(end, slice.end);
  }
  return !message.text.slice(end).trim();
}
function Publication({ item, title, compact }: { item: InvitationMessage; title: string; compact: boolean }) {
  const t = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const { messageId, revision } = item.reference;
  return <section className="invite-publication">
    <div className="reader-row">
      <div><strong>{title}</strong>&#x3000;<Person person={item.author} /> <span className="reader-note">{t('· 第 {0} 版', revision)}</span></div>
      {item.text && <div className="invite-links">
        {compact && <button type="button" className="invite-link" aria-expanded={expanded}
          aria-label={(expanded ? t('收起') : t('展开')) + title} onClick={() => setExpanded(!expanded)}>
          {expanded ? t('收起') : t('展开')}{item.reference.range ? t('片段') : t('全文')}</button>}
        <Link className="invite-link" to={discussionPath(messageId)}>
          {revision !== item.currentRevision ? t('查看最新版') : t('查看讨论')} →</Link>
      </div>}
    </div>
    {revision !== item.currentRevision && <p className="invite-warning">{t('原文已更新至第 {0} 版。这里保留邀答时的版本。', item.currentRevision)}</p>}
    {invitationFragment(item) && <p className="reader-note">{t('仅针对选中片段')}</p>}
    {(!compact || expanded) && <p className="invite-public-text">{item.text ?? t('内容暂时无法公开查看')}</p>}
  </section>;
}
function History({ row }: { row: InvitationView }) {
  const t = useTranslation();
  const [events, setEvents] = useState(row.events ?? []);
  const [cursor, setCursor] = useState(row.eventCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useErrorNotice();
  async function earlier() {
    if (loading || !cursor) return;
    setLoading(true);
    try {
      const page = (await api.getInvitation(row.id, undefined, cursor)).invitations[0];
      if (!page || page.restricted) throw new Error(t('记录暂不可见，请刷新进度。'));
      setEvents(items => [...(page.events ?? []), ...items]);
      setCursor(page.eventCursor);
      setError('');
    } catch (cause) { setError(failure(cause)); }
    finally { setLoading(false); }
  }
  return <section className="reader-card">
    <div className="reader-row">
      <h2>{t('公开记录')}</h2>
      {cursor && <button type="button" className="invite-link" onClick={() => void earlier()} disabled={loading}>
        {loading ? t('正在读取…') : t('查看更早记录')}</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    <ol className="invite-history">{events.map(event => event.restricted ? <li key={event.id}>
      <span className="reader-note">{t('此项记录暂时无法公开查看')}</span><time dateTime={event.createdAt}>{dateTime(event.createdAt)}</time>
    </li> : <li key={event.id}>
      <div><Person person={event.actor} />&#x3000;{systemLabel(actions[event.action])}
        {!!event.amount && t(' · {0} 点', event.amount)}{event.vote && (event.vote === 'pay' ? t(' · 支付') : t(' · 退回'))}
        {!!event.itemNumbers?.length && <span>{t(' · 第 {0} 问', event.itemNumbers.join(t('、')))}</span>}
        {event.outcome && <span> · {outcomes[event.outcome]}</span>}
        {event.counted && !!event.excludedItems?.length && <span>{t('（第 {0} 问未计入）', event.excludedItems.join(t('、')))}</span>}
        {event.counted === false && (row.settlement === 'disputed' ? t('（暂不计票）') : t('（结算时未计入）'))}
        {event.reason !== undefined && <p className="invite-public-text">{event.reason ?? t('理由暂不可见')}</p>}</div>
      <Link className="reader-note" title={t('在消息图中查看记录')} to={graphPath(event.id)}>{dateTime(event.createdAt)} ↗</Link>
    </li>)}</ol>
  </section>;
}

export default function InvitationDetail({ id, owner }: { id: string; owner?: string }) {
  const t = useTranslation();
  const page = usePage(JSON.stringify([id, owner]), signal => api.getInvitation(id, signal));
  const { state } = useLocation();
  const [notice, setNotice] = useState('');
  const item = page.data?.invitations[0];
  useEffect(() => {
    const entry = state?.notificationEntry;
    if (!owner || !item || entry?.owner !== owner || entry?.invitationId !== id || entry.seen ||
        !Number.isSafeInteger(entry.id) || entry.id < 1) return;
    const frame = requestAnimationFrame(() => {
      if (!document.hidden) api.markNotificationsSeen({ ids: [entry.id], through: entry.id }).then(refreshNotifications)
        .catch(() => setNotice(t('这条通知尚未标为已查看。')));
    });
    return () => cancelAnimationFrame(frame);
  }, [id, item, state, owner]);
  if (!item) return <Loading {...page} />;
  if (item.restricted) return <>
    <PageHeader title={t('邀答详情')} back="/invitations" label={t('邀答')} />
    <p className="reader-card">{t('这条邀请关联的原文暂时无法公开查看。结算时若仍无法核对原文，系统将退回锁定的出资。')}</p>
  </>;
  const row = item, question = row.question.reference.messageId;
  const done = () => { setNotice(t('已记录本次操作。')); page.reload(); };
  const comparison = <ItemComparison row={row} owner={owner} done={done} />;
  const dispute = row.settlement === 'disputed';
  const feedback = notice || (state?.published && (row.state === 'funding'
    ? t('已发起共同出资。凑齐报酬后会出现在对方的「收到的」列表。')
    : row.state === 'open' ? t('已发出公开邀请。') : ''));
  return <>
    <PageHeader title={t('邀答详情')} back={invitePath(question)} label={t('这条发言的全部邀请')}>
      <button className="reader-quiet" onClick={page.reload}>{t('刷新进度')}</button>
      <CopyPublicLink path={invitationPath(id)} label={row.state === 'funding' ? t('复制共同出资链接') : t('复制邀答链接')} />
      {owner && <Link to="/invitations">{t('我的邀答 →')}</Link>}
    </PageHeader>
    {feedback && <p role="status" className="invite-notice">{feedback}</p>}
    <article className="reader-card invite-stack">
      <div className="reader-row">
        <h2><Person person={row.inviter} />{t(' 请 ')}<Person person={row.invitee} />{t(' 回应')}</h2><Status row={row} />
      </div>
      <div className="invite-meta reader-note">
        <Money row={row} compact /><span>{t('{0} 人参与', row.supporters + 1)}</span>
        <MyShare row={row} />
        <Deadline row={row} />
      </div>
      <Publication item={row.question} title={t('受邀原文')} compact={fullyQuoted(row, 'question')} />
      {!row.answer && comparison}
      <div className="invite-highlight">
        <strong>{t('发出时的约定')}</strong>
        <p>{row.requirement === 'answer' ? t('直接回答问题') : t('回答并提交具体依据')}{t('。')}
          {row.policy.pricing === 'deposit' ? t('属于「{0}」应退回押金。保留押金须说明理由。', systemLabel(contactWaivers[row.policy.waiver])) :
            row.policy.minimum ? t('受邀人报价 {0} 点起。', row.policy.minimum) : t('报酬由参与者自愿提供。')}</p>
        {!row.rewards && row.policy.pricing === 'reward' && (row.items?.length ?? 0) > 1 && !!row.amount &&
          <p>{t('本次报酬按整笔结算。标注题号便于核对，确认、异议和裁决均针对整笔报酬。')}</p>}
        {row.rewards && <p>{t('按题号均分，余点依次分配。每问单独确认和裁决，未答部分锁定至原期限，到期仍未答就退回。')}</p>}
        <details className="reader-note">
          <summary>{t('期限、退款与裁决规则')}</summary>
          <p>{t('凑齐报酬后邀请有效 7 天。受邀人可直接回应，或承诺后在 72 小时内回答。未凑齐、婉拒或超时会退回各人出资。普通发言费用另计。')}</p>
          {row.rewards ? <p>{t('每问至少 1 点才会送达。首次回答后停止出资。每问自收到对应回答起 48 小时无异议则支付。 该问的出资人全部确认可提前支付。异议只暂停所选问题，受邀人可在 24 小时内逐问补答一次，随后开放 48 小时裁决。')}</p>
            : <p>{t('回应后 48 小时没有异议则支付。提前支付须全部出资人确认。有人提出异议时暂停支付，受邀人有 24 小时补答，随后开放 48 小时裁决。')}</p>}
          <p>{t('仅限邀请前已注册、未参与本单且非原文作者的账号。每个账号')}{row.rewards && t('每问')}{t('一票，结算时只计入理由公开可读的票。')}{row.rewards && t('每问')}{t('至少 3 票，按多数裁决。票数相同或不足 3 票则退款。')}</p>
        </details>
      </div>
      {row.answer && <>
        {comparison}
        <Publication item={row.answer} title={t('本人回答')} compact={fullyQuoted(row, 'answer')} />
      </>}
      {row.supplement && <Publication item={row.supplement} title={t('补答')} compact={fullyQuoted(row, 'supplement')} />}
      {row.deliveries?.map(message => {
        const { messageId, revision } = message.reference;
        const matches = (ref?: InvitationMessage['reference']) => ref?.messageId === messageId && ref.revision === revision;
        const side = row.items?.some(i => matches(i.supplement)) ? 'supplement' : 'answer';
        const numbers = row.items?.filter(i => matches(i[side])).map(i => i.number).join(t('、'));
        const title = (side === 'supplement' ? t('补答') : t('后续回答')) + (numbers ? t(' · 第 {0} 问', numbers) : '');
        return <Publication key={messageId + ':' + revision} item={message} title={title} compact={fullyQuoted(row, side, message)} />;
      })}
      {row.objection && <div className="invite-warning">
        {row.objection.restricted ? t('异议理由暂不可见') : <>
          <strong><Person person={row.objection.actor} />{t(' 的异议')}{!!row.objection.itemNumbers?.length && <span>{t(' · 第 {0} 问', row.objection.itemNumbers.join(t('、')))}</span>}
          </strong>
          <p className="invite-public-text">{row.objection.reason ?? t('理由暂不可见')}</p>
        </>}
      </div>}
      {!row.rewards && (dispute || row.reviewStartsAt) && <p>{t('{0}　支付 {1} 票 · 退回 {2} 票', dispute ? t('当前有效票') : t('结算时有效票'), row.votes.pay, row.votes.refund)}</p>}
      {row.outcome && <p className="invite-notice">{outcomes[row.outcome]}</p>}
      {!(row.rewards && row.items?.length && row.state === 'answered' && owner === row.invitee.id) &&
        <InvitationActions row={row} owner={owner} done={done} />}
      <div className="reader-row">
        <Link to={repeatInvitationPath(row)} className="invite-link">{t('再请其他人回应')}</Link>
        <Link className="reader-note" to={discussionPath(question)}>{t('回到原讨论 →')}</Link>
      </div>
    </article>
    <History row={row} />
  </>;
}

import { systemLabel, translate } from '../../i18n/messages';
import { useErrorNotice, useTranslation } from '../../i18n/useTranslation';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { invitationTask, invitationTaskLabels, type DiscussionPage, type DiscussionPeopleSection, type DiscussionPerson, type DiscussionResponse, type DiscussionStatement,
  type EarlierStance, type InvitationView, type Participant, type PublicStance } from '@gonglun/core';
import { api } from '../../api';
import { NOTIFICATIONS_CHANGED, NOTIFICATIONS_STORAGE_KEY, refreshNotifications } from '../../data/notifications';
import { discussionDate, discussionLinks, discussionPath, graphPath, invitationPath, invitePath,
  participantPath, perspectivePath } from '../../utils/discussionRoutes';
import { ContactTerms, failure, Person, usePage } from '../invitations/Shared';
import { InvitationCard, InvitedFragment, ItemProgress, Money, Status } from '../invitations/InvitationList';
import InvitationReply from './InvitationReply';
import { CopyPublicLink } from './DiscussionShare';
import './discussion-people.css';

const filters = { get all() { return translate('全部'); }, get responded() { return translate('有回应'); }, get pro() { return translate('赞同'); }, get con() { return translate('反对'); } } as const;
type Filter = keyof typeof filters;
type Section = Exclude<DiscussionPeopleSection, Detail>;
const empty: Record<DiscussionPeopleSection, string> = {
  get history() { return translate('此人对本版原文暂无可见的公开表态。'); },
  get all() { return translate('暂无可见的发言或表态。'); }, get responded() { return translate('这一版还没有可见的直接回应。'); },
  get pro() { return translate('暂无对本版原文明确表示赞同的人。'); }, get con() { return translate('暂无对本版原文明确表示反对的人。'); },
  get invitations() { return translate('这一版还没有可见的邀请。'); }, get mine() { return translate('你在这一版还没有可见的邀答记录。'); }, get replies() { return translate('暂无此人对本版原文的直接回应。'); },
};

type Detail = 'replies' | 'history';
type SelectPerson = (person: Participant, detail?: Detail) => void;
function Statement({ stance, person, select }: { stance: PublicStance; person: Participant; select: SelectPerson }) {
  const t = useTranslation();
  const label = stance.side === 'pro' ? t('赞同') : t('反对');
  return <button type="button" className="people-side" data-side={stance.side} onClick={() => select(person, 'history')}
    aria-label={person.username + ' · ' + label + t('，查看表态记录')}>
    <span>{discussionDate(stance.createdAt)}</span><strong>{label}</strong> <span>{t('表态记录')}</span>
  </button>;
}

function StatementRow({ entry, loggedIn }: { entry: DiscussionStatement; loggedIn: boolean }) {
  const t = useTranslation();
  return <li className="people-row">
    <div className="reader-row">
      <div className="people-line">
        <strong className={entry.side === 'pro' ? 'reader-pro' : 'reader-con'}>{entry.side === 'pro' ? t('赞同') : t('反对')}</strong>
        {entry.current && <span className="people-author">{t('最新表态')}</span>}
        {entry.points !== undefined && <span>{t('投入 {0} 点', entry.points)}</span>}
      </div>
      <time className="reader-note" dateTime={entry.createdAt}>{discussionDate(entry.createdAt)}</time>
    </div>
    {entry.reason && <Excerpt reply={entry.reason} />}
    {loggedIn && <div className="people-line people-links"><Link to={graphPath(entry.sourceId)}>{t('在消息图中核对 →')}</Link></div>}
  </li>;
}

function Excerpt({ reply }: { reply: DiscussionResponse }) {
  return <div className="people-response">
    <div className="people-line reader-note">
      {reply.invitation ? <InvitationReply invitation={reply.invitation} /> : discussionLinks[reply.relation]}
      <time dateTime={reply.createdAt}>{discussionDate(reply.createdAt)}</time>
    </div>
    <Link to={discussionPath(reply.id)} state={{ fromDiscussion: true }}>{reply.excerpt}</Link>
  </div>;
}

function ParticipantRow({ row, owner, messageId, select }: {
  row: DiscussionPerson; owner?: string; messageId: string; select: SelectPerson;
}) {
  const t = useTranslation();
  const { person, author, response, stance, policy, invitation } = row;
  const me = person.id === owner;
  return <li className="people-row">
    <div className="reader-row">
      <div className="people-line">
        <Person person={person} />
        {me && <span className="reader-note">{t('我')}</span>}
        {author && <span className="people-author">{t('原作者')}</span>}
      </div>
      {stance && <Statement stance={stance} person={person} select={select} />}
    </div>
    {response && <Excerpt reply={response} />}
    <div className="people-line people-links">
      {response && <button type="button" onClick={() => select(person)}>{t('看{0}全部回应', me ? t('我的') : t('此人的'))}</button>}
      {!me && owner && <Link to={perspectivePath(person.id, messageId)}>{t('以此人视角看图')}</Link>}
      {!me && !invitation && <div className="people-line people-contact">
        {policy.accepting && <Link to={invitePath(messageId, person.id)}>{t('请此人回应')}</Link>}
        <ContactTerms policy={policy} />
      </div>}
    </div>
    {invitation && <>
      <div className="people-line people-links">
        <Link to={invitationPath(invitation.id)}>{t('查看已有邀答')}</Link>
        <Status row={invitation} />
        <ItemProgress row={invitation} />
        <Money row={invitation} />
        {invitation.requirement === 'evidence' && <span>{t('需提交依据')}</span>}
      </div>
      <InvitedFragment text={invitation.fragment} />
    </>}
  </li>;
}

function MyInvitation({ row, owner }: { row: InvitationView; owner: string }) {
  const t = useTranslation();
  const recipient = row.invitee.id === owner;
  const role = recipient ? t('我收到的') : row.inviter.id === owner ? t('我发起的') : row.myContribution ? t('我参与出资的') : t('我支持的');
  const task = invitationTask(row, owner);
  return <li className="people-invitation">
    <div className="reader-row"><strong>{role}</strong>
      {task && <Link className="invite-link" to={invitationPath(row.id)}>{systemLabel(invitationTaskLabels[task.action])} →</Link>}
    </div>
    <InvitationCard row={row} compact />
  </li>;
}

function DiscussionMute({ id, initial, reload }: { id: string; initial: boolean; reload: () => void }) {
  const t = useTranslation();
  const [muted, setMuted] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useErrorNotice();
  const sending = useRef(false);
  const hint = useId();
  useEffect(() => {
    // The inbox can also change this preference. Only re-read this account's view.
    const changed = () => { if (!sending.current && !document.hidden) reload(); };
    const storage = (event: StorageEvent) => { if (event.key === NOTIFICATIONS_STORAGE_KEY) changed(); };
    window.addEventListener(NOTIFICATIONS_CHANGED, changed);
    window.addEventListener('storage', storage);
    return () => {
      window.removeEventListener(NOTIFICATIONS_CHANGED, changed);
      window.removeEventListener('storage', storage);
    };
  }, [reload]);

  async function toggle() {
    if (sending.current) return;
    sending.current = true;
    setSaving(true);
    setError('');
    try {
      await api.muteNotifications(id, !muted);
      setMuted(!muted);
      refreshNotifications();
    } catch (error) {
      setError(failure(error));
    } finally {
      sending.current = false;
      setSaving(false);
    }
  }

  return <div className="people-mute">
    <div className="people-line">
      <span aria-live="polite">{muted ? t('本讨论已单独静音') : t('本讨论未单独静音')}</span>
      <button type="button" disabled={saving} aria-describedby={hint} onClick={() => void toggle()}>
        {saving ? t('正在保存…') : muted ? t('恢复此讨论通知') : t('静音此讨论')}
      </button>
    </div>
    <p id={hint} className="reader-note">{t('静音免费，仅影响你收到的普通互动和邀答提醒。公开关注不变，资金通知照常，邀答期限继续计算。')}</p>
    {error && <p role="alert">{error}</p>}
  </div>;
}

function PreviousDecision({ earlier, revision }: { earlier: EarlierStance; revision: number }) {
  const t = useTranslation();
  return <details className="people-earlier">
    <summary>{t('我在第 {0} 版表过态 · {1}', earlier.revision, earlier.side === 'pro' ? t('赞同') : t('反对'))}</summary>
    <div className="reader-row reader-note">
      <span>{t('当时的原文 · 第 {0} 版', earlier.revision)}</span>
      <time dateTime={earlier.createdAt}>{t('{0} 表态', discussionDate(earlier.createdAt))}</time>
    </div>
    <blockquote tabIndex={0} aria-label={t('当时的原文')}>{earlier.content}</blockquote>
    <p className="reader-note">{t('这次表态只计入第 {0} 版。现在是第 {1} 版，你可以重新判断。', earlier.revision, revision)}</p>
    <Link className="invite-link" to={graphPath(earlier.sourceId)}>{t('在消息图中核对当时的表态 →')}</Link>
  </details>;
}

function Mine({ page, owner, stance, earlier, select, muted, reload }: {
  page: DiscussionPage; owner: string; stance?: PublicStance; earlier?: EarlierStance; select: SelectPerson; muted: boolean; reload: () => void;
}) {
  const t = useTranslation();
  return <div className="people-mine">
    <div className="people-line">
      {page.message.author.id === owner && <span className="people-author">{t('我是原作者')}</span>}
      <span>{page.followState === 'direct' ? t('我已关注') : page.followState === 'inherited' ? t('随上级关注') : t('未关注')}</span>
      {stance ? <Statement stance={stance} person={{ id: owner, username: t('我') }} select={select} /> : <span>{t('我对本版全文暂无公开表态')}</span>}
    </div>
    {earlier && <PreviousDecision earlier={earlier} revision={page.message.revision} />}
    <div className="people-line">
      <button type="button" className="invite-link" onClick={() => select({ id: owner, username: t('我') })}>{t('查看我的直接回应 →')}</button>
      <Link className="invite-link" to="/invitations?box=todo">{t('全部待我处理的邀答 →')}</Link>
    </div>
    <DiscussionMute id={page.message.id} initial={muted} reload={reload} />
  </div>;
}

export default function DiscussionPeople({ page, owner, initial, close, refresh }: {
  page: DiscussionPage; owner?: string; initial?: Participant; close: () => void; refresh: () => void;
}) {
  const t = useTranslation();
  const [params] = useSearchParams();
  const target = params.get('people');
  const [section, setSection] = useState<Section>(() => {
    if (target === 'mine' && owner || target === 'invitations') return target;
    return target && Object.hasOwn(filters, target) ? target as Filter : 'all';
  });
  const linked = !initial && (target === 'history' || target === 'replies') && params.get('person');
  const changed = !!linked && params.get('revision') !== String(page.message.revision);
  const [person, setPerson] = useState<Participant | undefined>(() =>
    linked && !changed ? { id: linked, username: '' } : initial);
  const [detail, setDetail] = useState<Detail>(linked && target === 'history' ? 'history' : 'replies');
  const [pages, setPages] = useState<string[]>([]);
  const [replyPages, setReplyPages] = useState<string[]>([]);
  const panel = useRef<HTMLElement>(null);
  const { id, revision } = page.message;
  const current = person ? detail : section;
  const history = person ? replyPages : pages;
  const setHistory = person ? setReplyPages : setPages;
  const cursor = history.at(-1);
  const request = usePage(JSON.stringify([id, revision, owner, current, person?.id, cursor]), signal =>
    api.getDiscussionPeople({ id, revision, section: current, person: person?.id, cursor }, signal), page);
  const { data, error } = request;
  const goTop = () => {
    const node = panel.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    if (node.getBoundingClientRect().top < 50) node.scrollIntoView?.({ block: 'start' });
  };
  function switchTo(next: Section) {
    setSection(next); setPages([]); setPerson(undefined); setReplyPages([]);
  }
  function select(value?: Participant, mode: Detail = 'replies') {
    setDetail(mode); setPerson(value); setReplyPages([]); goTop();
  }
  const identity = data?.kind === 'history' || data?.kind === 'replies' ? data.person : person;
  const people = section !== 'invitations' && section !== 'mine';
  return <section className="people-panel" ref={panel} tabIndex={-1} aria-label={t('本版参与者')}>
    <div className="reader-row">
      <h2>{identity ? <>{owner === identity.id ? t('我的') : identity.username && <><Person person={identity} />{t('的')}</>}
          {detail === 'history' ? t('表态记录') : t('直接回应')}</> : t('参与者')}
        <span className="reader-note">{t('第 {0} 版', revision)}</span>
      </h2>
      <button type="button" className="reader-quiet" onClick={close}>{t('收起')}</button>
    </div>
    {changed && <p role="status" className="reader-note">{t('链接中的记录对应旧版原文。这里显示新版的参与记录。')}</p>}
    {person ? <div className="people-line people-links">
      <button type="button" onClick={() => select()}>{t('← 返回{0}', section === 'mine' ? t('我的参与') : t('参与者'))}</button>
      {!!data?.items.length && <CopyPublicLink path={participantPath(id, revision, person.id, detail)}
        label={detail === 'history' ? t('复制公开表态链接') : t('复制公开回应链接')} />}
    </div> : <>
      <div className="invite-tabs" role="group" aria-label={t('参与记录')}>
        <button type="button" aria-pressed={people} onClick={() => switchTo('all')}>{t('发言与表态')}</button>
        <button type="button" aria-pressed={section === 'invitations'} onClick={() => switchTo('invitations')}>{t('邀答')}</button>
        {owner && <button type="button" aria-pressed={section === 'mine'} onClick={() => switchTo('mine')}>{t('与我有关')}</button>}
      </div>
      {people ? <>
        <div className="people-line people-filters" role="group" aria-label={t('按参与方式筛选')}>
          {(Object.keys(filters) as Filter[]).map(key => <button type="button" key={key} aria-pressed={section === key}
            onClick={() => switchTo(key)}>{filters[key]}</button>)}
        </div>
        <p className="reader-note">{t('每人列出最近的直接回应和对整条原文的最新表态。发言时的自动投入不算表态。邀答的发布费用另计，发出前可核对。')}</p>
      </> : section === 'invitations' ?
        <p className="reader-note">{t('被邀请不代表对方已读或承诺回应。点开详情可查看出资人、约定和履约记录。')}</p>
        : <p className="reader-note">{t('按你的登录账号汇总关注、表态和邀答。公开名单不列出关注者。')}</p>}
    </>}
    <div aria-busy={!data && !error}>
      {error ? <div role="alert">{error} <button type="button" className="reader-quiet"
        onClick={() => { setHistory([]); refresh(); request.reload(); }}>{t('刷新讨论')}</button></div> :
        !data ? <p role="status" className="reader-note">{t('正在读取参与记录…')}</p> : <>
          {data.kind === 'mine' && owner && <Mine page={page} owner={owner} stance={data.stance} select={select}
            muted={data.muted} earlier={data.earlier} reload={request.reload} />}
          {!data.items.length ? <p className="reader-note people-empty">
            {cursor || data.nextCursor ? t('这一页没有可见记录。') : empty[current]}
          </p> : <ul className="people-list">
            {data.kind === 'people' ? data.items.map(row =>
              <ParticipantRow key={row.person.id} row={row} owner={owner} messageId={id} select={select} />)
              : data.kind === 'history' ? data.items.map(entry =>
                <StatementRow entry={entry} loggedIn={!!owner} key={entry.sourceId} />)
              : data.kind === 'replies' ? data.items.map(reply => <li className="people-row" key={reply.relationId}>
                <Excerpt reply={reply} /></li>)
                : data.items.map(row => data.kind === 'mine' && owner ? <MyInvitation key={row.id} row={row} owner={owner} /> :
                  <li key={row.id}><InvitationCard row={row} compact /></li>)}
          </ul>}
        </>}
    </div>
    <nav className="reader-row" aria-label={t('参与者翻页')}>
      {!!history.length && <button type="button" className="reader-quiet"
        onClick={() => { setHistory(history.slice(0, -1)); goTop(); }}>{t('← 上一页')}</button>}
      {data?.nextCursor && <button type="button" className="reader-quiet"
        onClick={() => { setHistory([...history, data.nextCursor!]); goTop(); }}>{t('下一页 →')}</button>}
      {!!data?.items.length && <button type="button" className="reader-quiet" onClick={close}>{t('收起参与者')}</button>}
    </nav>
  </section>;
}

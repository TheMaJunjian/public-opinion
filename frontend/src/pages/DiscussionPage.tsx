import { lazy, Suspense, useContext, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { discussionFilters, type DiscussionFilter, type DiscussionMatch, type DiscussionResponse, type FeedPreview } from '@gonglun/core';
import { useAuth } from '../context/AuthContext';
import { ReaderGraphContext } from '../context/ReaderGraphContext';
import { registerReplyReader, type ReplyNotice } from '../data/notifications';
import { discussionDate, discussionLinks, discussionPath } from '../utils/discussionRoutes';
import GraphLink from './discussion/GraphLink';
import DiscussionComposer from './discussion/DiscussionComposer';
import DiscussionText, { discussionText, jumpTo, MatchedText, useReadingLength } from './discussion/DiscussionText';
import DiscussionFollow from './discussion/DiscussionFollow';
import DraftReminder from './discussion/DraftReminder';
import PublicationNotice from './discussion/PublicationNotice';
import ParticipationPanel from './discussion/ParticipationPanel';
import { useDiscussion } from './discussion/useDiscussion';
import '../theme/reader.css';

const ExampleDiscussion = lazy(() => import('./discussion/ExampleDiscussion'));
const DiscussionShare = lazy(() => import('./discussion/DiscussionShare'));
const NotificationArrival = lazy(() => import('./discussion/NotificationArrival'));

function Byline({ message, label, match }: { message: FeedPreview; label: string; match?: DiscussionMatch }) {
  return <div className="reader-byline">
    <strong><MatchedText text={message.author.username} match={match?.field === 'author' ? match : undefined} /></strong>
    <span>{label}</span>
    <time dateTime={message.createdAt}>{discussionDate(message.createdAt)}</time>
  </div>;
}

function Response({ row }: { row: DiscussionResponse }) {
  return <article className="discussion-response" data-kind={row.relation}>
    <Byline message={row} label={discussionLinks[row.relation]} />
    <p>{row.excerpt}{row.excerpt.length >= 420 && '…'}</p>
    <div className="reader-response-links">
      <Link to={discussionPath(row.id)} state={{ fromDiscussion: true }}>查看原文与回复 →</Link>
      {row.hasCorrections && <span>有更正记录</span>}
    </div>
  </article>;
}

const filterLabels: Record<DiscussionFilter, string> = {
  all: '全部', agree: '支持理由', disagree: '反对理由', evidence: '引用与批注', recap: '发起人小结',
};

function Topic({ id }: { id: string }) {
  const { page, loading, error, load, filter, switching } = useDiscussion(id);
  const { state, key } = useLocation();
  const { user } = useAuth();
  // History state survives a reload. An old receipt is not a new payment.
  const [receipt, setReceipt] = useState(user && state?.visit === performance.timeOrigin && state.publishedBy === user.id &&
    typeof state.published === 'string' ? state.published : '');
  const [notice, setNotice] = useState('');
  const [localFilter, setLocalFilter] = useState<DiscussionFilter>('all');
  const trip = useContext(ReaderGraphContext);
  useLayoutEffect(() => {
    if (trip?.receipt === undefined) return;
    setReceipt(''); setNotice(trip.receipt ?? '');
    if (trip.receipt) setLocalFilter('all');
    trip.receipt = undefined;
  }, [trip]);
  function sent(_id: string, receipt: string) {
    setReceipt('');
    setNotice(receipt);
    setLocalFilter('all');
    void load(false, 'all');
  }
  const message = page?.message;
  const article = message && discussionText(message.content, message.author.username, message.kind);
  const original = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const match: DiscussionMatch | undefined = message && state?.fromSearch &&
    state.searchMatch?.id === message.id && state.searchMatch.revision === message.revision ? state.searchMatch : undefined;
  const located = useRef(false);
  function locateMatch() {
    const target = original.current?.querySelector<HTMLElement>('mark.reader-match');
    if (!target?.isConnected) return;
    target.focus({ preventScroll: true });
    const { top, bottom } = target.getBoundingClientRect();
    if (top < 80 || bottom > window.innerHeight - 48) target.scrollIntoView?.({ block: 'center' });
    located.current = true;
  }
  // Locate once on arrival. Returning from the graph or reloading the replies
  // must keep the reader at their editor, even for a match deep in a long post.
  useLayoutEffect(() => {
    if (!match || located.current) return;
    const frame = requestAnimationFrame(locateMatch);
    return () => cancelAnimationFrame(frame);
  }, [match]);
  const participation = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!trip || !message || (!trip.trigger && !trip.focusEditor)) return;
    const frame = requestAnimationFrame(() => {
      const target = trip.focusEditor || !trip.trigger?.isConnected ? participation.current : trip.trigger;
      if (!target?.isConnected) return;
      target.focus({ preventScroll: true });
      if (trip.focusEditor) {
        const { top, bottom } = target.getBoundingClientRect();
        if (top > window.innerHeight - 100 || bottom < 100) target.scrollIntoView?.({ block: 'start' });
      }
      trip.trigger = undefined; trip.focusEditor = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [trip, message?.id]);
  const [arrival, setArrival] = useState<{ notice?: ReplyNotice; attempt: number }>({ notice: state?.readerNotice, attempt: 0 });
  useLayoutEffect(() => registerReplyReader(key, notice => {
    setArrival(last => ({ notice, attempt: last.attempt + 1 }));
    void load();
    requestAnimationFrame(() => { if (original.current?.isConnected) jumpTo(original.current); });
  }), [key, load]);
  const replies = useRef<HTMLElement>(null);
  const { paragraph, long } = useReadingLength(article?.body);
  const invite = !loading && !error && page?.publiclyReadable && user?.id === message?.author.id ? article?.title : undefined;
  const responses = page?.responses ?? [];
  const recap = page?.latestRecap;
  // A complete timeline can be filtered instantly. With partial data, only
  // the server can know whether older reasons or recaps match.
  const complete = !switching && filter === 'all' && !page?.nextCursor;
  const hasFilters = !complete || responses.some(row => row.relation !== 'reply');
  const activeFilter = complete && hasFilters ? localFilter : filter;
  const visible = switching ? [] : !complete || activeFilter === 'all' ? responses
    : responses.filter(row => activeFilter === 'evidence' ? ['reference', 'annotation'].includes(row.relation) : row.relation === activeFilter);
  function chooseFilter(next: DiscussionFilter) {
    if (complete) { setLocalFilter(next); return; }
    setLocalFilter('all');
    void load(false, next);
  }
  return <>
    {user && <PublicationNotice owner={user.id} current={id} onSent={sent} />}
    {user && arrival.notice && <Suspense><NotificationArrival key={arrival.attempt} owner={user.id} notice={arrival.notice}
      page={loading || error ? undefined : page} original={original} /></Suspense>}
    {receipt && <div className="reader-success reader-publication">
      <div className="reader-row">
        <span role="status">{receipt}</span>
        <button type="button" className="reader-quiet" aria-label="关闭发布提示" onClick={() => setReceipt('')}>关闭</button>
      </div>
      <div className="reader-row">
        {invite && <Suspense><DiscussionShare id={id} title={invite} primary /></Suspense>}
        <Link to="/?feed=mine">查看我的发言 →</Link>
      </div>
    </div>}
    {error && <div role="alert" className="reader-card reader-alert">
      <p>{error}</p>
      <button type="button" className="reader-quiet" onClick={() => void load()}>重新加载</button>
      <GraphLink id={id} primary>打开消息图</GraphLink>
    </div>}
    {!page && loading && <p className="reader-card" role="status">正在读取原文和回应…</p>}
    {page && message && article && <div className="discussion-grid">
      <article className="discussion-original reader-card" ref={original} tabIndex={-1}>
        {page.inReplyTo?.message.excerpt && <Link className="reader-parent" state={{ fromDiscussion: true }}
          to={discussionPath(page.inReplyTo.message.id)}>
          <strong>查看上文 · {page.inReplyTo.message.author.username}</strong>
          <span>{page.inReplyTo.message.excerpt}</span>
        </Link>}
        <div className="reader-original-header">
          <Byline message={message} label={page.inReplyTo ? discussionLinks[page.inReplyTo.relation] : message.kind} match={match} />
          <GraphLink id={id} primary>打开消息图</GraphLink>
        </div>
        <DiscussionText {...article} paragraph={paragraph} match={match}>
          {long && <div className={match ? 'reader-match-tools' : undefined}>
            {match && <>
              <button type="button" className="reader-quiet" onClick={() => navigate(-1)}>← 搜索结果</button>
              <button type="button" className="reader-quiet" onClick={locateMatch}>定位匹配处</button>
            </>}
            <button type="button" className="reader-quiet reader-jump" onClick={() => jumpTo(replies.current)}>
              跳到回应 <span aria-hidden="true">↓</span>
            </button>
          </div>}
        </DiscussionText>
        {message.hasCorrections && <p className="reader-correction">这里展示第 {message.revision} 版原文，有更正记录。<GraphLink id={id}>查看版本对照</GraphLink></p>}
        {recap && <Link className="reader-recap" to={discussionPath(recap.id)} state={{ fromDiscussion: true }}>
          <span className="reader-row"><strong>发起人小结</strong><time dateTime={recap.createdAt}>{discussionDate(recap.createdAt)}</time></span>
          <span className="reader-recap-content">{recap.excerpt}</span>
          <span>查看小结与回应 →</span>
        </Link>}
        <DiscussionFollow key={message.revision} target={message} terms={page.terms} state={page.followState}
          reduction={page.feedReduction} refresh={() => void load()}>
          {page.publiclyReadable === false ? <span>这条发言暂不对访客开放</span>
            : <Suspense><DiscussionShare id={id} title={receipt ? undefined : invite} /></Suspense>}
        </DiscussionFollow>
      </article>
      <aside className="discussion-aside"><ParticipationPanel page={page} /></aside>
      <div ref={participation} tabIndex={-1} className="reader-card discussion-body-area">
        <DiscussionComposer key={message.revision} target={message} terms={page.terms} stance={page.stance}
          holdConfirmation={loading || !!error} hasNotice={!!notice || !!receipt}
          onSent={sent} onStart={() => { setReceipt(''); setNotice(''); }}
          onOriginalChanged={() => { setNotice('原文已更新。请核对新版原文和草稿后重新预览。'); void load(); }} />
        {notice && <p role="status" className="reader-success">{notice}</p>}
        <section aria-label="回应" aria-busy={loading} ref={replies} tabIndex={-1}>
          <div className="reader-row discussion-replies-heading"><h2>回应{visible.length > 0 && <span> {visible.length}{page.nextCursor && '+'}</span>}</h2>
            {long && <button type="button" className="reader-quiet reader-jump" onClick={() => jumpTo(original.current)}>
              回到原文 <span aria-hidden="true">↑</span>
            </button>}
            <button type="button" className="reader-quiet" disabled={loading} onClick={() => void load()}>{loading ? '更新中…' : '刷新讨论'}</button>
          </div>
          {hasFilters && <div className="reader-filters" role="group" aria-label="筛选本版原文的全部回应">
            {discussionFilters.map(key =>
              <button key={key} type="button" aria-label={filterLabels[key]} aria-pressed={key === activeFilter} onClick={() => chooseFilter(key)}>
                {key === 'recap' ? <><span className="reader-recap-author">发起人</span>小结</> : filterLabels[key]}
              </button>)}
          </div>}
          {switching && loading && <p className="reader-note reader-empty" role="status">正在查找{filterLabels[filter]}…</p>}
          {!switching && !visible.length && <p className="reader-note reader-empty">{page.nextCursor ? '本页没有可展示的回应，可继续加载。'
            : activeFilter !== 'all' ? `这篇原文还没有可见的${filterLabels[activeFilter]}。` : '还没有直接回应。你可以写下第一条理由。'}</p>}
          {visible.map(row => <Response key={row.relationId} row={row} />)}
          {!switching && page.nextCursor && <button className="reader-more" type="button" disabled={loading} onClick={() => void load(true)}>加载更多回应</button>}
          <p className="reader-note reader-scope">此处显示对本版原文的直接回应。片段引用、其他版本和完整关系请到工作台查看。</p>
        </section>
      </div>
    </div>}
  </>;
}

export default function DiscussionPage() {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { state } = useLocation();
  const id = params.get('msg')?.trim();
  function created(messageId: string, receipt: string) {
    navigate(discussionPath(messageId), { replace: true, state: {
      fromFeed: !!state?.fromFeed, publishedBy: user?.id, published: receipt, visit: performance.timeOrigin,
    } });
  }
  return <section className="reader discussion-page" aria-label="讨论详情">
    <nav aria-label="讨论导航" className="reader-row reader-navigation">
      {state?.fromFeed || state?.fromSearch || state?.fromDiscussion || state?.fromDraft ? <button type="button" onClick={() => navigate(-1)}>
        ← {state?.fromSearch ? '返回搜索结果' : state?.fromDraft ? '返回草稿' : state?.fromDiscussion ? '返回上一条' : '返回讨论列表'}</button> : <Link to="/">← 讨论首页</Link>}
      {id && <Link to="/discussion?new=1" state={{ fromDiscussion: true }}>＋ 发起讨论</Link>}
    </nav>
    {user && !loading && !id && <PublicationNotice key={'receipt:' + user.id} owner={user.id} />}
    {user && !loading && <DraftReminder key={'reminder:' + user.id} owner={user.id} />}
    {loading ? <p role="status">正在确认会话…</p> : id ? <Topic key={JSON.stringify([user?.id, id])} id={id} />
      : params.get('example') === '1' ? <Suspense fallback={<p role="status">正在打开互动示例…</p>}><ExampleDiscussion /></Suspense>
      : params.get('new') === '1' ? <DiscussionComposer key={user?.id ?? 'guest'} onSent={created} />
      : <div className="reader-card"><h1>缺少讨论地址</h1><Link to="/">查看公开讨论</Link></div>}
  </section>;
}

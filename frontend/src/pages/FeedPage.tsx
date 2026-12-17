import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { discussionParts, type FeedItem, type FeedMode, type FeedPage as FeedResult, type FeedPreview } from '@gonglun/core';
import { api } from '../api';
import AboutLink from '../components/AboutLink';
import ReducedDiscussions from './ReducedDiscussions';
import DraftShelf from './discussion/DraftShelf';
import PublicationNotice from './discussion/PublicationNotice';
import DraftReminder from './discussion/DraftReminder';
import { discussionPath, discussionLinks, graphPath, invitePath, peoplePath, personPath } from '../utils/discussionRoutes';
import InvitationReply from './discussion/InvitationReply';
import { startEntryTiming } from '../utils/entryTiming';
import '../theme/reader.css';
import '../theme/feed.css';

const tabs: Array<{ mode: FeedMode; label: string }> = [
  { mode: 'recommended', label: '推荐' }, { mode: 'following', label: '关注' }, { mode: 'latest', label: '最新' },
  { mode: 'mine', label: '我的发言' },
];
const ownSubject = (mode: FeedMode) => mode === 'following' || mode === 'mine';

function checkWriter(page: FeedResult, owner: string | undefined) {
  // Another tab can replace the session cookie while this page is retained.
  if (!owner || page.mode !== 'mine' || page.items.some(item => item.author.id !== owner)) {
    throw Object.assign(new Error('登录账号已变更，请重新打开首页。'), { status: 401 });
  }
}

/** Retain individual IDs and cursors for refreshing and ranking. Group only for reading. */
function discussionCards(items: FeedItem[], mode: FeedMode) {
  const visible = new Map(items.filter(item => item.excerpt).map(item => [item.id, item]));
  const grouped = new Map<string, { message: FeedPreview; lead: FeedItem; replies: FeedItem[] }>();
  for (const item of visible.values()) {
    let root: FeedPreview = item;
    const visited = new Set([item.id]);
    // Authored and followed replies are subjects of their own updates.
    // Keep their links and show the parent only as context on those tabs.
    while (!ownSubject(mode) && visited.size <= 12) {
      const parent = visible.get(root.id)?.inReplyTo?.message;
      if (!parent?.excerpt) break;
      if (visited.has(parent.id)) { root = item; break; }
      visited.add(parent.id);
      root = visible.get(parent.id) ?? parent;
    }
    const group = grouped.get(root.id) ?? { message: root, lead: item, replies: [] };
    if (root.id !== item.id) group.replies.push(item);
    grouped.set(root.id, group);
  }
  for (const group of grouped.values()) {
    // Contrast two reasons only if both were explicitly attached to this exact
    // subject. A vote on a nested reply is not a vote on its parent.
    const direct = (relation: 'agree' | 'disagree') => group.replies.find(reply =>
      reply.inReplyTo?.message.id === group.message.id && reply.inReplyTo.relation === relation);
    const pro = direct('agree'), con = direct('disagree');
    if (pro && con) group.replies = [pro, con, ...group.replies.filter(reply => reply !== pro && reply !== con)];
  }
  return [...grouped.values()];
}
const shortDate = new Intl.DateTimeFormat('zh-CN', { month:'short', day:'numeric' });
const date = (value: string) => {
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? '' : shortDate.format(parsed);
};

const Preview = memo(function Preview({ item, update = false, parent, root, mine }: {
  item: FeedPreview; update?: boolean; parent?: FeedItem['inReplyTo']; root?: string; mine?: boolean;
}) {
  // Final server-side moderation can redact content between candidate selection and delivery.
  if (!item.excerpt) return null;
  // Earlier previews flattened all whitespace. Never guess a heading from
  // punctuation or recover it by downloading the full message on the homepage.
  const { title, body } = discussionParts(item.excerpt, item.kind);
  return <div className={update ? 'feed-update' : 'feed-preview'} data-kind={parent?.relation}>
    <div className="feed-meta">
      {parent?.invitation ? <InvitationReply invitation={parent.invitation} /> :
        <span>{parent ? discussionLinks[parent.relation] : item.kind}</span>}
      {item.author && <Link to={personPath(item.author.id)}>{item.author.username}</Link>}
      {item.invitations && <Link to={invitePath(item.id)}>邀请 {item.invitations.total} 人 · 回应 {item.invitations.answered} 人</Link>}
      {!mine && parent && parent.message.id !== root && <Link to={discussionPath(parent.message.id)} state={{ fromFeed: true }}>
        针对 {parent.message.author.username} 的回应</Link>}
      <time dateTime={item.createdAt}>{date(item.createdAt)}</time>
    </div>
    {mine && parent?.message.excerpt && <Link className="feed-context" to={discussionPath(parent.message.id)} state={{ fromFeed: true }}>
      <strong>上文 · {parent.message.author.username}</strong><span>{parent.message.excerpt}</span>
    </Link>}
    <Link className="feed-content" to={discussionPath(item.id)} state={{ fromFeed: true }} data-heading={!!title}>
      {!update && title && body ? <><strong>{title}</strong><span>{body}</span></> : item.excerpt}
    </Link>
    {!update && item.stance && <div className="feed-participation" aria-label="原文立场">
      <span className="reader-pro">支持 {item.stance.pro.people} 人 · {item.stance.pro.points} 点</span>
      <span className="reader-con">反对 {item.stance.con.people} 人 · {item.stance.con.points} 点</span>
      <span>{item.stance.status === 'settled' ? '本轮已结算' : item.stance.status === 'frozen' ? '本轮已冻结' : '尚未结算'}</span>
      <Link to={peoplePath(item.id)} state={{ fromFeed: true }}>查看参与者 →</Link>
    </div>}
    {item.hasCorrections && <p className="feed-correction">原文摘要 · 此消息有更正记录，进入讨论查看版本</p>}
  </div>;
});

/** Discovery has no dependency on the workbench, its catalog worker or graph model. */
export default function FeedPage({ guest = false, owner }: { guest?: boolean; owner?: string }) {
  const [params, setParams] = useSearchParams();
  const selected = params.get('feed');
  const mode: FeedMode = guest ? 'latest' : tabs.find(tab => tab.mode === selected)?.mode ?? 'recommended';
  const mine = mode === 'mine';
  const [items, setItems] = useState<FeedItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [revision, setRevision] = useState(0);
  const [hidden, setHidden] = useState<FeedPreview | null>(null);
  const [reducedVersion, setReducedVersion] = useState(0);
  const [feedbackError, setFeedbackError] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const [changes, setChanges] = useState('');
  const [movements, setMovements] = useState<Record<string, number>>({});
  const root = useRef<HTMLElement | null>(null);
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const currentItems = useRef(items); currentItems.current = items;
  const pointerDown = useRef(false);
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const readyTiming = useRef<(() => void) | null>(null);
  const busy = useRef(false);
  const actualMode = useRef(mode);
  const pollDelay = useRef(15_000);
  const schedulePoll = useRef<() => void>(()=>{});

  async function load(next?: string, live = false) {
    if (busy.current) return;
    busy.current = true;
    const controller = new AbortController(); request.current = controller;
    const current = generation.current;
    if (live) setUpdating(true);
    else { setLoading(true); setError(''); setExpired(false); }
    const finishRequest = startEntryTiming('feed-request');
    try {
      let page;
      // A refresh retries the selected tab; only pagination stays on a fallback batch.
      const previous = currentItems.current;
      const retain = live ? previous.slice(0,400) : [];
      const versions = retain.length && previous.length <= 400 && actualMode.current === mode && retain.every(item=>item.version)
        ? retain.map(item=>item.version!) : undefined;
      try { page = guest ? await api.getPublicFeed(next, controller.signal) : live ? await api.getFeed(mode, undefined, controller.signal, {
        limit: Math.min(400, Math.max(20, previous.length)), retain: retain.map(item => item.id),
        ...(versions && {versions}),
      }) : await api.getFeed(actualMode.current, next, controller.signal); }
      catch (failure) {
        const status = (failure as { status?: number }).status;
        if (live || controller.signal.aborted || next || mode !== 'recommended' || status && status < 500) throw failure;
        page = await api.getFeed('latest', undefined, controller.signal);
      }
      if (mine) checkWriter(page, owner);
      if (live) {
        if (controller.signal.aborted || current !== generation.current || pointerDown.current || !root.current?.isConnected) return;
        if (versions && page.unchanged) {
          pollDelay.current = Math.min(60_000,pollDelay.current*2);
          setCursor(page.nextCursor);
          setError(''); setExpired(false);
          setChanges(old=>old.startsWith('暂时无法更新')?'':old);
          return;
        }
        if (page.order) {
          const cards = new Map([...retain,...page.items].map(item=>[item.id,item]));
          page = {...page,items:page.order.map(id=>{
            const item = cards.get(id);
            if (!item) throw new Error('推荐增量缺少卡片。');
            return item;
          })};
        }
        // The read endpoint is bounded, but a reader may already have loaded more
        // than one window. Follow its new cursor instead of truncating that list.
        const expected = currentItems.current.length;
        const refreshed = new Map(page.items.map(item => [item.id, item]));
        let nextCursor = page.nextCursor;
        while (nextCursor && refreshed.size < expected && !controller.signal.aborted && current === generation.current) {
          const nextPage = guest ? await api.getPublicFeed(nextCursor, controller.signal) : await api.getFeed(page.mode, nextCursor, controller.signal);
          if (mine) checkWriter(nextPage, owner);
          nextPage.items.forEach(item => refreshed.set(item.id, item));
          if (nextPage.nextCursor === nextCursor) throw new Error('更新分页没有前进，请重试');
          nextCursor = nextPage.nextCursor;
        }
        page = { ...page, items: [...refreshed.values()], nextCursor };
      }
      if (controller.signal.aborted || current !== generation.current) return;
      // Never move an action while a pointer is pressed. The next update retries.
      if (live && (pointerDown.current || !root.current?.isConnected)) return;
      if (live) {
        const cards = Array.from(root.current!.querySelectorAll<HTMLElement>('[data-feed-id]'));
        const focused = document.activeElement?.closest<HTMLElement>('[data-feed-id]');
        const inViewport = (card: HTMLElement) => { const bounds = card.getBoundingClientRect(); return bounds.bottom > 0 && bounds.top < window.innerHeight; };
        // At the top the navigation is the anchor. Following the first moved
        // card can otherwise scroll a whole screen without any user interaction.
        const visible = focused && root.current!.contains(focused) && inViewport(focused)
          ? focused : window.scrollY > 0 ? cards.find(inViewport) : undefined;
        if (visible) anchor.current = { id: visible.dataset.feedId!, top: visible.getBoundingClientRect().top };
        const positions = new Map(previous.map((item, index) => [item.id, index]));
        const moved: Record<string, number> = {};
        let added = 0;
        page.items.forEach((item, index) => {
          const before = positions.get(item.id);
          if (before === undefined) added++;
          else if (before !== index) moved[item.id] = before - index;
        });
        const kept = new Set(page.items.map(item=>item.id));
        const removed = previous.filter(item => !kept.has(item.id)).length;
        if (added || removed || Object.keys(moved).length) {
          setMovements(moved);
          setChanges(`${mode === 'recommended' ? '推荐' : '列表'}已更新：${added ? `${added} 条新内容，` : ''}${Object.keys(moved).length} 条位置变化${removed ? `，${removed} 条移出当前列表` : ''}。`);
        }
        setError(''); setExpired(false);
      }
      pollDelay.current = 15_000;
      actualMode.current = page.mode;
      setFallback(mode === 'recommended' && page.mode === 'latest');
      setItems(previous => next ? [...new Map([...previous, ...page.items].map(item => [item.id, item])).values()] : page.items);
      setCursor(page.nextCursor);
    } catch (failure) {
      if (controller.signal.aborted || current !== generation.current) return;
      if (mine && [401, 403].includes((failure as { status?: number }).status ?? 0)) {
        setItems([]); setCursor(null); setHidden(null); setChanges(''); setMovements({});
        setError(failure instanceof Error ? failure.message : '请登录后重试');
      } else if (live) {
        pollDelay.current=Math.min(60_000,pollDelay.current*2);
        setChanges('暂时无法更新排序，当前内容仍可操作。可以点击刷新重试。');
      }
      else {
        setExpired((failure as { code?: string }).code === 'FEED_EXPIRED');
        setError(failure instanceof Error ? failure.message : '内容加载失败，请重试');
      }
    } finally {
      finishRequest();
      if (!controller.signal.aborted && current === generation.current) {
        schedulePoll.current();
        busy.current = false; setLoading(false); setUpdating(false);
      }
    }
  }

  useEffect(() => {
    generation.current++; request.current?.abort(); busy.current = false;
    actualMode.current = mode; setFallback(false);
    setItems([]); setCursor(null); setHidden(null); setFeedbackError(''); setSaving(null);
    setChanges(''); setMovements({}); setUpdating(false); anchor.current = null;
    readyTiming.current = startEntryTiming('feed-ready');
    void load();
    return () => { generation.current++; request.current?.abort(); busy.current = false; };
  }, [mode, revision]);
  useLayoutEffect(() => {
    const previous = anchor.current; anchor.current = null;
    if (!previous || !root.current?.isConnected) return;
    const card = Array.from(root.current.querySelectorAll<HTMLElement>('[data-feed-id]')).find(card => card.dataset.feedId === previous.id);
    if (card) {
      const delta = card.getBoundingClientRect().top - previous.top;
      if (delta) window.scrollTo({ left: window.scrollX, top: window.scrollY + delta, behavior: 'instant' });
    }
  }, [items]);
  const liveLoad = useRef(() => {});
  const changedWhileAway = useRef(false);
  liveLoad.current = () => { if (!loading && !saving && !pointerDown.current && root.current?.isConnected && document.visibilityState !== 'hidden') void load(undefined, true); };
  useLayoutEffect(() => {
    if (!changedWhileAway.current) return;
    changedWhileAway.current = false;
    queueMicrotask(() => liveLoad.current());
  }, []);
  useEffect(() => {
    const update = () => liveLoad.current();
    const committed = () => {
      if (!root.current?.isConnected) changedWhileAway.current = true;
      else update();
    };
    let timer: number;
    const schedule = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== 'hidden') timer=window.setTimeout(()=>{
        schedule();
        update();
      },pollDelay.current);
    };
    schedulePoll.current=schedule;
    schedule();
    const visibility=()=>{schedule();update();};
    const release = () => { pointerDown.current = false; };
    window.addEventListener('focus', update);
    window.addEventListener('gonglun:reload', update);
    window.addEventListener('gonglun:committed', committed);
    window.addEventListener('gonglun:feed-preferences', committed);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      schedulePoll.current=()=>{};
      window.clearTimeout(timer);
      window.removeEventListener('focus', update);
      window.removeEventListener('gonglun:reload', update);
      window.removeEventListener('gonglun:committed', committed);
      window.removeEventListener('gonglun:feed-preferences', committed);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, []);
  useEffect(() => {
    if (loading || error) return;
    const frame = requestAnimationFrame(() => {
      if (!readyTiming.current) return;
      readyTiming.current(); readyTiming.current = null;
      window.dispatchEvent(new Event('gonglun:entry-ready'));
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, error]);

  const refresh = () => items.length ? void load(undefined, true) : setRevision(value => value + 1);
  function showChanges() {
    const list = root.current?.querySelector('.feed-list');
    const notice = root.current?.querySelector('.feed-live-notice');
    if (!list || !notice) return;
    // Leave room for the sticky inset and a gap, including when the notice wraps.
    const stack = root.current?.querySelector('.feed-live-stack');
    const space = (stack?.getBoundingClientRect().height || notice.getBoundingClientRect().height) + 8 + 16;
    const top = window.scrollY + list.getBoundingClientRect().top - space;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    window.scrollTo({ top: Math.max(0, top), behavior: reducedMotion ? 'instant' : 'smooth' });
  }
  async function hide(item: FeedPreview, undo = false, fromList = false) {
    const current = ++generation.current;
    request.current?.abort(); busy.current = false; setUpdating(false); setLoading(false);
    setSaving(item.id); setFeedbackError('');
    try {
      await api.setFeedHidden(item.id, !undo);
      if (current !== generation.current) return;
      if (!fromList) setReducedVersion(value => value + 1);
      if (undo) { setHidden(null); refresh(); }
      else {
        setItems(previous => previous.filter(value => value.id !== item.id && value.inReplyTo?.message.id !== item.id)
          .map(value => value.updates.some(row => row.id === item.id)
            ? { ...value, version: undefined, updates: value.updates.filter(row => row.id !== item.id) } : value));
        setHidden(item);
      }
      return true;
    } catch (failure) {
      if (current === generation.current) setFeedbackError(failure instanceof Error ? failure.message : '偏好保存失败，请重试');
    } finally { if (current === generation.current) setSaving(null); }
  }

  const cards = discussionCards(items, mode);
  const renderReply = (root: string) => (reply: FeedItem) =>
    <Preview key={reply.id} item={reply} update parent={reply.inReplyTo} root={root} />;
  return <section ref={root} className="feed-page reader" aria-label="讨论首页" onPointerDown={() => { pointerDown.current = true; }}>
    <header className="feed-header">
      <div>
        <h1>{guest ? <><span>让争论有结果，</span><span>让结论有依据。</span></> : mine ? '我发布的讨论与回应' : '值得继续的讨论'}</h1>
        <p className="feed-description">{guest ? '先看原文、理由和双方投入。登录后可公开发言或表态。'
          : mine ? '按发言时间排列，无需关注即可查看最近回应。' : '从原文读起，看看大家的理由和分歧。'}</p>
      </div>
      <div className="feed-actions">
        <Link className="reader-primary" to="/discussion?new=1" state={{ fromFeed: true }}><span aria-hidden="true">＋</span>发起讨论</Link>
        {guest ? <AboutLink>了解公论</AboutLink> :
          <Link to="/messages">进入消息工作台 <span aria-hidden="true">↗</span></Link>}
      </div>
    </header>
    {guest && <div className="feed-guest-options">
      <Link to="/discussion?example=1" state={{ fromFeed: true }}>体验一次表态</Link>
      <button type="button" onClick={() => window.dispatchEvent(new Event('open-export-viewer'))}>打开讨论或文件</button>
      {selected === 'mine' ? <Link to="/login" state={{ returnTo: '/?feed=mine' }}>登录查看我的发言</Link>
        : <Link to="/login">登录公论</Link>}
    </div>}
    {owner && <PublicationNotice key={'receipt:' + owner} owner={owner} feed />}
    <DraftShelf key={owner ?? 'guest'} owner={owner} items={items} />
    <div className="feed-navigation">
      {guest ? <h2>最新公开讨论</h2> : <nav className="feed-tabs" aria-label="内容范围">{tabs.map(tab => <Link key={tab.mode}
        to={tab.mode === 'recommended' ? '/' : `/?feed=${tab.mode}`} aria-current={mode === tab.mode ? 'page' : undefined}>{tab.label}</Link>)}</nav>}
      <div className="feed-tools">
        <Link to="/?search=1" state={{ fromFeed: true }} aria-label="搜索讨论" className="feed-search">
          <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="10.5" cy="10.5" r="7" /><path d="m16 16 5 5" />
          </svg><span>搜索<span>讨论</span></span>
        </Link>
        <button type="button" onClick={refresh} disabled={loading || updating || saving !== null}>{updating ? '更新中…' : '刷新'}</button>
      </div>
    </div>
    {mode === 'recommended' && <details className="feed-explanation"><summary>推荐如何选择内容</summary>
      <p>每条内容独立参与推荐，同一讨论的回复放在一起阅读。优先展示你关注和参与的近期讨论，再参考更新时间和已阅记录，并保留发现新内容的位置。</p>
      <p>关注分类默认包含子分类，范围按大家的支持与反对计算出的推荐归属确定；对某个子分类取消关注可排除该分支。个人分类选择保留在讨论中。</p>
      <p>浏览时每 15 秒检查一次更新，内容不变时逐步延长到 1 分钟。切回页面会立即检查，并保留正在阅读的卡片位置。</p>
      <p>推荐不代表赞同或真假判断。你可以隐藏某条讨论，或切换“最新”按时间浏览。浏览摘要不会自动确认已阅。</p>
    </details>}
    {mode === 'following' && <ReducedDiscussions key={reducedVersion} saving={saving !== null}
      restore={item => hide(item, true, true)} />}
    {mine && <details className="feed-explanation"><summary>这里有哪些发言？</summary>
      <p>这里汇集你公开发表的讨论、文字回应、理由和小结。每条发言最多预览两条其他人的近期直接回应，进入讨论可查看更多。</p>
      <p>未附文字的表态可在<Link to={owner ? personPath(owner) + '?section=stances' : '/login'}>「公开表态」</Link>查看。已减少展示的讨论可在<Link to="/?feed=following">「关注」</Link>中恢复。</p>
    </details>}
    <div className="feed-live-stack">
      {owner && <DraftReminder key={owner} owner={owner} feed />}
      {changes && <div className="feed-notice feed-live-notice" role="status">{changes}
        <button type="button" onClick={showChanges}>查看前列变化</button>
        <button type="button" onClick={() => { setChanges(''); setMovements({}); }}>收起提示</button></div>}
    </div>
    {hidden && <div className="feed-notice" role="status">已减少此讨论的展示。<button type="button" disabled={saving !== null} onClick={() => void hide(hidden, true)}>撤销</button></div>}
    {fallback && <p className="feed-notice" role="status">推荐暂未准备好，先为你展示最新讨论。</p>}
    {feedbackError && <p className="feed-error" role="alert">{feedbackError}</p>}
    {error && <div className="feed-error" role="alert"><p>{error}</p><button type="button" onClick={() => expired ? refresh() : void load(cursor ?? undefined)} disabled={loading}>{expired ? '刷新列表' : '重试'}</button>
      {mode === 'recommended' && <button type="button" onClick={() => setParams({ feed: 'latest' })}>查看最新内容</button>}</div>}
    <div className="feed-list" aria-busy={loading}>{cards.map(({ message: item, lead, replies }) => <article key={item.id} data-feed-id={item.id} className="feed-card" aria-label={`${item.author?.username ?? '与会者'}的${item.kind ?? '讨论'}`}>
      {!guest && (!mine || !!movements[lead.id]) && <div className="feed-reason"><span>{lead.reasons?.join(' · ')}</span>
        {!!movements[lead.id] && <span className="feed-rank-change" aria-label={`较上次${movements[lead.id]! > 0 ? '上升' : '下降'} ${Math.abs(movements[lead.id]!)} 位`}>{movements[lead.id]! > 0 ? '↑' : '↓'} {Math.abs(movements[lead.id]!)}</span>}</div>}
      <Preview item={item} mine={mine} parent={ownSubject(mode) ? lead.inReplyTo : undefined} />
      {replies.length > 0 && <div className="feed-updates">
        {replies.slice(0, 2).map(renderReply(item.id))}
        {replies.length > 2 && <details><summary>再看 {replies.length - 2} 条回应</summary>{replies.slice(2).map(renderReply(item.id))}</details>}
      </div>}
      {!!lead.updates?.length && <div className="feed-updates"><p>{mine ? '最近收到的回应' : '最近回应'}</p>{lead.updates.map(update =>
        <Preview key={update.id} item={update} update root={item.id}
          parent={update.relation ? { relation: update.relation, message: item } : undefined} />)}</div>}
      <footer><Link to={discussionPath(item.id)} state={{ fromFeed: true }}>进入讨论 <span aria-hidden="true">→</span></Link>
        {!guest && <><Link to={graphPath(item.id)}>打开消息图</Link>
          <button type="button" disabled={saving !== null} onClick={() => void hide(item)}>减少此讨论</button></>}</footer>
    </article>)}</div>
    {loading && <div role="status" className="feed-loading">{items.length ? '正在加载更多讨论…' : '正在为你准备讨论…'}
      {!items.length && <div className="feed-skeleton" aria-hidden="true"><span /><span /><span /></div>}</div>}
    {!loading && !error && !cards.length && cursor && <p className="reader-note">本页没有可展示的讨论，可以继续加载。</p>}
    {!loading && !error && !cards.length && !cursor && <div className="feed-empty"><h2>{mode === 'following' ? '这里会汇集你关注的讨论'
      : mine ? '还没有可展示的发言' : '暂时没有可展示的讨论'}</h2>
      <p>{mode === 'following' ? '打开讨论，选择「关注讨论」并确认费用，就能在这里查看近期回应。也可以在工作台关注整个分类。'
        : mine ? '发布讨论或文字回复后，可以在这里找到原文。起草和预览免费。' : '可以先写下想讨论的问题，或打开已有的讨论文件。'}</p>
      {mode !== 'latest' && <Link to="/?feed=latest">发现最新讨论</Link>}
      {!guest && <Link to="/discussion?example=1" state={{ fromFeed: true }}>查看互动示例</Link>}
      <Link to="/discussion?new=1" state={{ fromFeed: true }}>写下第一个问题</Link></div>}
    {!loading && !error && cursor && <button type="button" className="feed-more" disabled={updating || saving !== null} onClick={() => void load(cursor)}>加载更多</button>}
    {!loading && !error && items.length > 0 && !cursor && <p className="feed-end">{mode === 'latest' ? '已看到这次浏览的最新内容' : '已看完这批讨论'} · <button type="button" onClick={refresh}>刷新看看</button></p>}
  </section>;
}

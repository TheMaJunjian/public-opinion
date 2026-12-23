import { errorLabel, systemLabel } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { discussionParts, type DiscussionSearchField, type DiscussionSearchHit } from '@gonglun/core';
import { discussionDate, discussionLinks, discussionPath } from '../utils/discussionRoutes';
import { useDiscussionSearch } from './discussion/useDiscussionSearch';
import '../theme/reader.css';
import '../theme/discussion-search.css';

function Result({ item }: { item: DiscussionSearchHit }) {
  const t = useTranslation();
  const { match, id, revision, inReplyTo: parent } = item;
  const { field, start, end } = match;
  const { title, body } = discussionParts(item.excerpt, item.kind);
  const highlighted = <>{match.before}<mark className="reader-match">{match.text}</mark>{match.after}</>;
  return <article className="search-result reader-card">
    <Link className="search-hit" to={discussionPath(id)} state={{ fromSearch: true, searchMatch: { id, revision, field, start, end } }}>
      <span className="reader-byline">
        <strong>{field === 'author' ? highlighted : item.author.username}</strong>
        <span>{parent ? discussionLinks[parent.relation] : systemLabel(item.kind)}</span>
        <time dateTime={item.createdAt}>{discussionDate(item.createdAt)}</time>
      </span>
      {field === 'title' ? <h2>{highlighted}</h2> : title && (field !== 'body' || body) && <h2>{title}</h2>}
      {field === 'body' ? <p>{highlighted}</p> : body && <p className="search-excerpt">{body}</p>}
      {item.hasCorrections && <span className="reader-note">{t('有更正记录，进入讨论查看版本')}</span>}
    </Link>
    {parent?.message.excerpt && <Link className="search-parent" to={discussionPath(parent.message.id)} state={{ fromSearch: true }}>
      <strong>{t('上文 · {0}', parent.message.author.username)}</strong><span>{parent.message.excerpt}</span>
    </Link>}
  </article>;
}

type Anchor = { index: number; top: number; id: string; parent: boolean };
export default function DiscussionSearchPage() {
  const t = useTranslation();
  const { state } = useLocation();
  const navigate = useNavigate();
  const [field, setField] = useState<DiscussionSearchField>('text');
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const anchor = useRef<Anchor>();
  const { view, search, reset, run } = useDiscussionSearch(list);
  const priorStep = useRef<NonNullable<typeof view>['loading']>();
  const composing = useRef(false);
  const query = text.trim();
  function submit(scope = field) {
    if (!query || composing.current) return;
    anchor.current = undefined;
    setText(query);
    if (window.matchMedia?.('(pointer: coarse)').matches) input.current?.blur();
    search(query, scope);
  }
  function change(value: string) {
    anchor.current = undefined;
    setText(value);
    if (view) reset();
  }
  function clear() {
    change('');
    input.current?.focus();
  }
  function remember(event: MouseEvent<HTMLDivElement>) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as HTMLElement).closest('a');
    const article = link?.closest('article');
    if (!link || !article || !view) return;
    const index = [...event.currentTarget.children].indexOf(article);
    anchor.current = { index, id: view.items[index].id, parent: link.classList.contains('search-parent'),
      top: link.getBoundingClientRect().top };
  }
  // Preserve the clicked line across a permission check even if rows above it disappeared.
  useLayoutEffect(() => {
    if (view?.loading) { priorStep.current = view.loading; return; }
    // Layout effects also run once with the old view when React reattaches it.
    const step = priorStep.current;
    priorStep.current = undefined;
    if (!view || view.error || !list.current) return;
    if (step === 'more' && view.appendedAt !== undefined) {
      const next = list.current.children[view.appendedAt]?.querySelector('a');
      next?.focus({ preventScroll: true });
      next?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    if (step !== 'verify' || !anchor.current) return;
    const saved = anchor.current;
    anchor.current = undefined;
    const index = view.items.findIndex(row => row.id === saved.id);
    const article = list.current.children[index < 0 ? Math.min(saved.index, view.items.length - 1) : index];
    const link = (index >= 0 && saved.parent && article?.querySelector<HTMLAnchorElement>('a.search-parent')) || article?.querySelector('a');
    if (!link) { input.current?.focus({ preventScroll: true }); return; }
    const delta = link.getBoundingClientRect().top - saved.top;
    if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' });
    link.focus({ preventScroll: true });
  }, [view]);
  return <section className="reader discussion-search" aria-label={t('搜索讨论')}>
    <nav className="reader-navigation" aria-label={t('搜索导航')}>
      {state?.fromFeed ? <button type="button" onClick={() => navigate(-1)}>{t('← 返回讨论列表')}</button>
        : <Link to="/">{t('← 讨论首页')}</Link>}
    </nav>
    <h1>{t('搜索讨论')}</h1>
    <form role="search" onSubmit={event => { event.preventDefault(); submit(); }}>
      <div role="group" className="search-fields" aria-label={t('搜索范围')}>
        {(['text', 'author'] as const).map(scope => <button type="button" key={scope} aria-pressed={field === scope}
          onClick={() => {
            if (scope === field) return;
            setField(scope);
            if (view) submit(scope);
            else input.current?.focus();
          }}>{scope === 'text' ? t('按内容') : t('按作者')}</button>)}
      </div>
      <div className="search-form-row">
        <div className="search-input">
          <input ref={input} autoFocus type="search" enterKeyHint="search" autoComplete="off" maxLength={80}
            aria-label={field === 'text' ? t('搜索内容') : t('搜索作者')} placeholder={field === 'text' ? t('输入标题、正文或回复片段') : t('输入作者名或其中几个字')}
            value={text} onChange={event => change(event.target.value)}
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || composing.current) return;
              if (event.key === 'Escape' && text) { event.preventDefault(); clear(); }
            }} />
          {text && <button type="button" onClick={clear} aria-label={t('清空搜索')}>×</button>}
        </div>
        <button type="submit" className="reader-primary" disabled={!query || view?.loading === 'search'}>{t('搜索')}</button>
      </div>
    </form>
    {!view ? <p className="search-status reader-note">{t('查找公开讨论和回应，按发布时间从新到旧排列。')}</p> : <>
      <p className="search-status reader-note" role="status" aria-live="polite">
        {view.loading === 'search' ? t('正在搜索…') : view.loading === 'verify' ? t('正在更新搜索结果…')
          : view.items.length ? t('已找到 {0} 条消息 · 最新发布在前', view.items.length)
            : !view.error && (view.nextCursor ? t('这批消息中没有匹配的内容，可以继续查找更早的消息。') : t('没有找到匹配的公开消息。'))}
      </p>
      <div ref={list} className="search-results" onClick={remember} aria-busy={!!view.loading} style={{ minHeight: view.placeholderHeight }}>
        {view.items.map(item => <Result key={item.id} item={item} />)}
      </div>
      {view.error && <div className="reader-alert" role="alert">{errorLabel(view.error)}
        <button type="button" onClick={() => void run(view.retry!)}>{view.retry === 'search' && view.items.length ? t('重新搜索') : t('重试')}</button>
      </div>}
      {!view.loading && !view.error && !view.items.length && !view.nextCursor &&
        <p className="search-empty">{t('试试更短的关键词，或改为{0}搜索。', field === 'author' ? t('按内容') : t('按作者'))}</p>}
      {!!view.items.length && view.appendedAt === view.items.length && <p className="reader-note search-status" role="status">
        {view.nextCursor ? t('这批消息没有新匹配，可以继续查找更早的消息。') : t('已经看完全部匹配消息。')}
      </p>}
      {!view.error && view.nextCursor && <button type="button" className="search-more"
        disabled={!!view.loading} onClick={() => void run('more')}>
        {view.loading ? t('正在查找…') : view.items.length ? t('查看更多结果') : t('继续查找更早的消息')}
      </button>}
    </>}
  </section>;
}

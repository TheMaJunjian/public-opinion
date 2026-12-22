import { getLocale } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
import { useEffect, useMemo, useState } from 'react';
import { gitMeetingIssueUrl, listGitRepositoryIssues, type GitIssuePagePosition, type GitMeetingCommentSource } from '../utils/gitMeetingComments';
import { dialogStyles } from './dialogStyles';

type Page = Awaited<ReturnType<typeof listGitRepositoryIssues>>;
const initialPages: GitIssuePagePosition[] = [{ page: 1 }];

export default function GitRepositoryIssues({ repository, token, current, disabled, onOpen, onNewIssue }: {
  repository: string; token: string; current?: number; disabled?: boolean; onOpen(source: GitMeetingCommentSource): void;
  onNewIssue(): void;
}) {
  const t = useTranslation();
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const scope = useMemo(() => ({ repository, token, search }), [repository, token, search]);
  const [navigation, setNavigation] = useState<{ scope: typeof scope; pages: GitIssuePagePosition[] }>();
  const pages = navigation?.scope === scope ? navigation.pages : initialPages;
  const position = pages[pages.length - 1];
  const [attempt, setAttempt] = useState(0);
  const request = useMemo(() => ({ scope, position, attempt }), [scope, position, attempt]);
  const [response, setResponse] = useState<{ request: typeof request; result?: Page; error?: string }>();
  const { result, error } = response?.request === request ? response : {};
  const nextPage = result?.nextPage;
  useEffect(() => {
    const stop = new AbortController();
    const { repository, token, search } = request.scope;
    listGitRepositoryIssues(repository, token, request.position, stop.signal, search).then(result => {
      if (!stop.signal.aborted) setResponse({ request, result });
    }).catch(cause => {
      if (!stop.signal.aborted) setResponse({ request, error: cause instanceof Error ? cause.message : t('读取 Issue 列表失败。') });
    });
    return () => stop.abort();
  }, [request]);
  function applySearch(value: string) {
    setSearch(value.trim());
    setNavigation(undefined);
  }
  return <section aria-label={t('仓库 Issues')} className="git-meeting-form">
    <div className="git-issue-actions"><strong>{t('{0} 的 Issues', new URL(repository).pathname.slice(1))}</strong>
      <button type="button" style={dialogStyles.button} disabled={disabled} onClick={onNewIssue}>{t('新建讨论 Issue')}</button></div>
    <form role="search" aria-label={t('搜索仓库 Issues')} className="git-issue-search" onSubmit={event => {
      event.preventDefault(); applySearch(input);
    }}>
      <input type="search" aria-label={t('Issue 标题或编号')} placeholder={t('标题关键词或 #编号')} style={dialogStyles.input}
        value={input} maxLength={256} disabled={disabled} onChange={event => {
          setInput(event.target.value);
          if (!event.target.value.trim() && search) applySearch('');
        }} />
      <button type="submit" style={dialogStyles.button} disabled={disabled}>{t('搜索')}</button>
      {search && <button type="button" style={dialogStyles.button} disabled={disabled}
        onClick={() => { setInput(''); applySearch(''); }}>{t('清除搜索')}</button>}
    </form>
    {!result && !error && <small role="status">{search ? t('正在搜索 Issues…') : t('正在读取 Issues…')}</small>}
    {error && <small role="alert">{error} <button type="button" disabled={disabled} onClick={() => setAttempt(n => n + 1)}>{t('重试')}</button></small>}
    {result && !result.items.length && !result.partial && <small role="status">{result.nextPage ? t('本页没有 Issue，可继续翻页。')
      : search && pages.length === 1 ? t('没有找到匹配的 Issue。') : t('本页没有 Issue。')}</small>}
    {result?.searchLimit && <small role="status">{t('匹配结果超过 {0} 条。GitHub 仅提供前 {1} 条，可缩小关键词范围。', result.searchLimit.toLocaleString(getLocale()), result.searchLimit.toLocaleString(getLocale()))}</small>}
    {result?.partial && <small role="status">{t('GitHub 仅返回部分搜索结果，可缩小关键词范围后再搜索。')}</small>}
    {result && result.items.length > 0 && <ul className="git-issue-list">{result.items.map(item => {
      const source = { repository, issue: item.number, expectedMeetingId: item.meetingId };
      const title = '#' + item.number + ' ' + item.title;
      return <li key={item.number}>{item.meetingId
        ? <button type="button" style={dialogStyles.button} disabled={disabled || current === item.number} onClick={() => onOpen(source)}>{title}</button>
        : <a href={gitMeetingIssueUrl(source)} target="_blank" rel="noreferrer">{title} ↗</a>}
        <small>{current === item.number ? t('当前讨论') : item.meetingId ? t('公论讨论') : 'GitHub Issue'} · {item.closed ? t('已关闭') : t('开放中')}</small></li>;
    })}</ul>}
    {(pages.length > 1 || nextPage) && <nav aria-label={t('Issue 列表分页')} className="git-issue-pagination">
      {pages.length > 2 && <button type="button" disabled={disabled} onClick={() => setNavigation(undefined)}>{t('第一页')}</button>}
      {pages.length > 1 && <button type="button" disabled={disabled} onClick={() => setNavigation({ scope, pages: pages.slice(0, -1) })}>{t('上一页')}</button>}
      <span aria-current="page">{t('第 {0} 页', pages.length)}</span>
      {nextPage && <button type="button" disabled={disabled} onClick={() => setNavigation({ scope, pages: [...pages, nextPage] })}>{t('下一页')}</button>}
    </nav>}
  </section>;
}

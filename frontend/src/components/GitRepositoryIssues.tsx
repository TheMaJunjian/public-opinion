import { useEffect, useMemo, useState } from 'react';
import { gitMeetingIssueUrl, listGitRepositoryIssues, type GitIssuePagePosition, type GitMeetingCommentSource } from '../utils/gitMeetingComments';
import { dialogStyles } from './dialogStyles';

type Page = Awaited<ReturnType<typeof listGitRepositoryIssues>>;
const initialPages: GitIssuePagePosition[] = [{ page: 1 }];

export default function GitRepositoryIssues({ repository, token, current, disabled, onOpen, onNewIssue }: {
  repository: string; token: string; current?: number; disabled?: boolean; onOpen(source: GitMeetingCommentSource): void;
  onNewIssue(): void;
}) {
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
      if (!stop.signal.aborted) setResponse({ request, error: cause instanceof Error ? cause.message : '读取 Issue 列表失败。' });
    });
    return () => stop.abort();
  }, [request]);
  function applySearch(value: string) {
    setSearch(value.trim());
    setNavigation(undefined);
  }
  return <section aria-label="仓库 Issues" className="git-meeting-form">
    <div className="git-issue-actions"><strong>{new URL(repository).pathname.slice(1)} 的 Issues</strong>
      <button type="button" style={dialogStyles.button} disabled={disabled} onClick={onNewIssue}>新建讨论 Issue</button></div>
    <form role="search" aria-label="搜索仓库 Issues" className="git-issue-search" onSubmit={event => {
      event.preventDefault(); applySearch(input);
    }}>
      <input type="search" aria-label="Issue 标题或编号" placeholder="标题关键词或 #编号" style={dialogStyles.input}
        value={input} maxLength={256} disabled={disabled} onChange={event => {
          setInput(event.target.value);
          if (!event.target.value.trim() && search) applySearch('');
        }} />
      <button type="submit" style={dialogStyles.button} disabled={disabled}>搜索</button>
      {search && <button type="button" style={dialogStyles.button} disabled={disabled}
        onClick={() => { setInput(''); applySearch(''); }}>清除搜索</button>}
    </form>
    {!result && !error && <small role="status">{search ? '正在搜索 Issues…' : '正在读取 Issues…'}</small>}
    {error && <small role="alert">{error} <button type="button" disabled={disabled} onClick={() => setAttempt(n => n + 1)}>重试</button></small>}
    {result && !result.items.length && !result.partial && <small role="status">{result.nextPage ? '本页没有 Issue，可继续翻页。'
      : search && pages.length === 1 ? '没有找到匹配的 Issue。' : '本页没有 Issue。'}</small>}
    {result?.searchLimit && <small role="status">匹配结果超过 {result.searchLimit.toLocaleString('zh-CN')} 条。GitHub 仅提供前 {result.searchLimit.toLocaleString('zh-CN')} 条，可缩小关键词范围。</small>}
    {result?.partial && <small role="status">GitHub 仅返回部分搜索结果，可缩小关键词范围后再搜索。</small>}
    {result && result.items.length > 0 && <ul className="git-issue-list">{result.items.map(item => {
      const source = { repository, issue: item.number, expectedMeetingId: item.meetingId };
      const title = '#' + item.number + ' ' + item.title;
      return <li key={item.number}>{item.meetingId
        ? <button type="button" style={dialogStyles.button} disabled={disabled || current === item.number} onClick={() => onOpen(source)}>{title}</button>
        : <a href={gitMeetingIssueUrl(source)} target="_blank" rel="noreferrer">{title} ↗</a>}
        <small>{current === item.number ? '当前讨论' : item.meetingId ? '公论讨论' : 'GitHub Issue'} · {item.closed ? '已关闭' : '开放中'}</small></li>;
    })}</ul>}
    {(pages.length > 1 || nextPage) && <nav aria-label="Issue 列表分页" className="git-issue-pagination">
      {pages.length > 2 && <button type="button" disabled={disabled} onClick={() => setNavigation(undefined)}>第一页</button>}
      {pages.length > 1 && <button type="button" disabled={disabled} onClick={() => setNavigation({ scope, pages: pages.slice(0, -1) })}>上一页</button>}
      <span aria-current="page">第 {pages.length} 页</span>
      {nextPage && <button type="button" disabled={disabled} onClick={() => setNavigation({ scope, pages: [...pages, nextPage] })}>下一页</button>}
    </nav>}
  </section>;
}

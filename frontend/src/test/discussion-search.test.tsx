import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_RULES, type DiscussionSearchHit } from '@gonglun/core';
import HomePage from '../pages/HomePage';
import DiscussionPage from '../pages/DiscussionPage';
import RetainedAppRoutes from '../components/RetainedAppRoutes';
import { discussionPath } from '../utils/discussionRoutes';

const api = vi.hoisted(() => ({ getPublicFeed: vi.fn(), getFeed: vi.fn(), getDiscussion: vi.fn(), searchDiscussions: vi.fn() }));
const auth = vi.hoisted(() => ({ user: null as { id: string; username: string } | null, loading: false }));
vi.mock('../api', () => ({ api }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
const hit = (id = 'reply'): DiscussionSearchHit => ({
  id, revision: 2, excerpt: '关于停车费\n建议每月统计车流。', kind: '讨论', hasCorrections: false,
  createdAt: '', updatedAt: '', author: { id: 'a', username: '小溪' },
  match: { field: 'body', start: 4, end: 6, before: '建议每月', text: '统计', after: '车流。' },
});
const result = (items = [hit()], nextCursor: string | null = null) => ({ items, nextCursor });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const input = () => screen.getByRole('searchbox');
function submit(value: string) {
  fireEvent.change(input(), { target: { value } });
  fireEvent.click(button('搜索'));
}
function mount(path = '/?search=1', state?: unknown) {
  render(<MemoryRouter initialEntries={[{ pathname: path.split('?')[0], search: '?' + (path.split('?')[1] ?? ''), state }]}>
    <RetainedAppRoutes>
      <Route path="/" element={<HomePage />} />
      <Route path="/discussion" element={<DiscussionPage />} />
    </RetainedAppRoutes>
  </MemoryRouter>);
}
beforeEach(() => {
  vi.resetAllMocks();
  auth.user = null;
  api.getFeed.mockResolvedValue({ items: [], nextCursor: null, mode: 'mine' });
  api.getPublicFeed.mockResolvedValue({ items: [], nextCursor: null, mode: 'latest' });
  api.getDiscussion.mockResolvedValue({ message: { ...hit(), content: hit().excerpt }, responses: [], nextCursor: null,
    terms: DEFAULT_RULES, stance: null, value: null });
  api.searchDiscussions.mockResolvedValue(result());
});
afterEach(cleanup);

it('opens a matched reply with a canonical link, then restores verified results and the feed', async () => {
  api.searchDiscussions.mockResolvedValueOnce(result([{ ...hit(), inReplyTo: {
    relation: 'reply', message: { ...hit('topic'), excerpt: '学校门口如何停车？' },
  } }]));
  mount('/');
  fireEvent.click(await screen.findByRole('link', { name: '搜索讨论' }));
  await screen.findByRole('searchbox');
  expect(api.searchDiscussions).not.toHaveBeenCalled();
  submit(' 统计 ');
  const mark = await screen.findByText('统计', { selector: 'mark' });
  expect(mark.closest('a')).toHaveAttribute('href', discussionPath('reply'));
  expect(screen.getByText('学校门口如何停车？').closest('a')).toHaveAttribute('href', discussionPath('topic'));
  fireEvent.click(mark);
  const marked = await screen.findByText('统计', { selector: '.discussion-body mark' });
  expect(marked.parentElement).toHaveTextContent('建议每月统计车流。');
  await waitFor(() => expect(marked).toHaveFocus());
  fireEvent.click(button(/返回搜索结果/));
  await waitFor(() => expect(api.searchDiscussions).toHaveBeenLastCalledWith({
    query: '统计', field: 'text', retain: ['reply'],
  }, expect.any(AbortSignal)));
  expect(input()).toHaveValue('统计');
  expect((await screen.findByText('统计', { selector: 'mark' })).closest('a')).toHaveFocus();
  fireEvent.click(button(/返回讨论列表/));
  expect(await screen.findByRole('link', { name: '搜索讨论' })).toBeVisible();
});

it('discards late requests, switches to the author and skips a window without matches', async () => {
  let release!: () => void;
  api.searchDiscussions.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(result()); }))
    .mockResolvedValueOnce(result([], 'next'))
    .mockResolvedValueOnce(result([{ ...hit(), match: { field: 'author', start: 0, end: 2, text: '小溪', before: '', after: '' } }]));
  mount();
  await screen.findByRole('searchbox');
  submit('小溪');
  const signal = api.searchDiscussions.mock.calls[0]![1];
  fireEvent.click(button('按作者'));
  expect(signal.aborted).toBe(true);
  await act(async () => release());
  expect(screen.queryByText(/没有找到/)).toBeNull();
  expect(api.searchDiscussions).toHaveBeenLastCalledWith({ field: 'author', query: '小溪', cursor: 'next' }, expect.any(AbortSignal));
  expect(await screen.findByText('小溪', { selector: 'mark' })).toBeVisible();
  fireEvent.click(button('清空搜索'));
  expect(input()).toHaveFocus();
  expect(input()).toHaveValue('');
  expect(button('搜索')).toBeDisabled();
  expect(screen.queryByRole('article')).toBeNull();
});

it('pauses a large search between windows and distinguishes a partial scan from no matches', async () => {
  let window = 0;
  api.searchDiscussions.mockImplementation(async () => result([], ++window < 11 ? 'next-' + window : null));
  mount();
  await screen.findByRole('searchbox');
  submit('找不到的句子');
  const more = await screen.findByRole('button', { name: /继续查找/ });
  expect(api.searchDiscussions).toHaveBeenCalledTimes(10);
  expect(screen.queryByText(/没有找到/)).toBeNull();
  fireEvent.click(more);
  expect(await screen.findByText(/没有找到匹配的公开消息/)).toBeVisible();
  expect(api.searchDiscussions).toHaveBeenLastCalledWith({ field: 'text', query: '找不到的句子', cursor: 'next-10' }, expect.any(AbortSignal));
});

it('aborts an automatic continuation as soon as the words change', async () => {
  let release!: () => void;
  api.searchDiscussions.mockResolvedValueOnce(result([], 'older'))
    .mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(result()); }));
  mount();
  await screen.findByRole('searchbox');
  submit('统计');
  await waitFor(() => expect(api.searchDiscussions).toHaveBeenCalledTimes(2));
  const signal = api.searchDiscussions.mock.calls[1]![1];
  fireEvent.change(input(), { target: { value: '新词' } });
  expect(signal.aborted).toBe(true);
  await act(async () => release());
  expect(screen.queryByRole('article')).toBeNull();
  expect(input()).toHaveValue('新词');
});

it('masks old results on back, even when revalidation fails, and retry drops revoked matches', async () => {
  api.searchDiscussions.mockResolvedValueOnce(result([hit(), hit('old')], 'next'))
    .mockRejectedValueOnce(new Error('暂时离线')).mockResolvedValueOnce(result([]));
  mount();
  await screen.findByRole('searchbox');
  submit('统计');
  fireEvent.click((await screen.findAllByText('统计', { selector: 'mark' }))[0]!);
  fireEvent.click(await screen.findByRole('button', { name: /返回搜索结果/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent('暂时离线');
  expect(screen.queryByText('关于停车费')).toBeNull();
  fireEvent.click(button(/重试/));
  expect(await screen.findByRole('button', { name: /继续查找/ })).toBeVisible();
  expect(screen.queryByRole('article')).toBeNull();
});

it('does not apply stale offsets to a new version and restores focus to the next visible result', async () => {
  api.searchDiscussions.mockResolvedValueOnce(result([hit(), hit('other')]))
    .mockResolvedValueOnce(result([hit('other')]));
  api.getDiscussion.mockResolvedValueOnce({ message: { ...hit(), revision: 3, content: '新的题目\n这是更新之后的文章。' },
    responses: [], nextCursor: null, terms: DEFAULT_RULES, stance: null, value: null });
  mount();
  await screen.findByRole('searchbox');
  submit('统计');
  fireEvent.click((await screen.findAllByText('统计', { selector: 'mark' }))[0]!);
  expect(await screen.findByText('这是更新之后的文章。')).toBeVisible();
  expect(document.querySelector('mark')).toBeNull();
  fireEvent.click(button(/返回搜索结果/));
  const link = (await screen.findByText('统计', { selector: 'mark' })).closest('a');
  expect(link).toHaveAttribute('href', discussionPath('other'));
  expect(link).toHaveFocus();
});

it('keeps earlier hits on a failed continuation and focuses the first new item after retry', async () => {
  api.searchDiscussions.mockResolvedValueOnce(result([hit()], 'older'))
    .mockRejectedValueOnce(new Error('网络暂时不可用'))
    .mockResolvedValueOnce(result([hit(), hit('other')]));
  mount();
  await screen.findByRole('searchbox');
  submit('统计');
  fireEvent.click(await screen.findByRole('button', { name: '查看更多结果' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('网络暂时不可用');
  expect(screen.getAllByRole('article')).toHaveLength(1);
  fireEvent.click(button('重试'));
  await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(2));
  const added = screen.getAllByText('统计', { selector: 'mark' })[1]!.closest('a');
  expect(added).toHaveAttribute('href', discussionPath('other'));
  expect(added).toHaveFocus();
});

it('keeps composition private until submit and lets Escape cancel a pending query', async () => {
  api.searchDiscussions.mockImplementationOnce(() => new Promise(() => {}));
  mount();
  await screen.findByRole('searchbox');
  const box = input();
  fireEvent.compositionStart(box);
  fireEvent.change(box, { target: { value: 'tongji' } });
  fireEvent.submit(screen.getByRole('search'));
  expect(api.searchDiscussions).not.toHaveBeenCalled();
  fireEvent.compositionEnd(box);
  submit('统计');
  const signal = api.searchDiscussions.mock.calls[0]![1];
  fireEvent.keyDown(box, { key: 'Escape' });
  expect(signal.aborted).toBe(true);
  expect(box).toHaveValue('');
  expect(box).toHaveFocus();
});

it('starts over without the expired cursor and goes back to the original feed tab', async () => {
  auth.user = hit().author;
  api.searchDiscussions.mockResolvedValueOnce(result([hit()], 'expired'))
    .mockRejectedValueOnce(Object.assign(new Error('这次搜索已失效，请重新搜索'), { status: 409 }))
    .mockResolvedValueOnce(result([hit('new')]));
  mount('/?feed=mine');
  fireEvent.click(await screen.findByRole('link', { name: '搜索讨论' }));
  await screen.findByRole('searchbox');
  submit('统计');
  fireEvent.click(await screen.findByRole('button', { name: '查看更多结果' }));
  fireEvent.click(await screen.findByRole('button', { name: '重新搜索' }));
  await waitFor(() => expect(screen.getByText('统计', { selector: 'mark' }).closest('a')).toHaveAttribute('href', discussionPath('new')));
  expect(api.searchDiscussions).toHaveBeenLastCalledWith({ query: '统计', field: 'text' }, expect.any(AbortSignal));
  fireEvent.click(button(/返回讨论列表/));
  expect(await screen.findByRole('heading', { name: '我发布的讨论与回应' })).toBeVisible();
});

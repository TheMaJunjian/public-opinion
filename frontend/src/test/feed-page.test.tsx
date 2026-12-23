import { ApiError } from '../api/client';
import { setLocale } from '../i18n/messages';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { FeedItem, FeedPage as Page } from '@gonglun/core';
import FeedPage from '../pages/FeedPage';

const { getFeed, getPublicFeed, setFeedHidden, getReducedFeed } = vi.hoisted(() =>
  ({ getFeed: vi.fn(), getPublicFeed: vi.fn(), setFeedHidden: vi.fn(), getReducedFeed: vi.fn() }));
vi.mock('../api', () => ({ api: { getFeed, getPublicFeed, setFeedHidden, getReducedFeed } }));
const item = (id: string): FeedItem => ({ id, revision: 1, excerpt: `讨论正文 ${id}`, kind: '讨论', author: { id: 'bob', username: 'bob' },
  createdAt: '2026-11-11T01:00:00Z', updatedAt: '2026-11-11T01:00:00Z', hasCorrections: false, reasons: ['你关注的消息或分类'], updates: [] });
const page = (items: FeedItem[], nextCursor: string | null = null): Page => ({ mode: 'recommended', items, nextCursor });
function mount() { return render(<MemoryRouter><Routes><Route path="/" element={<FeedPage />} /><Route path="/messages" element={<p>消息工作台</p>} /></Routes></MemoryRouter>); }
beforeEach(() => { vi.resetAllMocks(); getFeed.mockResolvedValue(page([item('one')], 'next')); setFeedHidden.mockResolvedValue({ ok: true }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('loads only a light first page, preserves explicit message links and appends pages without duplicates', async () => {
  mount();
  expect(await screen.findByText('讨论正文 one')).toHaveAttribute('href', '/discussion?msg=one');
  expect(screen.getByRole('link', { name: '打开消息图' })).toHaveAttribute('href', '/messages?msg=one&locate=1');
  expect(getFeed).toHaveBeenCalledExactlyOnceWith('recommended', undefined, expect.any(AbortSignal));
  getFeed.mockResolvedValueOnce(page([item('one'), item('two')]));
  fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
  expect(await screen.findByText('讨论正文 two')).toBeVisible();
  expect(screen.getAllByText('讨论正文 one')).toHaveLength(1);
  expect(getFeed).toHaveBeenLastCalledWith('recommended', 'next', expect.any(AbortSignal));
});

it('links cumulative positions to the public directory only for their own subject', async () => {
  getFeed.mockResolvedValueOnce(page([{ ...item('subject'), stance: { status: 'open', result: null,
    pro: { people: 1, points: 10 }, con: { people: 2, points: 3 } } }]));
  mount();
  expect(await screen.findByText('查看参与者 →')).toHaveAttribute('href', '/discussion?msg=subject&people=all');
  expect(getFeed).toHaveBeenCalledTimes(1);
});

it('separates a real title and summary in one link without inferring a title from punctuation in older excerpts', async () => {
  const heading = '是否开放阅览室？';
  const summary = '可以先从周六开始。';
  const previous = '开放吗？ 我们还没有讨论过。';
  getFeed.mockResolvedValueOnce(page([
    { ...item('new'), excerpt: heading + '\n' + summary }, { ...item('old'), excerpt: previous },
  ]));
  mount();
  const article = await screen.findByRole('link', { name: heading + ' ' + summary });
  expect(article).toHaveAttribute('href', '/discussion?msg=new');
  expect(article.querySelector('strong')).toHaveTextContent(heading);
  expect(article.querySelector('span')).toHaveTextContent(summary);
  const older = screen.getByRole('link', { name: previous });
  expect(older).toHaveAttribute('href', '/discussion?msg=old');
  expect(older.querySelector('strong')).toBeNull();
});

it('keeps my own responses as independent cards with visible context and recent replies, without following', async () => {
  const parent = { ...item('parent'), author: { id: 'other', username: '林然' } };
  const mine: FeedItem = { ...item('reply'), reasons: [], inReplyTo: { message: parent, relation: 'reply' },
    updates: [{ ...item('answer'), author: parent.author, relation: 'reference' }] };
  render(<MemoryRouter><FeedPage owner="bob" /></MemoryRouter>);
  await screen.findByText('讨论正文 one');
  const tab = screen.getByRole('link', { name: '我的发言' });
  expect(tab).toHaveAttribute('href', '/?feed=mine');
  getFeed.mockResolvedValueOnce({ ...page([mine], 'mine2'), mode: 'mine' });
  fireEvent.click(tab);
  expect(await screen.findByText('讨论正文 reply')).toHaveAttribute('href', '/discussion?msg=reply');
  expect(tab).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('link', { name: '进入讨论' })).toHaveAttribute('href', '/discussion?msg=reply');
  expect(screen.getByRole('link', { name: /上文.*林然.*讨论正文 parent/ })).toHaveAttribute('href', '/discussion?msg=parent');
  expect(screen.getByText('讨论正文 answer')).toHaveAttribute('href', '/discussion?msg=answer');
  expect(screen.getByText('最近收到的回应')).toBeVisible();
  expect(getFeed).toHaveBeenLastCalledWith('mine', undefined, expect.any(AbortSignal));
  getFeed.mockResolvedValueOnce({ ...page([item('older')]), mode: 'mine' });
  fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
  await screen.findByText('讨论正文 older');
  expect(screen.getAllByRole('article')).toHaveLength(2);
  expect(getFeed).toHaveBeenLastCalledWith('mine', 'mine2', expect.any(AbortSignal));
  expect(setFeedHidden).not.toHaveBeenCalled();
  expect(getReducedFeed).not.toHaveBeenCalled();
});

it('does not request private posts for a guest opening a saved link to my posts', async () => {
  getPublicFeed.mockResolvedValue({ ...page([item('guest')]), mode: 'latest' });
  render(<MemoryRouter initialEntries={['/?feed=mine']}><FeedPage guest /></MemoryRouter>);
  await screen.findByText('讨论正文 guest');
  expect(screen.queryByRole('link', { name: '我的发言' })).toBeNull();
  expect(screen.getByRole('link', { name: '登录查看我的发言' })).toHaveAttribute('href', '/login');
  expect(getFeed).not.toHaveBeenCalled();
});

it('clears the personal list if refresh belongs to another account or loses authentication', async () => {
  getFeed.mockResolvedValueOnce({ ...page([item('my-post')]), mode: 'mine' })
    .mockResolvedValueOnce({ ...page([{ ...item('other-post'), author: { id: 'other', username: 'other' } }]), mode: 'mine' })
    .mockResolvedValueOnce({ ...page([item('retry')]), mode: 'mine' })
    .mockRejectedValueOnce(Object.assign(new Error('请登录后重试'), { status: 401 }));
  render(<MemoryRouter initialEntries={['/?feed=mine']}><FeedPage owner="bob" /></MemoryRouter>);
  await screen.findByText('讨论正文 my-post');
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('讨论正文 my-post')).toBeNull();
  expect(screen.queryByText('讨论正文 other-post')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByText('讨论正文 retry');
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await screen.findByText('请登录后重试');
  expect(screen.queryByText('讨论正文 retry')).toBeNull();
  expect(getFeed.mock.calls.every(([mode]) => mode === 'mine')).toBe(true);
});

it('keeps a followed reply as the subject of its own updates and identifies the original author', async () => {
  mount();
  await screen.findByText('讨论正文 one');
  const followed: FeedItem = { ...item('reply'), inReplyTo: { message: item('parent'), relation: 'reply' },
    updates: [{ ...item('recap'), relation: 'recap' }] };
  getFeed.mockResolvedValueOnce({ ...page([followed]), mode: 'following' });
  fireEvent.click(screen.getByRole('link', { name: '关注' }));
  expect(await screen.findByText('讨论正文 reply')).toBeVisible();
  expect(screen.getByRole('link', { name: '进入讨论' })).toHaveAttribute('href', '/discussion?msg=reply');
  expect(screen.getByText('针对 bob 的回应')).toHaveAttribute('href', '/discussion?msg=parent');
  expect(screen.getByText('最近回应')).toBeVisible();
  expect(screen.getByText('发起人小结')).toBeVisible();
  expect(screen.getByText('讨论正文 recap')).toHaveAttribute('href', '/discussion?msg=recap');
});

it('loads private reductions only on demand and restores an older discussion without changing its follow state', async () => {
  getFeed.mockResolvedValue({ ...page([]), mode: 'following' });
  getReducedFeed.mockResolvedValueOnce({ items: [item('r1')], nextCursor: 'more' })
    .mockResolvedValueOnce({ items: [item('r2')], nextCursor: null });
  mount();
  fireEvent.click(screen.getByRole('link', { name: '关注' }));
  await screen.findByText('这里会汇集你关注的讨论');
  expect(getReducedFeed).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '管理已减少的讨论' }));
  expect(await screen.findByText('讨论正文 r1')).toHaveAttribute('href', '/discussion?msg=r1');
  fireEvent.click(screen.getByRole('button', { name: '查看更多已减少的讨论' }));
  expect(await screen.findByText('讨论正文 r2')).toBeVisible();
  expect(getReducedFeed).toHaveBeenLastCalledWith('more', expect.any(AbortSignal));
  getFeed.mockResolvedValue({ ...page([item('r2')]), mode: 'following' });
  fireEvent.click(screen.getAllByRole('button', { name: '恢复展示' })[1]!);
  expect(await screen.findByText('已恢复展示，关注状态不变。')).toBeVisible();
  expect(setFeedHidden).toHaveBeenCalledExactlyOnceWith('r2', false);
  await waitFor(() => expect(screen.getAllByRole('button', { name: '恢复展示' })).toHaveLength(1));
  expect(screen.getByText('讨论正文 r1')).toBeVisible();
  expect(await screen.findByText('讨论正文 r2')).toBeVisible();
});

it('ignores late responses from an old tab and preserves the selected scope in the URL', async () => {
  let resolve!: (value: Page) => void;
  getFeed.mockImplementationOnce(() => new Promise<Page>(done => { resolve = done; }));
  mount();
  getFeed.mockResolvedValueOnce({ ...page([item('latest')]), mode: 'latest' });
  fireEvent.click(screen.getByRole('link', { name: '最新' }));
  expect(await screen.findByText('讨论正文 latest')).toBeVisible();
  await act(async () => { resolve(page([item('stale')])); });
  expect(screen.queryByText('讨论正文 stale')).toBeNull();
  expect(screen.getByRole('link', { name: '最新' })).toHaveAttribute('aria-current', 'page');
});

it('saves negative feedback and supports undo without confirming reading', async () => {
  mount(); await screen.findByText('讨论正文 one');
  fireEvent.click(screen.getByRole('button', { name: '减少此讨论' }));
  expect(await screen.findByText('已减少此讨论的展示。')).toBeVisible();
  expect(screen.queryByText('讨论正文 one')).toBeNull();
  expect(setFeedHidden).toHaveBeenLastCalledWith('one', true);
  fireEvent.click(screen.getByRole('button', { name: '撤销' }));
  expect(await screen.findByText('讨论正文 one')).toBeVisible();
  expect(setFeedHidden).toHaveBeenLastCalledWith('one', false);
});

it('keeps readable content on paging failure and recovers an expired recommendation batch', async () => {
  mount(); await screen.findByText('讨论正文 one');
  getFeed.mockRejectedValueOnce(Object.assign(new Error('推荐已更新'), { code: 'FEED_EXPIRED' }));
  fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('推荐已更新');
  expect(screen.getByText('讨论正文 one')).toBeVisible();
  getFeed.mockResolvedValueOnce(page([item('new')]));
  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  expect(await screen.findByText('讨论正文 new')).toBeVisible();
  expect(screen.queryByText('讨论正文 one')).toBeNull();
});

it('does not remove content when feedback fails and offers a useful following empty state', async () => {
  setFeedHidden.mockRejectedValueOnce(new Error('保存失败'));
  mount(); await screen.findByText('讨论正文 one');
  fireEvent.click(screen.getByRole('button', { name: '减少此讨论' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('保存失败');
  expect(screen.getByText('讨论正文 one')).toBeVisible();
  getFeed.mockResolvedValueOnce({ ...page([]), mode: 'following' });
  fireEvent.click(screen.getByRole('link', { name: '关注' }));
  expect(await screen.findByText('这里会汇集你关注的讨论')).toBeVisible();
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

it('falls back to recent content when recommendation fails and continues with the matching cursor', async () => {
  getFeed.mockRejectedValueOnce(Object.assign(new Error('暂时不可用'), { status: 503 }))
    .mockResolvedValueOnce({ ...page([item('fallback')], 'latest-cursor'), mode: 'latest' });
  mount();
  expect(await screen.findByText('讨论正文 fallback')).toBeVisible();
  expect(screen.getByText('推荐暂未准备好，先为你展示最新讨论。')).toBeVisible();
  getFeed.mockResolvedValueOnce({ ...page([item('second')]), mode: 'latest' });
  fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
  expect(await screen.findByText('讨论正文 second')).toBeVisible();
  expect(getFeed).toHaveBeenLastCalledWith('latest', 'latest-cursor', expect.any(AbortSignal));
});

it('retries the selected recommendation mode on refresh after a temporary fallback', async () => {
  getFeed.mockRejectedValueOnce(Object.assign(new Error('暂时不可用'), { status: 503 }))
    .mockResolvedValueOnce({ ...page([item('fallback')], 'latest-cursor'), mode: 'latest' });
  mount(); await screen.findByText('讨论正文 fallback');
  getFeed.mockResolvedValueOnce(page([item('recovered')], 'recommended-cursor'));
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await screen.findByText('讨论正文 recovered');
  expect(getFeed).toHaveBeenLastCalledWith('recommended', undefined, expect.any(AbortSignal), { limit: 20, retain: ['fallback'] });
  expect(screen.queryByText('推荐暂未准备好，先为你展示最新讨论。')).toBeNull();
  getFeed.mockResolvedValueOnce(page([item('more')]));
  fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
  await screen.findByText('讨论正文 more');
  expect(getFeed).toHaveBeenLastCalledWith('recommended', 'recommended-cursor', expect.any(AbortSignal));
});

it.each([
  { position: 'page top', initial: 0, focused: false, expected: 0 },
  { position: 'focused card at page top', initial: 0, focused: true, expected: 200 },
  { position: 'partway down the page', initial: 60, focused: false, expected: 260 },
])('updates the order, preserves the $position and uses the new cursor', async ({ initial, focused, expected }) => {
  vi.useFakeTimers();
  getFeed.mockResolvedValueOnce(page([item('one'), item('two')], 'old-cursor'));
  await act(async () => { mount(); });
  let scroll = initial;
  if (focused) screen.getByRole('link', { name: '讨论正文 one' }).focus();
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scroll);
  vi.spyOn(window, 'scrollTo').mockImplementation(((options: ScrollToOptions) => { scroll = options.top ?? 0; }) as typeof window.scrollTo);
  for (const card of document.querySelectorAll<HTMLElement>('[data-feed-id]')) vi.spyOn(card, 'getBoundingClientRect').mockImplementation(() => {
    const index = Array.from(document.querySelectorAll('[data-feed-id]')).indexOf(card);
    return { top: 100 + index * 200 - scroll, bottom: 300 + index * 200 - scroll } as DOMRect;
  });
  getFeed.mockResolvedValueOnce(page([item('two'), item('one')], 'updated-cursor'));
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(Array.from(document.querySelectorAll<HTMLElement>('[data-feed-id]')).map(card => card.dataset.feedId)).toEqual(['two', 'one']);
  expect(screen.getByLabelText('较上次上升 1 位')).toBeVisible();
  expect(screen.getByText(/推荐已更新：2 条位置变化/)).toBeVisible();
  expect(document.querySelector('[data-feed-id="one"]')!.getBoundingClientRect().top).toBe(300 - expected);
  expect(scroll).toBe(expected);
  expect(getFeed).toHaveBeenLastCalledWith('recommended', undefined, expect.any(AbortSignal), { limit: 20, retain: ['one', 'two'] });
  getFeed.mockResolvedValueOnce(page([item('three')]));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '加载更多' })); });
  expect(getFeed).toHaveBeenLastCalledWith('recommended', 'updated-cursor', expect.any(AbortSignal));
  expect(screen.getByText('讨论正文 three')).toBeVisible();
});

it('keeps the first card below a wrapped live notice when the reader jumps to updates', async () => {
  mount(); await screen.findByText('讨论正文 one');
  getFeed.mockResolvedValueOnce(page([item('two'), item('one')]));
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  const jump = screen.getByRole('button', { name: '查看前列变化' });
  const notice = jump.closest('.feed-live-notice') as HTMLElement;
  const list = document.querySelector('.feed-list') as HTMLElement;
  let scroll = 700;
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scroll);
  vi.spyOn(window, 'scrollTo').mockImplementation(((options: ScrollToOptions) => { scroll = options.top ?? 0; }) as typeof window.scrollTo);
  vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => ({ top: 400 - scroll } as DOMRect));
  vi.spyOn(notice, 'getBoundingClientRect').mockReturnValue({ height: 96 } as DOMRect);
  fireEvent.click(jump);
  expect(list.getBoundingClientRect().top).toBeGreaterThan(104);
  expect(list.getBoundingClientRect().top).toBeLessThan(150);
});

it('keeps the current list operable when an automatic update fails', async () => {
  mount(); await screen.findByText('讨论正文 one');
  getFeed.mockRejectedValueOnce(new Error('网络失败'));
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(screen.getByText('讨论正文 one')).toBeVisible();
  expect(screen.getByText(/暂时无法更新排序/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '减少此讨论' }));
  await waitFor(() => expect(screen.queryByText('讨论正文 one')).toBeNull());
});

it('backs off on identical results and merges a sparse refresh in the authorized order',async()=>{
  vi.useFakeTimers();
  const a={...item('one'),version:'a'.repeat(16)}, b={...item('two'),version:'b'.repeat(16)};
  getFeed.mockResolvedValueOnce(page([a,b],'first'))
    .mockResolvedValueOnce({...page([],'same'),unchanged:true})
    .mockResolvedValueOnce({...page([item('three')],'last'),order:['three','one']});
  await act(async()=>{mount();});
  await act(async()=>{await vi.advanceTimersByTimeAsync(15_000);});
  expect(getFeed).toHaveBeenLastCalledWith('recommended',undefined,expect.any(AbortSignal),
    {limit:20,retain:['one','two'],versions:[a.version,b.version]});
  expect(screen.getByText('讨论正文 two')).toBeVisible();
  await act(async()=>{await vi.advanceTimersByTimeAsync(29_999);});
  expect(getFeed).toHaveBeenCalledTimes(2);
  await act(async()=>{await vi.advanceTimersByTimeAsync(1);});
  expect(Array.from(document.querySelectorAll<HTMLElement>('[data-feed-id]')).map(card=>card.dataset.feedId)).toEqual(['three','one']);
  expect(screen.queryByText('讨论正文 two')).toBeNull();
  expect(screen.getByText('讨论正文 one')).toBeVisible();
});

it('does not resurrect hidden content from an in-flight live update', async () => {
  mount(); await screen.findByText('讨论正文 one');
  let resolve!: (page: Page) => void;
  getFeed.mockImplementationOnce(() => new Promise<Page>(done => { resolve = done; }));
  await act(async () => { window.dispatchEvent(new Event('gonglun:reload')); });
  fireEvent.click(screen.getByRole('button', { name: '减少此讨论' }));
  await waitFor(() => expect(screen.queryByText('讨论正文 one')).toBeNull());
  await act(async () => { resolve(page([item('one'), item('two')])); });
  expect(screen.queryByText('讨论正文 one')).toBeNull();
  expect(screen.queryByText('讨论正文 two')).toBeNull();
});

it('continues the fresh cursor when the retained list exceeds one refresh window', async () => {
  const loaded = Array.from({ length: 401 }, (_, index) => item(`loaded-${index}`));
  getFeed.mockResolvedValueOnce(page(loaded));
  mount(); await screen.findByText('讨论正文 loaded-400');
  getFeed.mockResolvedValueOnce(page(loaded.slice(0, 400), 'window-tail')).mockResolvedValueOnce(page(loaded.slice(400)));
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(document.querySelectorAll('[data-feed-id]')).toHaveLength(401);
  expect(screen.getByText('讨论正文 loaded-400')).toBeVisible();
  expect(getFeed).toHaveBeenLastCalledWith('recommended', 'window-tail', expect.any(AbortSignal));
});

it('updates a live sorting notice when the language changes without refetching or changing a post', async () => {
  mount();
  await screen.findByText('讨论正文 one');
  getFeed.mockResolvedValueOnce(page([item('two'), item('one')]));
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(screen.getByText(/1 条位置变化/)).toBeVisible();
  const calls = getFeed.mock.calls.length;
  try {
    await act(() => setLocale('en', false));
    expect(screen.getByText(/1 new, 1 moved/)).toBeVisible();
    expect(screen.getByText('讨论正文 one')).toBeVisible();
    expect(getFeed).toHaveBeenCalledTimes(calls);
  } finally {
    await act(() => setLocale('zh-CN', false));
  }
  expect(screen.getByText(/1 条位置变化/)).toBeVisible();
});

it('reformats a visible API error in both languages, keeping field names and codes without retrying', async () => {
  const error = new ApiError({ reason: '消息不存在', fallback: 'Not Found', displayCode: 'MISSING',
    details: [{ field: '登录', message: '用户不存在' }] }, { status: 404, code: 'MISSING', path: '/feed' });
  getFeed.mockRejectedValueOnce(error);
  mount();
  await screen.findByText('消息不存在（登录: 用户不存在） [MISSING]');
  const calls = getFeed.mock.calls.length;
  try {
    await act(() => setLocale('en', false));
    expect(screen.getByText('Message not found (登录: User not found) [MISSING]')).toBeVisible();
    expect(getFeed).toHaveBeenCalledTimes(calls);
    expect(error.message).toBe('消息不存在（登录: 用户不存在） [MISSING]');
  } finally {
    await act(() => setLocale('zh-CN', false));
  }
  expect(screen.getByText(error.message)).toBeVisible();
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_RULES, type DiscussionPage as Page, type FeedItem } from '@gonglun/core';
import DiscussionPage from '../pages/DiscussionPage';
import FeedPage from '../pages/FeedPage';
import { publishReaderPoints } from '../components/readerPoints';

const { api, auth } = vi.hoisted(() => ({
  api: { getDiscussion: vi.fn(), getPublicFeed: vi.fn(), getFeed: vi.fn(), createMessage: vi.fn(), createRelation: vi.fn(),
    withDiscussionBatch: vi.fn(), getCurrentRules: vi.fn() },
  auth: { user: null as { id: string; username: string } | null, loading: false },
}));
vi.mock('../api', () => ({ api }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
const owner = { id: 'a', username: '甲' };
const preview = (id: string): FeedItem => ({ id, excerpt: '正文 ' + id, author: owner, kind: '讨论', hasCorrections: false,
  createdAt: '', updatedAt: '', revision: 1, reasons: [], updates: [] });
const page = (id = 'root'): Page => ({
  message: { ...preview(id), content: '关于 ' + id }, responses: [], nextCursor: null, value: null,
  stance: { people: 4, status: 'open', result: null, endsAt: null, pro: { people: 3, points: 10, contributors: [] },
    con: { people: 1, points: 15, contributors: [{ username: '乙', points: 15 }] } },
});
function SignIn() { return <p>{useLocation().state.returnTo}</p>; }
function mount(url = '/discussion?msg=root') {
  return render(<MemoryRouter initialEntries={[url]}><Routes>
    <Route path="/" element={<FeedPage guest />} /><Route path="/discussion" element={<DiscussionPage />} />
    <Route path="/login" element={<SignIn />} />
  </Routes></MemoryRouter>);
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const budget = (available: number) => publishReaderPoints({ owner: owner.id, available, failed: false,
  timer: { waitSeconds: 1, remainingMs: 1000, refreshInMs: 1000000 } });
beforeEach(() => {
  vi.resetAllMocks(); sessionStorage.clear(); auth.user = null;
  api.getDiscussion.mockImplementation(async id => page(id));
  api.getCurrentRules.mockResolvedValue({ version: 1, parameters: DEFAULT_RULES });
  api.withDiscussionBatch.mockImplementation((_id, submit) => submit());
  api.createMessage.mockResolvedValue({ id: 'new-message' });
  api.createRelation.mockResolvedValue({ id: 'new-link' });
});
afterEach(() => { cleanup(); publishReaderPoints(null); sessionStorage.clear(); });

it('groups visible first-party links across pages, with a direct link for each reply and no personal requests for guests', async () => {
  const parent = preview('parent');
  const reply = (id: string) => ({ ...preview(id), inReplyTo: { message: parent, relation: 'reply' } });
  api.getPublicFeed.mockResolvedValueOnce({ mode: 'latest', items: [reply('a')], nextCursor: 'next' })
    .mockResolvedValueOnce({ mode: 'latest', items: [reply('b'), parent], nextCursor: null });
  mount('/');
  expect(await screen.findByText('正文 parent')).toHaveAttribute('href', '/discussion?msg=parent');
  fireEvent.click(button('加载更多'));
  expect(await screen.findByText('正文 b')).toHaveAttribute('href', '/discussion?msg=b');
  expect(screen.getAllByRole('article')).toHaveLength(1);
  expect(screen.getAllByText('正文 parent')).toHaveLength(1);
  expect(screen.getByText('正文 a')).toHaveAttribute('href', '/discussion?msg=a');
  expect(api.getFeed).not.toHaveBeenCalled();
  expect(screen.queryByText('减少此讨论')).toBeNull();
});

it('separates people, weights and value, and only reports a settled result when the ledger does', async () => {
  mount();
  expect(await screen.findByText('反对方领先 5 点 · 尚未结算')).toBeVisible();
  const region = screen.getByRole('region', { name: '参与情况' });
  expect(region).toHaveTextContent('支持 3 人人数反对 1 人');
  expect(region).toHaveTextContent('支持 10 点累计点数反对 15 点');
  fireEvent.click(screen.getByText('查看 4 位参与者的投入'));
  expect(within(region).getByText('乙')).toBeVisible();
  fireEvent.click(button('讨论价值'));
  expect(screen.getByText('还没有人评价讨论价值')).toBeVisible();
  fireEvent.click(button('立场'));
  const closed = page(); closed.stance!.status = 'settled'; closed.stance!.result = 'con';
  api.getDiscussion.mockResolvedValueOnce(closed);
  fireEvent.click(button('刷新讨论'));
  expect(await screen.findByText('本轮已结算，反对方胜出')).toBeVisible();
});

it('does not publish on login, balance changes or preview, and submits pinned text and link together on explicit confirmation', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '回复' }));
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '等证据' } });
  expect(await screen.findByText('发布需 20 点')).toBeVisible();
  fireEvent.click(button('预览回复'));
  fireEvent.click(screen.getByRole('link', { name: '登录后继续' }));
  expect(await screen.findByText('/discussion?msg=root&resume=1')).toBeVisible();
  cleanup(); auth.user = owner; budget(0); mount('/discussion?msg=root&resume=1');
  expect(await screen.findByLabelText('正文')).toHaveValue('等证据');
  expect(await screen.findByText(/还差 20 点，保持页面开启约 3 分 30 秒/)).toBeVisible();
  fireEvent.click(button('预览回复'));
  expect(button('确认发布 · 20 点')).toBeDisabled();
  act(() => budget(20));
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  fireEvent.click(button('确认发布 · 20 点'));
  await screen.findByText(/已公开发布/);
  expect(api.withDiscussionBatch).toHaveBeenCalledExactlyOnceWith('a', expect.any(Function));
  expect(api.createMessage).toHaveBeenCalledExactlyOnceWith('root', { content: '等证据', recommendation: 1, expectedRuleVersion: 1 });
  expect(api.createRelation).toHaveBeenCalledExactlyOnceWith('root', { relationType: 'REPLY', expectedRuleVersion: 1,
    recommendation: 1, sourceMessageId: 'new-message', targetRefs: [{ kind: 'message', messageId: 'root',
      reference: { messageId: 'root', revision: 1, context: { kind: 'MESSAGE' } } }] });
  fireEvent.click(button('回复'));
  expect(screen.queryByText(/已公开发布/)).toBeNull();
  expect(screen.getByLabelText('正文')).toHaveValue('');
});

it('can take a position without text and prices the optional reason independently', async () => {
  auth.user = owner; budget(2); mount();
  fireEvent.click(await screen.findByRole('button', { name: '反对' }));
  await screen.findByText('发布需 2 点');
  const reason = screen.getByLabelText('理由（可选）');
  fireEvent.change(reason, { target: { value: '会增加等待时间' } });
  expect(screen.getByText('发布需 20 点')).toBeVisible();
  fireEvent.change(reason, { target: { value: '' } });
  fireEvent.click(button('预览表态')); fireEvent.click(button('确认发布 · 2 点'));
  await screen.findByText(/已公开发布/);
  expect(api.createMessage).not.toHaveBeenCalled();
  expect(api.createRelation).toHaveBeenCalledWith('root', expect.objectContaining({ relationType: 'DISAGREE', wager: 1 }));
});

it('keeps drafts through rejection and requires a new preview after a rule or revision change', async () => {
  auth.user = owner; budget(100); mount();
  fireEvent.click(await screen.findByRole('button', { name: '回复' }));
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '保留我' } });
  await screen.findByText('发布需 20 点');
  fireEvent.click(button('预览回复'));
  api.getCurrentRules.mockResolvedValue({ version: 2, parameters: { ...DEFAULT_RULES, protocolFee: 2 } });
  api.withDiscussionBatch.mockRejectedValueOnce(Object.assign(new Error('收费已变'), { code: 'RULES_CHANGED' }));
  fireEvent.click(button('确认发布 · 20 点'));
  expect(await screen.findByText('发布需 22 点')).toBeVisible();
  expect(screen.getByLabelText('正文')).toHaveValue('保留我');
  fireEvent.click(button('预览回复'));
  const newer = page(); newer.message.revision = 2;
  api.getDiscussion.mockResolvedValueOnce(newer);
  fireEvent.click(button('刷新讨论'));
  expect(await screen.findByLabelText('正文')).toHaveValue('保留我');
  expect(screen.queryByText('确认发布 · 22 点')).toBeNull();
});

it('appends replies, opens individual threads and clears stale content when visibility changes', async () => {
  const reply = (id: string) => ({ ...preview(id), relationId: 'link-' + id, relation: 'reply' });
  api.getDiscussion.mockResolvedValueOnce({ ...page(), responses: [reply('a')], nextCursor: 'cursor' })
    .mockResolvedValueOnce({ ...page(), responses: [reply('b')] });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '加载更多回应' }));
  expect(await screen.findByText('正文 b')).toBeVisible();
  expect(api.getDiscussion).toHaveBeenLastCalledWith('root', 'cursor', expect.any(AbortSignal));
  expect(screen.getByText('正文 a')).toBeVisible();
  api.getDiscussion.mockRejectedValueOnce(Object.assign(new Error('已限制'), { status: 404 }));
  fireEvent.click(button('刷新讨论'));
  await waitFor(() => expect(screen.queryByText('正文 a')).toBeNull());
  expect(screen.queryByText('关于 root')).toBeNull();
});

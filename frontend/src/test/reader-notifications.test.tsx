import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_RULES, type DiscussionPage as Page, type FeedPreview, type NotificationItem } from '@gonglun/core';
import NotificationPanel from '../components/NotificationPanel';
import DiscussionPage from '../pages/DiscussionPage';

const { inbox, read, mark } = vi.hoisted(() => ({ inbox: vi.fn(), read: vi.fn(), mark: vi.fn() }));
vi.mock('../api/client', () => ({ getNotifications: inbox, markNotificationsSeen: mark }));
vi.mock('../api', () => ({ api: { getDiscussion: read } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me', username: '小艾' }, loading: false }) }));

const item: NotificationItem = {
  id: 17, sourceId: 'edge', targetId: 'original', actorId: 'lin', actorName: '林然', sourceRevision: 1,
  action: '回复了消息', excerpt: '周六我可以值班。', targetExcerpt: '能开放吗？', references: [], reasons: [], watchedIds: [],
  category: 'direct', kind: 'reply', groupKey: 'g', createdAt: '', seenAt: null, muted: false,
  discussionReply: { id: 'reply', revision: 2, targetRevision: 1 },
};
const parent: FeedPreview = { id: 'original', revision: 1, excerpt: item.targetExcerpt, author: { id: 'me', username: '小艾' },
  kind: '讨论', createdAt: '', updatedAt: '', hasCorrections: false };
const answer: Page = {
  message: { ...parent, id: 'reply', revision: 2, author: { id: 'lin', username: '林然' }, excerpt: item.excerpt, content: item.excerpt },
  inReplyTo: { relationId: 'edge', relationRevision: 1, relation: 'reply', message: parent },
  terms: DEFAULT_RULES, responses: [], nextCursor: null, stance: null, value: null,
};
function Browser({ owner }: { owner: string }) {
  const [open, setOpen] = useState(true);
  const { pathname, search, key } = useLocation();
  const navigate = useNavigate();
  return <>
    <output aria-label="当前地址" data-entry={key}>{pathname + search}</output>
    <button type="button" onClick={() => setOpen(true)}>再看通知</button>
    <button type="button" onClick={() => navigate(-1)}>后退</button>
    {open && <NotificationPanel owner={owner} revision={0} onClose={() => setOpen(false)} />}
    {pathname === '/discussion' && <DiscussionPage />}
  </>;
}
async function open(overrides: Partial<NotificationItem> = {}, path = '/?feed=mine', owner = 'me') {
  inbox.mockResolvedValue({ items: [{ ...item, ...overrides }], through: 19, unseenCount: 2, sequence: 48, nextCursor: null });
  render(<MemoryRouter initialEntries={[path]}><Browser owner={owner} /></MemoryRouter>);
  await screen.findByText(item.excerpt);
  expect(mark).not.toHaveBeenCalled();
}
const clickReply = () => fireEvent.click(screen.getByText(item.excerpt));
const paint = () => act(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
beforeEach(() => { vi.resetAllMocks(); mark.mockResolvedValue({ ok: true }); read.mockResolvedValue(answer); });
afterEach(() => { cleanup(); sessionStorage.clear(); });

it('opens just the verified reply from a reader inbox, then acknowledges that one notification after location', async () => {
  let finish!: (value: Page) => void;
  read.mockReturnValueOnce(new Promise<Page>(resolve => { finish = resolve; }));
  await open();
  clickReply();
  expect(screen.getByLabelText('当前地址').textContent).toBe('/discussion?msg=reply');
  expect(mark).not.toHaveBeenCalled();
  await act(async () => finish(answer));
  await screen.findByRole('heading', { name: item.excerpt });
  expect(screen.getByRole('link', { name: /查看上文/ })).toHaveAttribute('href', '/discussion?msg=original');
  await waitFor(() => expect(mark).toHaveBeenCalledExactlyOnceWith({ through: 17, ids: [17] }));
  fireEvent.click(screen.getByRole('button', { name: '刷新讨论' }));
  await paint();
  expect(mark).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: /返回讨论列表/ }));
  expect(screen.getByLabelText('当前地址').textContent).toBe('/?feed=mine');
});

it('reopens the current reply in place without losing the originating feed or pushing a duplicate history entry', async () => {
  await open({ seenAt: '2026-12-14' });
  clickReply();
  const article = await screen.findByRole('heading', { name: item.excerpt });
  const entry = screen.getByLabelText('当前地址').getAttribute('data-entry');
  expect(mark).not.toHaveBeenCalled();
  inbox.mockResolvedValue({ items: [item], through: 19, unseenCount: 1, sequence: 49, nextCursor: null });
  fireEvent.click(screen.getByRole('button', { name: '再看通知' }));
  fireEvent.click(await screen.findByRole('button', { name: /阅读回应/ }));
  expect(screen.getByLabelText('当前地址')).toHaveAttribute('data-entry', entry);
  await waitFor(() => expect(mark).toHaveBeenCalledExactlyOnceWith({ through: 17, ids: [17] }));
  expect(article).toBeInTheDocument();
  expect(article.closest('article')).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: /返回讨论列表/ }));
  expect(screen.getByLabelText('当前地址').textContent).toBe('/?feed=mine');
});

it('does not acknowledge a failed or abandoned read', async () => {
  read.mockRejectedValueOnce(new Error('暂时不可读'));
  let finish!: (value: Page) => void;
  read.mockReturnValueOnce(new Promise<Page>(resolve => { finish = resolve; }));
  await open();
  clickReply();
  await screen.findByText('暂时不可读');
  expect(mark).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  fireEvent.click(screen.getByRole('button', { name: '后退' }));
  await act(async () => finish(answer));
  await paint();
  expect(mark).not.toHaveBeenCalled();
});

it.each([
  ['reply revision', { message: { ...answer.message, revision: 3 } }],
  ['parent revision', { inReplyTo: { ...answer.inReplyTo, message: { ...parent, revision: 2 } } }],
  ['relationship', { inReplyTo: { ...answer.inReplyTo, relationId: 'other-edge' } }],
  ['relationship revision', { inReplyTo: { ...answer.inReplyTo, relationRevision: 2 } }],
  ['hidden parent', { inReplyTo: undefined }],
])('keeps the notification unseen on a changed %s', async (_name, change) => {
  read.mockResolvedValueOnce({ ...answer, ...change });
  await open();
  clickReply();
  await screen.findByText(/通知仍未标为已查看/);
  expect(mark).not.toHaveBeenCalled();
});

it.each([['other', null], ['me', '2026-12-14']])('does not acknowledge a different owner or an already viewed notice', async (owner, seenAt) => {
  await open({ seenAt }, '/', owner!);
  clickReply();
  await screen.findByRole('heading', { name: item.excerpt });
  await paint();
  expect(mark).not.toHaveBeenCalled();
});

it('keeps the discussion readable and offers a manual fallback if saving the seen state fails', async () => {
  mark.mockRejectedValueOnce(new Error('offline'));
  await open();
  clickReply();
  await screen.findByText(/在通知中手动标为已查看/);
  expect(screen.getByRole('heading', { name: item.excerpt })).toBeVisible();
});

it.each(['alternate', 'workbench', 'unverified', 'settlement', 'review'])('keeps workbench navigation for %s', async kind => {
  await open(kind === 'unverified' ? { discussionReply: undefined } : kind === 'settlement' ? { roundId: 'R' }
    : kind === 'review' ? { category: 'review' } : {}, kind === 'workbench' ? '/messages?sender=me' : '/');
  if (kind === 'alternate') fireEvent.click(screen.getByRole('button', { name: '工作台定位' }));
  else clickReply();
  expect(screen.getByLabelText('当前地址').textContent).toMatch(/^\/messages\?.*notificationSource=edge/);
  expect(mark).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_RULES, type DiscussionPage as Page, type FeedItem } from '@gonglun/core';
import { publishReaderPoints } from '../components/readerPoints';
import RetainedAppRoutes from '../components/RetainedAppRoutes';
import DiscussionPage from '../pages/DiscussionPage';
import FeedPage from '../pages/FeedPage';

const { api, auth } = vi.hoisted(() => ({
  auth: { user: null as { id: string; username: string } | null, loading: false },
  api: { getPublicFeed: vi.fn(), getFeed: vi.fn(), getDiscussion: vi.fn(), getCurrentRules: vi.fn(),
    withDiscussionBatch: vi.fn(), createMessage: vi.fn(), createRelation: vi.fn() },
}));
vi.mock('../api', () => ({ api }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));

const item = (id: string): FeedItem => ({ id, revision: 1, excerpt: '原文 ' + id, kind: '讨论', author: { id: 'other', username: '陈果' },
  createdAt: '', updatedAt: '', hasCorrections: false, reasons: [], updates: [] });
const page = (id: string, revision = 1): Page => ({
  message: { ...item(id), revision, content: '原文 ' + id }, responses: [], nextCursor: null,
  terms: DEFAULT_RULES, stance: null, value: null,
});
const actor = { id: 'writer', username: '林然' };
function balance(available: number) {
  act(() => publishReaderPoints({ owner: actor.id, available, failed: false,
    timer: { waitSeconds: 1, remainingMs: 1000, refreshInMs: 86400000 } }));
}
const button = (name: string) => screen.getByRole('button', { name });
const field = () => screen.getByLabelText('正文');
const enter = (value: string) => fireEvent.change(field(), { target: { value } });
const click = (name: string) => fireEvent.click(button(name));

// Use the application's actual retained pages. A plain <Routes> unmounts the
// first editor and cannot reproduce a stale paid preview on history traversal.
function BrowserControls() {
  const navigate = useNavigate();
  return <>
    <button onClick={() => navigate('/')}>浏览首页</button>
    <button onClick={() => navigate(-1)}>后退</button>
    <button onClick={() => navigate('/discussion?msg=one')}>重开原文</button>
  </>;
}
function mount(path = '/discussion?msg=one') {
  return render(<MemoryRouter initialEntries={[path]}><BrowserControls />
    <RetainedAppRoutes>
      <Route path="/" element={<FeedPage guest={!auth.user} />} />
      <Route path="/discussion" element={<DiscussionPage />} />
    </RetainedAppRoutes>
  </MemoryRouter>);
}
beforeEach(() => {
  vi.resetAllMocks(); sessionStorage.clear(); auth.user = actor;
  const feed = { mode: 'recommended', items: [item('one'), item('two')], nextCursor: null };
  api.getFeed.mockResolvedValue(feed);
  api.getPublicFeed.mockResolvedValue({ ...feed, mode: 'latest' });
  api.getDiscussion.mockImplementation(async id => page(id));
  api.getCurrentRules.mockResolvedValue({ version: 1, parameters: DEFAULT_RULES });
  api.withDiscussionBatch.mockImplementation((_id, submit) => submit());
  api.createMessage.mockResolvedValue({ id: 'response' });
  api.createRelation.mockResolvedValue({ id: 'link' });
  balance(20);
});
afterEach(() => { cleanup(); publishReaderPoints(null); sessionStorage.clear(); vi.restoreAllMocks(); });

async function prepareReply(text = '第一份方案') {
  fireEvent.click(await screen.findByRole('button', { name: '回复' }));
  enter(text);
  await screen.findByText('发布需 20 点');
  click('预览回复');
}
async function goHome() {
  click('浏览首页');
  await screen.findByRole('heading', { name: '值得继续的讨论' });
}

it('replaces a retained preview with the more recent edit before Back can authorize a charge', async () => {
  mount();
  await prepareReply();
  await goHome();
  click('重开原文');
  expect(await screen.findByLabelText('正文')).toHaveValue('第一份方案');
  enter('最终方案');
  click('后退');
  await screen.findByRole('heading', { name: '值得继续的讨论' });
  click('后退');
  await screen.findByRole('heading', { name: '原文 one' });
  expect(screen.queryByText('确认发布 · 20 点')).toBeNull();
  expect(field()).toHaveValue('最终方案');
  click('预览回复');
  fireEvent.click(await screen.findByRole('button', { name: '确认发布 · 20 点' }));
  await screen.findByText(/已公开发布/);
  expect(api.createMessage).toHaveBeenCalledExactlyOnceWith('root', expect.objectContaining({ content: '最终方案' }));
});

it('retires a paid preview when the page is parked even without a new edit, and verifies the latest price', async () => {
  mount();
  await prepareReply();
  await goHome();
  api.getCurrentRules.mockResolvedValue({ version: 2, parameters: { ...DEFAULT_RULES, protocolFee: 2 } });
  click('后退');
  await screen.findByRole('heading', { name: '原文 one' });
  expect(screen.queryByText(/确认发布/)).toBeNull();
  expect(field()).toHaveValue('第一份方案');
  await screen.findByText('发布需 22 点');
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('holds a single submission across two visits and does not revive its text after success', async () => {
  let finish!: () => void;
  api.withDiscussionBatch.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  mount();
  await prepareReply();
  click('确认发布 · 20 点');
  await goHome();
  click('重开原文');
  await screen.findByRole('heading', { name: '原文 one' });
  expect(screen.queryByRole('button', { name: '预览回复' })).toBeNull();
  expect(screen.getByText(/正在发布/)).toBeVisible();
  await act(async () => finish());
  await screen.findByRole('button', { name: '回复' });
  expect(screen.queryByLabelText('正文')).toBeNull();
  click('后退'); await screen.findByRole('heading', { name: '值得继续的讨论' }); click('后退');
  await screen.findByRole('heading', { name: '原文 one' });
  expect(screen.queryByText(/确认发布/)).toBeNull();
  expect(screen.queryByDisplayValue('第一份方案')).toBeNull();
  expect(api.withDiscussionBatch).toHaveBeenCalledTimes(1);
});

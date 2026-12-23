import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_RULES, type DiscussionPage as Page, type FeedItem } from '@gonglun/core';
import { publishReaderPoints } from '../components/readerPoints';
import { setLocale } from '../i18n/messages';
import type { CommandEnvelope } from '../api/commandBatch';
import RetainedAppRoutes from '../components/RetainedAppRoutes';
import DiscussionPage from '../pages/DiscussionPage';
import { shareAddress } from '../pages/discussion/DiscussionShare';
import FeedPage from '../pages/FeedPage';

const { api, auth } = vi.hoisted(() => ({
  auth: { user: null as { id: string; username: string } | null, loading: false },
  api: { getPublicFeed: vi.fn(), getFeed: vi.fn(), getDiscussion: vi.fn(), getCurrentRules: vi.fn(),
    withDiscussionBatch: vi.fn(), createMessage: vi.fn(), createRelation: vi.fn(),
    pendingDiscussion: vi.fn(), verifyDiscussion: vi.fn(), stopDiscussion: vi.fn() },
}));
vi.mock('../api', () => ({ api }));
vi.mock('../api/commandBatch', () => ({ pendingDiscussion: api.pendingDiscussion }));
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
    <button onClick={() => navigate('/discussion?msg=one&resume=1')}>重新核对草稿</button>
  </>;
}
function AccountEntry() {
  const { state, pathname } = useLocation();
  return <p>{pathname} → {state.returnTo}</p>;
}
function mount(path = '/discussion?msg=one') {
  return render(<MemoryRouter initialEntries={[path]}><BrowserControls />
    <RetainedAppRoutes>
      <Route path="/" element={<FeedPage guest={!auth.user} owner={auth.user?.id} />} />
      <Route path="/discussion" element={<DiscussionPage />} />
      <Route path="/login" element={<AccountEntry />} />
      <Route path="/register" element={<AccountEntry />} />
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
afterEach(async () => {
  cleanup(); publishReaderPoints(null); sessionStorage.clear(); vi.restoreAllMocks();
  await setLocale('zh-CN', false);
});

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

it('reformats a reply receipt across language changes during and after a single submission', async () => {
  let finish!: (id: string) => void;
  api.withDiscussionBatch.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve; }));
  mount();
  await prepareReply('保留这段回复');
  click('确认发布 · 20 点');
  await act(() => setLocale('en', false));
  await act(async () => finish('one'));
  const receipt = await screen.findByText(/Published publicly.*20 pts/);
  expect(receipt).toHaveTextContent('Reply');
  await act(() => setLocale('zh-CN', false));
  expect(receipt).toHaveTextContent('已公开发布。本次回复，共占用 20 点。');
  expect(api.withDiscussionBatch).toHaveBeenCalledTimes(1);
});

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
  let finish!: (id: string) => void;
  api.withDiscussionBatch.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve; }));
  mount();
  await prepareReply();
  click('确认发布 · 20 点');
  await goHome();
  click('重开原文');
  await screen.findByRole('heading', { name: '原文 one' });
  expect(screen.queryByRole('button', { name: '预览回复' })).toBeNull();
  expect(screen.getByText(/正在发布/)).toBeVisible();
  const reads = api.getDiscussion.mock.calls.length;
  await act(async () => finish('one'));
  await screen.findByRole('button', { name: '回复' });
  expect(screen.getByText(/已公开发布.*共占用 20 点/)).toBeVisible();
  expect(api.getDiscussion).toHaveBeenCalledTimes(reads + 1);
  expect(screen.queryByLabelText('正文')).toBeNull();
  click('后退'); await screen.findByRole('heading', { name: '值得继续的讨论' }); click('后退');
  await screen.findByRole('heading', { name: '原文 one' });
  expect(screen.queryByText(/确认发布/)).toBeNull();
  expect(screen.queryByDisplayValue('第一份方案')).toBeNull();
  expect(api.withDiscussionBatch).toHaveBeenCalledTimes(1);
});

it('finds a private draft outside the current feed page and reopens the exact revision for editing', async () => {
  mount('/discussion?msg=older');
  await prepareReply('只有我能看到的提议');
  await goHome();
  expect(screen.queryByText('只有我能看到的提议')).toBeNull();
  expect(api.getDiscussion).toHaveBeenCalledTimes(1);
  click('我的草稿 1');
  expect(screen.getByText('只有我能看到的提议')).toBeVisible();
  const link = screen.getByRole('link', { name: '继续编辑回复' });
  expect(link).toHaveAttribute('href', '/discussion?msg=older');
  fireEvent.click(link);
  expect(await screen.findByLabelText('正文')).toHaveValue('只有我能看到的提议');
  expect(screen.queryByText(/确认发布/)).toBeNull();
  click('预览回复');
  fireEvent.click(await screen.findByRole('button', { name: '确认发布 · 20 点' }));
  await screen.findByText(/已公开发布/);
  click('← 返回讨论列表');
  await screen.findByRole('heading', { name: '值得继续的讨论' });
  expect(screen.queryByRole('button', { name: /我的草稿/ })).toBeNull();
  expect(api.createMessage).toHaveBeenCalledTimes(1);
});

it('keeps earlier local drafts separate by owner, ignores broken entries and confirms a single discard', async () => {
  const stash = (owner: string | null, target: string | null, content: string) => {
    const key = 'gonglun:discussion-draft:' + JSON.stringify([owner, target]);
    sessionStorage.setItem(key, JSON.stringify({ action: target ? 'reply' : 'start', content, points: '1' }));
    return key;
  };
  const mine = stash('writer', 'one', '以前的内容');
  const other = stash('writer', null, '新议题');
  const theirs = stash('someone-else', 'one', '其他账号的内容');
  const guest = stash(null, 'one', '访客的内容');
  sessionStorage.setItem('gonglun:discussion-draft:["writer","broken"]', '{');
  sessionStorage.setItem('gonglun:discussion-draft:[', '{}');
  mount('/');
  await screen.findByRole('link', { name: '原文 one' });
  click('我的草稿 2');
  expect(screen.queryByText(/其他账号的内容|访客的内容/)).toBeNull();
  expect(screen.getByRole('link', { name: '继续起草讨论' })).toHaveAttribute('href', '/discussion?new=1');
  const first = within(screen.getByText('以前的内容').closest('li')!);
  fireEvent.click(first.getByRole('button', { name: '删除' }));
  fireEvent.click(first.getByRole('button', { name: '保留' }));
  expect(sessionStorage.getItem(mine)).toBeTruthy();
  fireEvent.click(first.getByRole('button', { name: '删除' }));
  fireEvent.click(first.getByRole('button', { name: '确认删除' }));
  expect(button('我的草稿 1')).toBeVisible();
  expect(sessionStorage.getItem(mine)).toBeNull();
  for (const key of [other, theirs, guest]) expect(sessionStorage.getItem(key)).toBeTruthy();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  cleanup(); auth.user = null; mount('/');
  await screen.findByRole('link', { name: '原文 one' });
  click('我的草稿 1');
  expect(screen.getByText('访客的内容')).toBeVisible();
  expect(screen.queryByText(/新议题|其他账号的内容/)).toBeNull();
});

it('recovers the complete private text on the homepage even if a topic becomes unavailable', async () => {
  const text = '只在草稿里保存的文字。'.repeat(60);
  mount(); await prepareReply(text); await goHome();
  api.getDiscussion.mockRejectedValue(Object.assign(new Error('这条内容暂时无法查看'), { status: 404 }));
  fireEvent.click(screen.getByRole('link', { name: '继续上次编辑' }));
  await screen.findByText('这条内容暂时无法查看');
  click('后退');
  await screen.findByRole('heading', { name: '值得继续的讨论' });
  click('我的草稿 1');
  click('取回文字');
  expect(screen.getByRole('textbox', { name: '草稿全文' })).toHaveValue(text);
  expect(api.createMessage).not.toHaveBeenCalled();
});

it('requires a fresh acknowledgement before a saved reason can be applied to a new version', async () => {
  mount();
  await prepareReply('这个判断只针对上一版');
  await goHome();
  api.getDiscussion.mockResolvedValue(page('one', 2));
  click('重开原文');
  expect(await screen.findByLabelText('正文')).toHaveValue('这个判断只针对上一版');
  expect(screen.getByText(/草稿针对第 1 版/)).toBeVisible();
  expect(button('预览回复')).toBeDisabled();
  enter('我已修改判断');
  expect(button('预览回复')).toBeDisabled();
  click('已核对第 2 版');
  click('预览回复');
  expect(screen.getByText('回应 陈果 的原文 · 第 2 版')).toBeVisible();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: '确认发布 · 20 点' }));
  await screen.findByText(/已公开发布/);
  expect(api.createRelation).toHaveBeenCalledWith('root', expect.objectContaining({
    targetRefs: [expect.objectContaining({ reference: expect.objectContaining({ revision: 2 }) })],
  }));
});

it('identifies a target from visible feed data without storing its title or requesting missing topics', async () => {
  mount();
  await prepareReply('我会记下这个结论');
  await goHome();
  await screen.findByRole('link', { name: '原文 one' });
  click('我的草稿 1');
  const shelf = within(screen.getByRole('region', { name: '本标签页的草稿' }));
  expect(shelf.getByText('原文 one')).toBeVisible();
  expect(JSON.stringify(sessionStorage)).not.toContain('原文 one');
  expect(api.getDiscussion).toHaveBeenCalledTimes(1);
});

const reminder = () => screen.getByRole('complementary', { name: '草稿点数提醒' });

it('reads another discussion while earning, then resumes the exact draft at the live price without publishing', async () => {
  balance(0); mount();
  await prepareReply('先看大家的理由');
  click('先去读讨论');
  await screen.findByRole('heading', { name: '值得继续的讨论' });
  expect(reminder()).toHaveTextContent('还差 20 点');
  expect(reminder()).toHaveTextContent('约 3 分 30 秒');
  expect(reminder()).not.toHaveTextContent('先看大家的理由');
  expect(within(reminder()).getByRole('progressbar')).toHaveAttribute('max', '20');
  const calls = api.getCurrentRules.mock.calls.length;
  fireEvent.click(await screen.findByRole('link', { name: '原文 two' }));
  await screen.findByRole('heading', { name: '原文 two' });
  balance(17);
  expect(reminder()).toHaveTextContent('还差 3 点');
  expect(within(reminder()).getByRole('progressbar')).toHaveAttribute('value', '17');
  balance(20);
  expect(reminder()).toHaveTextContent('已达到预估的 20 点');
  balance(18);
  expect(reminder()).toHaveTextContent('还差 2 点');
  balance(20);
  expect(api.getCurrentRules).toHaveBeenCalledTimes(calls);
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  api.getCurrentRules.mockResolvedValue({ version: 2, parameters: { ...DEFAULT_RULES, protocolFee: 2 } });
  const resume = within(reminder()).getByRole('link', { name: '返回草稿' });
  expect(resume).toHaveAttribute('href', '/discussion?msg=one');
  fireEvent.click(resume);
  await screen.findByText('发布需 22 点');
  expect(field()).toHaveValue('先看大家的理由');
  expect(screen.queryByText(/确认发布/)).toBeNull();
  expect(screen.getByText(/上次预估为 20 点/)).toBeVisible();
  expect(screen.queryByRole('complementary', { name: '草稿点数提醒' })).toBeNull();
  click('预览回复');
  expect(button('确认发布 · 22 点')).toBeDisabled();
  balance(22);
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  click('确认发布 · 22 点');
  await screen.findByText(/已公开发布/);
  expect(api.withDiscussionBatch).toHaveBeenCalledTimes(1);
  expect(api.createMessage).toHaveBeenCalledWith('root', expect.objectContaining({ content: '先看大家的理由', expectedRuleVersion: 2 }));
});

it('keeps one editor per writer and drops a paid preview when the active account changes', async () => {
  const diagnostics = vi.spyOn(console, 'error');
  const editor = () => <MemoryRouter initialEntries={['/discussion?new=1']}><DiscussionPage /></MemoryRouter>;
  const { rerender } = render(editor());
  await screen.findByText('发布需 18 点');
  enter('林然的周末提议');
  click('预览讨论');
  expect(button('确认发布 · 18 点')).toBeEnabled();

  auth.user = { id: 'other', username: '陈果' };
  rerender(editor());
  expect(field()).toHaveValue('');
  expect(screen.queryByText('林然的周末提议')).toBeNull();
  enter('陈果的草稿');
  auth.user = actor;
  rerender(editor());
  await screen.findByText('发布需 18 点');
  expect(field()).toHaveValue('林然的周末提议');
  expect(screen.queryByRole('button', { name: /确认发布/ })).toBeNull();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  expect(diagnostics.mock.calls.some(args => String(args[0]).includes('same key'))).toBe(false);
});

it('keeps a reminder scoped to the current account and tab, and lets the user stop it without discarding the draft', async () => {
  balance(0); mount('/discussion?new=1');
  await screen.findByText('发布需 18 点');
  expect(screen.queryByText('先去读讨论')).toBeNull();
  enter('邀请大家提议下个月的主题');
  click('先去读讨论');
  await screen.findByRole('heading', { name: '值得继续的讨论' });
  expect(reminder()).toHaveTextContent('还差 18 点');
  cleanup(); auth.user = { id: 'b', username: '其他账号' }; mount('/');
  await screen.findByRole('heading', { name: '值得继续的讨论' });
  expect(screen.queryByRole('complementary', { name: '草稿点数提醒' })).toBeNull();
  expect(screen.queryByText('我的草稿')).toBeNull();
  cleanup(); auth.user = actor; balance(18); mount('/');
  expect(reminder()).toHaveTextContent('已达到预估的 18 点');
  expect(within(reminder()).getByRole('link')).toHaveAttribute('href', '/discussion?new=1');
  click('关闭点数提醒');
  expect(screen.queryByRole('complementary', { name: '草稿点数提醒' })).toBeNull();
  expect(button('我的草稿 1')).toBeVisible();
  cleanup(); mount('/');
  expect(screen.queryByRole('complementary', { name: '草稿点数提醒' })).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: '继续上次编辑' }));
  expect(await screen.findByLabelText('正文')).toHaveValue('邀请大家提议下个月的主题');
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('never offers an automatic command or navigates away when saving the reminder fails', async () => {
  balance(0); mount(); await prepareReply('请留住这段文字');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage full'); });
  click('先去读讨论');
  expect(await screen.findByText(/提醒未保存/)).toBeVisible();
  expect(screen.getByText('请留住这段文字')).toBeVisible();
  balance(20);
  expect(screen.queryByText('先去读讨论')).toBeNull();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('keeps the omission choice and stake when returning, and drops the reminder if the draft is removed', async () => {
  balance(0); mount();
  fireEvent.click(await screen.findByRole('button', { name: '支持' }));
  fireEvent.change(screen.getByLabelText('理由（可选）'), { target: { value: '这句话不随票发出' } });
  fireEvent.change(screen.getByLabelText('支持投入 点'), { target: { value: '6' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /一并发布理由/ }));
  await screen.findByText('发布需 7 点');
  click('先去读讨论');
  await screen.findByRole('heading', { name: '值得继续的讨论' });
  expect(reminder()).toHaveTextContent('还差 7 点');
  fireEvent.click(within(reminder()).getByRole('link'));
  expect(await screen.findByLabelText('理由（可选）')).toHaveValue('这句话不随票发出');
  expect(screen.getByLabelText('支持投入 点')).toHaveValue('6');
  expect(screen.getByRole('checkbox', { name: /一并发布理由/ })).not.toBeChecked();
  fireEvent.click(await screen.findByRole('button', { name: '先去读讨论' }));
  await screen.findByRole('heading', { name: '值得继续的讨论' });
  click('我的草稿 1'); click('删除'); click('确认删除');
  expect(screen.queryByRole('complementary', { name: '草稿点数提醒' })).toBeNull();
  expect(JSON.stringify(sessionStorage)).not.toContain('gonglun:discussion-reminder:');
  expect(api.createRelation).not.toHaveBeenCalled();
});

it('explains switching to another draft and preserves both independent texts', async () => {
  balance(0); mount();
  await prepareReply('第一条内容');
  click('先去读讨论');
  fireEvent.click(await screen.findByRole('link', { name: '原文 two' }));
  await prepareReply('第二条内容');
  expect(within(reminder()).getByRole('link')).toHaveAttribute('href', '/discussion?msg=one');
  click('改为提醒这份草稿');
  await screen.findByRole('heading', { name: '值得继续的讨论' });
  expect(within(reminder()).getByRole('link')).toHaveAttribute('href', '/discussion?msg=two');
  click('我的草稿 2');
  expect(screen.getByText('第一条内容')).toBeVisible();
  expect(screen.getByText('第二条内容')).toBeVisible();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('never treats a transient storage read failure as a deliberate discard on browser Back', async () => {
  mount();
  await prepareReply('暂时读不到也要保留');
  await goHome();
  const read = Storage.prototype.getItem;
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
    if (key.startsWith('gonglun:discussion-draft:')) throw new Error('storage unavailable');
    return read.call(this, key);
  });
  click('后退');
  await screen.findByRole('heading', { name: '原文 one' });
  expect(screen.queryByText(/确认发布/)).toBeNull();
  expect(field()).toHaveValue('暂时读不到也要保留');
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it.each([
  ['先登录', '/login', '回复', ''],
  ['直接注册', '/register', '补充依据', '仅我可见的资料'],
] as const)('offers %s before preview to earn while writing and restores the chosen action without exposing the text',
async (label, route, action, content) => {
  auth.user = null; mount();
  fireEvent.click(await screen.findByRole('button', { name: action }));
  if (content) enter(content);
  await screen.findByText('发布需 20 点');
  expect(screen.getByText(/新账号.*20 点.*3 分 30 秒/)).toBeVisible();
  const early = screen.getByRole('link', { name: label });
  expect(early).toHaveAttribute('href', route);
  fireEvent.click(early);
  expect(await screen.findByText(route + ' → /discussion?msg=one&resume=1')).toBeVisible();
  cleanup(); auth.user = actor; balance(0); mount('/discussion?msg=one&resume=1');
  await screen.findByText('发布需 20 点');
  expect(button(action)).toHaveAttribute('aria-pressed', 'true');
  expect(field()).toHaveValue(content);
  expect(screen.queryByText(/确认发布/)).toBeNull();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('preserves an existing account draft when signing in from an empty editor', async () => {
  mount(); await prepareReply('此前的草稿');
  cleanup(); auth.user = null; mount();
  fireEvent.click(await screen.findByRole('button', { name: '补充依据' }));
  fireEvent.click(await screen.findByRole('link', { name: '先登录' }));
  cleanup(); auth.user = actor; mount('/discussion?msg=one&resume=1');
  expect(await screen.findByLabelText('正文')).toHaveValue('此前的草稿');
  expect(field()).toBeEnabled();
  expect(button('回复')).toHaveAttribute('aria-pressed', 'true');
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('uses active initial points for the first-time estimate without gating a guest preview', async () => {
  auth.user = null;
  api.getCurrentRules.mockResolvedValue({ version: 3, parameters: { ...DEFAULT_RULES, initialGrant: 16 } });
  mount('/discussion?new=1');
  await screen.findByText('发布需 18 点');
  expect(screen.getByText(/新账号.*18 点.*约 3 秒/)).toBeVisible();
  enter('建议下周试行');
  click('预览讨论');
  expect(screen.getByText('建议下周试行')).toBeVisible();
  expect(screen.getByRole('link', { name: '直接注册' })).toHaveAttribute('href', '/register');
  expect(screen.getByRole('link', { name: '登录后继续' })).toHaveAttribute('href', '/login');
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('offers a head start before writing and previews the same title and paragraphs readers will see', async () => {
  auth.user = null;
  mount('/discussion?new=1');
  const price = await screen.findByText('发布需 18 点');
  const register = screen.getByRole('link', { name: '直接注册' });
  for (const entry of [price, register, screen.getByText(/新账号.*约 2 分 51 秒/)]) {
    expect(entry.compareDocumentPosition(field()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  fireEvent.click(screen.getByText('写作参考'));
  expect(field()).toHaveValue('');
  expect(button('预览讨论')).toBeDisabled();
  const draft = '  周末要不要开放阅览室？\n\n每周两人轮班。\n\n先试行四周。  ';
  enter(draft);
  click('预览讨论');
  const article = screen.getByRole('article', { name: '讨论预览' });
  expect(within(article).getByRole('heading')).toHaveTextContent('周末要不要开放阅览室？');
  expect(article.querySelector('.discussion-body')?.textContent).toBe('每周两人轮班。\n\n先试行四周。');
  expect(article).toHaveFocus();
  click('继续编辑');
  expect(field()).toHaveValue(draft);
  expect(field()).toHaveFocus();
  fireEvent.click(register);
  expect(await screen.findByText('/register → /discussion?new=1&resume=1')).toBeVisible();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('keeps an overlong first line in the preview body and updates the point meter without moving the caret', async () => {
  balance(7);
  mount('/discussion?new=1');
  await screen.findByText('发布需 18 点');
  const meter = screen.getByRole('progressbar', { name: '发布点数' });
  expect(meter).toHaveAttribute('value', '7');
  expect(meter).toHaveAttribute('max', '18');
  const first = '问'.repeat(85);
  enter(first + '\n背景');
  click('预览讨论');
  expect(screen.getByRole('heading', { name: first })).toBeVisible();
  expect(button('确认发布 · 18 点')).toBeDisabled();
  click('继续编辑');
  const full = first + '？\n背景';
  enter(full);
  expect(screen.getByText(/第一行超过/)).toBeVisible();
  (field() as HTMLTextAreaElement).setSelectionRange(2, 2);
  balance(19);
  expect(field()).toHaveFocus();
  expect((field() as HTMLTextAreaElement).selectionStart).toBe(2);
  expect(screen.getByText(/预计剩余 1 点/)).toBeVisible();
  click('预览讨论');
  const article = screen.getByRole('article', { name: '讨论预览' });
  expect(within(article).getByRole('heading')).toHaveTextContent('林然 的讨论');
  expect(article.querySelector('.discussion-body')?.textContent).toBe(full);
  expect(button('确认发布 · 18 点')).toBeEnabled();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  expect(api.getCurrentRules).toHaveBeenCalledTimes(1);
});

it('lets a writer review the end or return to the same caret from a tall preview without authorizing payment', async () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(1600);
  mount('/discussion?new=1');
  await screen.findByText('发布需 18 点');
  const draft = '怎么运营图书角？\n' + '先招募志愿者。\n'.repeat(40);
  enter(draft);
  (field() as HTMLTextAreaElement).setSelectionRange(4, 6);
  fireEvent.blur(field());
  click('预览讨论');
  click('跳到文末');
  expect(screen.getByRole('group', { name: '预览操作' })).toHaveFocus();
  expect(button('确认发布 · 18 点')).not.toHaveFocus();
  click('返回修改');
  expect(field()).toHaveFocus();
  expect(field()).toHaveValue(draft);
  expect((field() as HTMLTextAreaElement).selectionStart).toBe(4);
  expect((field() as HTMLTextAreaElement).selectionEnd).toBe(6);
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('jumps between a long original and its responses without navigating or refetching, with no controls for a short read', async () => {
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(1200);
  api.getDiscussion.mockResolvedValue({ ...page('one'), message: { ...item('one'), content: '标题\n一篇文章' } });
  mount();
  await screen.findByRole('heading', { name: '标题' });
  click('跳到回应');
  expect(screen.getByRole('region', { name: '回应' })).toHaveFocus();
  click('回到原文');
  expect(screen.getByRole('article')).toHaveFocus();
  height.mockReturnValue(100);
  fireEvent(window, new Event('resize'));
  expect(screen.queryByRole('button', { name: '跳到回应' })).toBeNull();
  expect(screen.queryByRole('button', { name: '回到原文' })).toBeNull();
  expect(api.getDiscussion).toHaveBeenCalledTimes(1);
});

it('does not promise a waiting time without a verified starting balance', async () => {
  auth.user = null;
  api.getCurrentRules.mockResolvedValue({ version: 3, parameters: { ...DEFAULT_RULES, initialGrant: undefined } });
  mount('/discussion?new=1');
  await screen.findByText('发布需 18 点');
  expect(screen.queryByText(/新账号.*秒/)).toBeNull();
  expect(screen.getByRole('link', { name: '直接注册' })).toBeVisible();
});

it.each([
  ['支持', 1, 1, true, 2, 20, 20, 22],
  ['反对', 6, 3, false, 9, 13, 8, 17],
] as const)('previews an affordable %s alone, discloses both totals, and never sends a skipped reason',
async (action, stake, protocolFee, review, alone, together, reply, separate) => {
  api.getCurrentRules.mockResolvedValue({ version: 3, parameters: { ...DEFAULT_RULES, protocolFee,
    moderation: { ...DEFAULT_RULES.moderation, enabled: review } } });
  balance(alone); mount();
  fireEvent.click(await screen.findByRole('button', { name: action }));
  fireEvent.change(screen.getByLabelText('理由（可选）'), { target: { value: '这份理由先保留' } });
  fireEvent.change(screen.getByLabelText(action + '投入 点'), { target: { value: String(stake) } });
  await screen.findByText('发布需 ' + together + ' 点');
  click('预览表态');
  expect(button('确认发布 · ' + together + ' 点')).toBeDisabled();
  expect(screen.getByText('这份理由先保留')).toBeVisible();
  expect(screen.getByText(new RegExp('普通回复.*再需 ' + reply + ' 点.*两次共 ' + separate + ' 点.*一起发共 ' + together + ' 点'))).toBeVisible();
  click('预览只表态 · ' + alone + ' 点');
  expect(screen.queryByText('这份理由先保留')).toBeNull();
  expect(screen.getByText(/本次只表态，理由不会发布/)).toBeVisible();
  expect(button('确认发布 · ' + alone + ' 点')).toBeEnabled();
  click('预览附理由 · ' + together + ' 点');
  expect(screen.getByText('这份理由先保留')).toBeVisible();
  click('预览只表态 · ' + alone + ' 点');
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  click('确认发布 · ' + alone + ' 点');
  const receipt = await screen.findByText(/已公开发布/);
  await act(() => setLocale('en', false));
  expect(receipt).toHaveTextContent(action === '支持' ? 'Support 1 pt.' : 'Oppose 6 pts.');
  expect(receipt).toHaveTextContent(alone + ' pts. Your reason was left out. You can continue editing under Reply.');
  await act(() => setLocale('zh-CN', false));
  expect(receipt).toHaveTextContent('本次' + action + ' ' + stake + ' 点，共占用 ' + alone + ' 点。理由未发布。');
  expect(api.createMessage).not.toHaveBeenCalled();
  expect(api.createRelation).toHaveBeenCalledExactlyOnceWith('root', {
    relationType: action === '支持' ? 'AGREE' : 'DISAGREE', expectedRuleVersion: 3, wager: stake, targetRefs: expect.any(Array),
  });
  await goHome();
  click('我的草稿 1');
  const shelf = within(screen.getByRole('region', { name: '本标签页的草稿' }));
  expect(shelf.getByText('这份理由先保留')).toBeVisible();
  fireEvent.click(shelf.getByRole('link', { name: '继续编辑回复' }));
  expect(await screen.findByLabelText('正文')).toHaveValue('这份理由先保留');
  expect(button('回复')).toHaveAttribute('aria-pressed', 'true');
  await screen.findByText('发布需 ' + reply + ' 点');
  expect(api.createRelation).toHaveBeenCalledTimes(1);
});

it('does not steer a normal reply into voting or advertise immediate payment without the required points', async () => {
  balance(0); mount(); await prepareReply();
  expect(screen.queryByRole('button', { name: /预览只表态/ })).toBeNull();
  click('支持'); click('预览表态');
  expect(screen.queryByRole('button', { name: /预览只表态/ })).toBeNull();
  balance(2);
  expect(button('预览只表态 · 2 点')).toBeEnabled();
  balance(20);
  expect(screen.queryByRole('button', { name: /预览只表态/ })).toBeNull();
  expect(button('确认发布 · 20 点')).toBeEnabled();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('leaves room for both the ready draft and the wrapped feed update when jumping to changes', async () => {
  balance(0); mount();
  await prepareReply();
  click('先去读讨论');
  await screen.findByRole('link', { name: '原文 one' });
  balance(20);
  api.getFeed.mockResolvedValueOnce({ mode: 'recommended', items: [item('two'), item('one')], nextCursor: null });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  const jump = await screen.findByRole('button', { name: '查看前列变化' });
  const stack = reminder().closest('.feed-live-stack')!;
  expect(stack).toContainElement(jump);
  expect(reminder()).toHaveAttribute('data-ready', 'true');
  const list = document.querySelector('.feed-list')!;
  let scroll = 700;
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scroll);
  vi.spyOn(window, 'scrollTo').mockImplementation(((options: ScrollToOptions) => { scroll = options.top ?? 0; }) as typeof window.scrollTo);
  vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => ({ top: 520 - scroll } as DOMRect));
  vi.spyOn(stack, 'getBoundingClientRect').mockReturnValue({ height: 168 } as DOMRect);
  fireEvent.click(jump);
  expect(list.getBoundingClientRect().top).toBeGreaterThan(176);
  expect(list.getBoundingClientRect().top).toBeLessThan(215);
});

it('does not promote a price check to a saved stance ahead of actual writing', async () => {
  mount();
  await prepareReply('仍在编辑的建议');
  await goHome();
  fireEvent.click(await screen.findByRole('link', { name: '原文 two' }));
  fireEvent.click(await screen.findByRole('button', { name: '支持' }));
  await screen.findByText('发布需 2 点');
  click('收起');
  await goHome();
  expect(screen.getByRole('link', { name: '继续上次编辑' })).toHaveAttribute('href', '/discussion?msg=one');
  expect(button('我的草稿 1')).toBeVisible();
  expect(sessionStorage.getItem('gonglun:discussion-draft:["writer","two"]')).toBeNull();
});

it('keeps an intentional one-point stance through a preview and a separate reminder without repeating the shortcut', async () => {
  balance(0); mount();
  fireEvent.click(await screen.findByRole('button', { name: '反对' }));
  await screen.findByText('发布需 2 点');
  click('预览表态');
  click('继续编辑');
  await goHome();
  fireEvent.click(screen.getByRole('link', { name: '继续上次编辑' }));
  expect(await screen.findByLabelText('反对投入 点')).toHaveValue('1');
  fireEvent.click(await screen.findByRole('button', { name: '先去读讨论' }));
  await screen.findByRole('heading', { name: '值得继续的讨论' });
  expect(screen.queryByRole('link', { name: '继续上次编辑' })).toBeNull();
  expect(within(reminder()).getByRole('link')).toHaveAttribute('href', '/discussion?msg=one');
  click('我的草稿 1');
  expect(screen.getByText('已设置点数提醒')).toBeVisible();
  click('删除'); click('确认删除');
  expect(JSON.stringify(sessionStorage)).not.toContain('gonglun:discussion-reminder:');
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('can save an unedited minimum vote explicitly while waiting, and keeps a different latest draft shortcut', async () => {
  balance(0); mount();
  fireEvent.click(await screen.findByRole('button', { name: '支持' }));
  fireEvent.click(await screen.findByRole('button', { name: '先去读讨论' }));
  fireEvent.click(await screen.findByRole('link', { name: '原文 two' }));
  await prepareReply('第二条的回复');
  await goHome();
  expect(screen.getByRole('link', { name: '继续上次编辑' })).toHaveAttribute('href', '/discussion?msg=two');
  expect(within(reminder()).getByRole('link')).toHaveAttribute('href', '/discussion?msg=one');
  click('我的草稿 2');
  expect(screen.getByText('已设置点数提醒').closest('li')).toHaveTextContent('支持 · 1 点');
  click('关闭点数提醒');
  expect(screen.queryByText('已设置点数提醒')).toBeNull();
  expect(button('我的草稿 2')).toBeVisible();
});

function ownArticle(id: string, content: string, publiclyReadable = true): Page {
  const source = page(id);
  return { ...source, publiclyReadable, message: { ...source.message, author: actor, content } };
}

it('keeps the deployed hash prefix but discards document parameters and draft intents when sharing', () => {
  const current = 'https://host.example/community/?local=1#/discussion?msg=one&resume=1&intent=follow';
  expect(shareAddress('#/discussion?msg=one', current)).toBe('https://host.example/community/#/discussion?msg=one');
  expect(shareAddress('/community/discussion?msg=one', current)).toBe('https://host.example/community/discussion?msg=one');
});

it('keeps a new receipt above a long original and only copies its public title and canonical address on request', async () => {
  userEvent.setup();
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  api.getDiscussion.mockResolvedValue(ownArticle('response', '是谁在照看图书角？\n' + '志愿者轮班。\n'.repeat(150)));
  mount('/discussion?new=1&resume=1');
  await screen.findByText('发布需 18 点');
  enter('尚未核对的本地文字');
  click('预览讨论'); click('确认发布 · 18 点');
  const notice = await screen.findByText(/讨论已发布.*18 点/);
  await act(() => setLocale('en', false));
  expect(notice).toHaveTextContent(/Discussion published.*18 pts/);
  await act(() => setLocale('zh-CN', false));
  expect(notice).toHaveTextContent(/讨论已发布.*18 点/);
  expect(screen.getByRole('link', { name: /查看我的发言/ })).toHaveAttribute('href', '/?feed=mine');
  const title = await screen.findByRole('heading', { name: '是谁在照看图书角？' });
  expect(notice.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(copy).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: '复制邀请' }));
  await screen.findByText('邀请已复制');
  const address = new URL('/discussion?msg=response', location.href).href;
  expect(copy).toHaveBeenCalledExactlyOnceWith('邀请你一起讨论「是谁在照看图书角？」\n' + address);
  click('关闭发布提示');
  expect(screen.queryByText(/讨论已发布/)).toBeNull();
  click('复制分享链接');
  await screen.findByText('链接已复制');
  expect(copy).toHaveBeenLastCalledWith(address);
  expect(api.withDiscussionBatch).toHaveBeenCalledTimes(1);
});

it('lets authors copy an invitation manually on return and removes the invitation on loss of guest access', async () => {
  userEvent.setup();
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
  api.getDiscussion.mockResolvedValueOnce(ownArticle('one', '一'.repeat(90) + '\n正文'))
    .mockResolvedValueOnce(ownArticle('one', '不公开的原文', false));
  mount('/discussion?msg=one&resume=1&intent=follow');
  fireEvent.click(await screen.findByRole('button', { name: '复制邀请' }));
  const area = await screen.findByLabelText('手动复制邀请');
  expect(area).toHaveValue('邀请你一起讨论「林然 的讨论」\n' + new URL('/discussion?msg=one', location.href).href);
  expect(screen.queryByText('邀请已复制')).toBeNull();
  click('刷新讨论');
  await screen.findByRole('heading', { name: '不公开的原文' });
  expect(screen.queryByLabelText('手动复制邀请')).toBeNull();
  expect(screen.queryByRole('button', { name: /复制邀请|复制分享链接/ })).toBeNull();
  expect(screen.getByText(/暂不对访客开放/)).toBeVisible();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('shows the actual publication outcome even if the new permalink fails to load', async () => {
  api.getDiscussion.mockRejectedValueOnce(new Error('网络中断'));
  mount('/discussion?new=1');
  await screen.findByText('发布需 18 点');
  enter('给社区增加读书日');
  click('预览讨论'); click('确认发布 · 18 点');
  await screen.findByText('网络中断');
  expect(screen.getByText(/讨论已发布.*18 点/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /复制邀请|确认发布/ })).toBeNull();
  click('重新加载');
  await screen.findByRole('heading', { name: '原文 response' });
  expect(screen.queryByRole('button', { name: '复制邀请' })).toBeNull();
  expect(api.withDiscussionBatch).toHaveBeenCalledTimes(1);
});

it('keeps a new draft locked if Back reopens its editor before a confirmed request finishes', async () => {
  let finish!: (id: string) => void;
  api.withDiscussionBatch.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve; }));
  mount('/discussion?new=1');
  await screen.findByText('发布需 18 点');
  enter('正在发送的提议');
  click('预览讨论'); click('确认发布 · 18 点');
  await goHome();
  click('后退');
  await screen.findByText('发布需 18 点');
  expect(field()).toHaveValue('正在发送的提议');
  expect(field()).toBeDisabled();
  expect(screen.getByRole('button', { name: '正在发布…' })).toBeDisabled();
  await act(async () => finish('new-topic'));
  expect(await screen.findByText(/讨论已发布.*18 点/)).toBeVisible();
  expect(api.withDiscussionBatch).toHaveBeenCalledTimes(1);
});

it('reports a completed new discussion on the current feed without moving the reader or exposing the draft', async () => {
  let finish!: (id: string) => void;
  api.withDiscussionBatch.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve; }));
  mount('/discussion?new=1');
  await screen.findByText('发布需 18 点');
  enter('给社区增加读书日');
  click('预览讨论'); click('确认发布 · 18 点');
  await goHome();
  await act(async () => finish('new-topic'));
  expect(screen.getByRole('heading', { name: '值得继续的讨论' })).toBeVisible();
  expect(screen.getByText(/讨论已发布.*18 点/)).toBeVisible();
  expect(screen.queryByText('给社区增加读书日')).toBeNull();
  expect(screen.getByRole('link', { name: '查看已发布的讨论' })).toHaveAttribute('href', '/discussion?msg=new-topic');
  await act(() => setLocale('en', false));
  expect(screen.getByText(/Discussion published.*18 pts/)).toBeVisible();
  await act(() => setLocale('zh-CN', false));
  click('关闭发布提示');
  expect(screen.queryByText(/讨论已发布/)).toBeNull();
  expect(api.withDiscussionBatch).toHaveBeenCalledTimes(1);
});

it('keeps an unconfirmed draft after leaving and prompts a check before trying again', async () => {
  let reject!: (error: Error) => void;
  api.withDiscussionBatch.mockReturnValueOnce(new Promise((_resolve, fail) => { reject = fail; }));
  mount(); await prepareReply('暂未确认的内容');
  click('确认发布 · 20 点'); await goHome();
  fireEvent.click(await screen.findByRole('link', { name: '原文 two' }));
  await screen.findByRole('heading', { name: '原文 two' });
  await act(async () => reject(new Error('网络中断')));
  expect(screen.getByText(/上次发布结果未确认/)).toBeVisible();
  expect(screen.queryByText('暂未确认的内容')).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: '核对原讨论' }));
  expect(await screen.findByLabelText('正文')).toHaveValue('暂未确认的内容');
  expect(screen.queryByText(/确认发布/)).toBeNull();
  expect(api.withDiscussionBatch).toHaveBeenCalledTimes(1);
});

it('does not deliver a delayed payment receipt to a different account', async () => {
  let finish!: (id: string) => void;
  api.withDiscussionBatch.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve; }));
  mount(); await prepareReply('我的原回复'); click('确认发布 · 20 点');
  cleanup();
  auth.user = { id: 'other', username: '另一位读者' };
  mount('/'); await screen.findByRole('link', { name: '原文 one' });
  await act(async () => finish('one'));
  expect(screen.queryByText(/已公开发布|我的原回复/)).toBeNull();
  expect(screen.queryByRole('button', { name: '关闭发布提示' })).toBeNull();
  expect(api.withDiscussionBatch).toHaveBeenCalledTimes(1);
});

function interrupted(batch: CommandEnvelope) {
  api.pendingDiscussion.mockImplementation(owner => owner === actor.id ? batch : undefined);
  api.verifyDiscussion.mockImplementation(async () => {
    api.pendingDiscussion.mockReturnValue(undefined);
    return 'confirmed';
  });
}

function voteBatch(): CommandEnvelope {
  return { requestId: 'original', commands: [{ id: 'vote-id', method: 'POST', path: '/relations',
    body: { expectedRuleVersion: 1, relationType: 'AGREE', wager: 1,
      targetRefs: [{ messageId: 'one', reference: { messageId: 'one', revision: 1 } }] } }] };
}

it('recovers a paid stance at zero balance and keeps the private omitted text as a reply', async () => {
  const key = 'gonglun:discussion-draft:["writer","one"]';
  const reason = '暂时不要公开的意见';
  sessionStorage.setItem(key, JSON.stringify({ action: 'agree', points: '1', content: reason, omitReason: true, revision: 1 }));
  const batch = voteBatch();
  interrupted(batch);
  api.verifyDiscussion.mockResolvedValueOnce('missing');
  balance(0); mount();
  expect(await screen.findByLabelText('理由（可选）')).toHaveValue(reason);
  click('预览表态');
  expect(button('确认发布 · 2 点')).toBeDisabled();
  click('核对上次发布');
  expect(await screen.findByText(/暂时查不到回执/)).toBeVisible();
  expect(sessionStorage.getItem(key)).toContain(reason);
  click('核对上次发布');
  const checked = await screen.findByText(/已确认上次发布/);
  expect(checked.compareDocumentPosition(screen.getByRole('heading', { name: '原文 one' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByRole('link', { name: '查看已发布的讨论' })).toBeNull();
  expect(screen.queryByText(/确认发布 ·/)).toBeNull();
  expect(api.verifyDiscussion).toHaveBeenLastCalledWith(actor.id, batch);
  expect(JSON.parse(sessionStorage.getItem(key)!)).toMatchObject({ action: 'reply', content: reason });
  click('回复');
  await screen.findByText('发布需 20 点');
  expect(field()).toHaveValue(reason);
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('offers a separate, cancellable stop after a missing receipt and keeps the latest draft for a new preview', async () => {
  const batch = voteBatch();
  interrupted(batch);
  api.verifyDiscussion.mockResolvedValueOnce('missing');
  api.stopDiscussion.mockImplementationOnce(async () => {
    api.pendingDiscussion.mockReturnValue(undefined);
    return 'stopped';
  });
  mount();
  await prepareReply('我改主意了，先试行四周。');
  expect(screen.queryByText('停止这次发送')).toBeNull();
  click('核对上次发布');
  fireEvent.click(await screen.findByRole('button', { name: '停止这次发送' }));
  expect(screen.getByText(/如果已经发布/)).toBeVisible();
  expect(button('继续等待')).toHaveFocus();
  click('继续等待');
  expect(api.stopDiscussion).not.toHaveBeenCalled();
  click('停止这次发送');
  click('确认停止');
  await screen.findByText(/上次发送已停止/);
  expect(api.stopDiscussion).toHaveBeenCalledExactlyOnceWith(actor.id, batch);
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  expect(screen.queryByText('确认发布 · 20 点')).toBeNull();
  expect(field()).toHaveValue('我改主意了，先试行四周。');
  expect(screen.queryByText('查看已发布的讨论')).toBeNull();
  click('预览回复'); click('确认发布 · 20 点');
  await screen.findByText(/已公开发布/);
  expect(api.createMessage).toHaveBeenCalledExactlyOnceWith('root', expect.objectContaining({ content: '我改主意了，先试行四周。' }));
});

it('brings an unrelated blocked submission back to the original receipt check and retires its paid preview', async () => {
  interrupted(voteBatch());
  mount('/discussion?new=1');
  fireEvent.change(await screen.findByLabelText('正文'), { target: { value: '另一篇新讨论' } });
  await screen.findByText('发布需 18 点');
  click('预览讨论');
  api.withDiscussionBatch.mockImplementationOnce(async () => {
    window.dispatchEvent(new CustomEvent('gonglun:discussion-batch', { detail: { owner: actor.id, blocked: true } }));
    throw Object.assign(new Error('还有一笔不同的发送'), { code: 'PENDING_DISCUSSION' });
  });
  click('确认发布 · 18 点');
  await screen.findByText(/这次操作未发送/);
  expect(button('核对上次发布')).toHaveFocus();
  expect(screen.queryByText('确认发布 · 18 点')).toBeNull();
  expect(field()).toHaveValue('另一篇新讨论');
  expect(api.createMessage).not.toHaveBeenCalled();
  expect(api.stopDiscussion).not.toHaveBeenCalled();
});

it('recovers a lost stop response using only another read and never discards a draft', async () => {
  interrupted(voteBatch());
  api.verifyDiscussion.mockResolvedValueOnce('missing').mockImplementationOnce(async () => {
    api.pendingDiscussion.mockReturnValue(undefined);
    return 'stopped';
  });
  api.stopDiscussion.mockRejectedValueOnce(new Error('offline'));
  mount(); await prepareReply('改过的原稿');
  click('核对上次发布');
  fireEvent.click(await screen.findByRole('button', { name: '停止这次发送' }));
  click('确认停止');
  await screen.findByText(/停止结果尚未确认/);
  expect(screen.queryByText('停止这次发送')).toBeNull();
  click('核对上次发布');
  await screen.findByText(/上次发送已停止/);
  expect(field()).toHaveValue('改过的原稿');
  expect(api.verifyDiscussion).toHaveBeenCalledTimes(2);
  expect(api.stopDiscussion).toHaveBeenCalledOnce();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('reports a committed request that wins the race with stop without claiming it was cancelled', async () => {
  interrupted(voteBatch());
  api.verifyDiscussion.mockResolvedValueOnce('missing');
  api.stopDiscussion.mockImplementationOnce(async () => {
    api.pendingDiscussion.mockReturnValue(undefined);
    return 'confirmed';
  });
  balance(0); mount('/');
  fireEvent.click(await screen.findByRole('button', { name: '核对上次发布' }));
  fireEvent.click(await screen.findByRole('button', { name: '停止这次发送' }));
  click('确认停止');
  await screen.findByText(/已确认上次发布/);
  expect(screen.getByRole('link', { name: '查看已发布的讨论' })).toHaveAttribute('href', '/discussion?msg=one');
  expect(screen.queryByText(/已停止/)).toBeNull();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('preserves more recent writing and does not publish it when a receipt is checked', async () => {
  interrupted(voteBatch()); balance(0); mount();
  fireEvent.click(await screen.findByRole('button', { name: '回复' }));
  enter('另一条回复');
  click('核对上次发布');
  await screen.findByText(/已确认上次发布/);
  expect(field()).toHaveValue('另一条回复');
  await goHome(); click('我的草稿 1');
  expect(screen.getByText('另一条回复')).toBeVisible();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('lets the author find a newly published topic after a reload without revealing the private text on the feed', async () => {
  const content = '下个月要不要调整例会？';
  sessionStorage.setItem('gonglun:discussion-draft:["writer",null]', JSON.stringify({ action: 'start', points: '1', content }));
  interrupted({ requestId: 'sent', commands: [
    { id: 'published', method: 'POST', path: '/messages', body: { content, recommendation: 1, expectedRuleVersion: 1 } },
  ] });
  balance(0); mount('/');
  await screen.findByRole('link', { name: '原文 one' });
  expect(screen.queryByText(content)).toBeNull();
  click('核对上次发布');
  expect(await screen.findByRole('link', { name: '查看已发布的讨论' })).toHaveAttribute('href', '/discussion?msg=published');
  expect(screen.queryByRole('button', { name: /我的草稿/ })).toBeNull();
  expect(screen.queryByText(content)).toBeNull();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('retires a failed confirmation and brings the read-only receipt check to the reader', async () => {
  mount(); await prepareReply('原稿');
  api.withDiscussionBatch.mockImplementationOnce(async () => {
    interrupted({ requestId: 'failed', commands: [
      { id: 'reply', method: 'POST', path: '/messages', body: { content: '原稿', expectedRuleVersion: 1 } },
      { id: 'link', method: 'POST', path: '/relations', body: { relationType: 'REPLY', expectedRuleVersion: 1,
        targetRefs: [{ messageId: 'one', reference: { revision: 1 } }] } },
    ] });
    window.dispatchEvent(new Event('gonglun:discussion-batch'));
    throw Object.assign(new Error('上次结果未确认'), { unknownOutcome: true });
  });
  click('确认发布 · 20 点');
  const check = await screen.findByRole('button', { name: '核对上次发布' });
  expect(check).toHaveFocus();
  expect(screen.queryByText('确认发布 · 20 点')).toBeNull();
  expect(field()).toHaveValue('原稿');
  fireEvent.click(check);
  expect(await screen.findByText(/已确认上次发布/)).toBeVisible();
  expect(screen.queryByText('原稿')).toBeNull();
  expect(api.withDiscussionBatch).toHaveBeenCalledTimes(1);
});

it('compares the whole guest reason with the saved reply and never revives the discarded version on Back', async () => {
  const visitor = '访客的理由。'.repeat(70);
  sessionStorage.setItem('gonglun:discussion-draft:[null,"one"]', JSON.stringify({
    action: 'agree', content: visitor, points: '6', revision: 1, omitReason: true,
  }));
  sessionStorage.setItem('gonglun:discussion-draft:["writer","one"]', JSON.stringify({
    action: 'reply', content: '我的原稿', points: '1', revision: 1,
  }));
  mount('/discussion?msg=one&resume=1');
  const guest = await screen.findByLabelText('访客草稿全文');
  expect(guest).toHaveValue(visitor);
  expect(guest.closest('section')).toHaveTextContent(/支持.*6 点.*第 1 版/);
  expect(guest.closest('section')).toHaveTextContent('理由不随表态公开');
  expect(screen.getByLabelText('账号草稿全文')).toHaveValue('我的原稿');
  expect(screen.queryByRole('button', { name: '收起' })).toBeNull();
  expect(screen.queryByRole('button', { name: '反对' })).toBeNull();
  expect(api.getCurrentRules).not.toHaveBeenCalled();
  await goHome(); click('重新核对草稿');
  fireEvent.click(await screen.findByRole('button', { name: '保留账号草稿' }));
  expect(await screen.findByText('发布需 20 点')).toBeVisible();
  expect(field()).toHaveValue('我的原稿');
  click('后退'); await screen.findByRole('heading', { name: '值得继续的讨论' }); click('后退');
  await screen.findByRole('heading', { name: '原文 one' });
  expect(screen.queryByText(/使用刚才的访客草稿/)).toBeNull();
  expect(field()).toHaveValue('我的原稿');
  expect(sessionStorage.getItem('gonglun:discussion-draft:[null,"one"]')).toBeNull();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

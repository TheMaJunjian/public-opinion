import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_RULES, type DiscussionLink, type DiscussionPage as Page, type FeedItem } from '@gonglun/core';
import DiscussionPage from '../pages/DiscussionPage';
import DiscussionComposer from '../pages/discussion/DiscussionComposer';
import RetainedAppRoutes from '../components/RetainedAppRoutes';
import FeedPage from '../pages/FeedPage';
import { publishReaderPoints } from '../components/readerPoints';
import { discussionSignInPath } from '../utils/discussionRoutes';
import { authReturnOptions, readerExit } from '../utils/authReturnPath';
import { draftKey, storeDraft } from '../pages/discussion/draftStorage';
import { publicText, publishDraft } from '../pages/discussion/participation';
import { readerPreviewRows } from '../pages/workbench/projections/readerPreview';

const { api, auth } = vi.hoisted(() => ({
  api: { getDiscussionPeople: vi.fn(), getDiscussion: vi.fn(), getPublicFeed: vi.fn(), getFeed: vi.fn(), createMessage: vi.fn(), createRelation: vi.fn(),
    withDiscussionBatch: vi.fn(), getCurrentRules: vi.fn(), setFeedHidden: vi.fn() },
  auth: { user: null as { id: string; username: string } | null, loading: false },
}));
vi.mock('../api', () => ({ api }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
const owner = { id: 'a', username: '甲' };
const preview = (id: string): FeedItem => ({ id, excerpt: '正文 ' + id, author: owner, kind: '讨论', hasCorrections: false,
  createdAt: '', updatedAt: '', revision: 1, reasons: [], updates: [] });
const page = (id = 'root'): Page => ({
  message: { ...preview(id), content: '关于 ' + id }, responses: [], nextCursor: null, value: null,
  terms: DEFAULT_RULES,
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

it.each([
  ['reply', 'REPLY', false], ['reference', 'REFERENCE', false], ['recap', 'REPLY', false],
  ['agree', 'AGREE', false], ['disagree', 'DISAGREE', true],
] as const)('matches the local %s preview to the final response and its exact source revision', async (action, relationType, omitReason) => {
  const target = { ...preview('original'), revision: 7 };
  const draft = { action, content: '  留在草稿的理由  ', points: '5', omitReason };
  const rows = readerPreviewRows({ target: target.id, revision: target.revision, action, content: publicText(draft),
    points: 5, protocolFee: DEFAULT_RULES.protocolFee }, { ...owner, createdAt: '' });
  const relation = rows.relations[0]!;
  expect(relation).toMatchObject({ relationType, targetRefs: [{ kind: 'message', messageId: target.id,
    reference: { messageId: target.id, revision: 7, context: { kind: 'MESSAGE' } } }] });
  expect(rows.messages.every(row => row.readerPreview)).toBe(true);
  expect(rows.pins).toContain(target.id);
  if (omitReason) {
    expect(relation.sourceMessageId).toBeNull();
    expect(rows.stance?.label).toBe('待发布 · 反对 5 点');
    expect(JSON.stringify(rows)).not.toContain('留在草稿的理由');
  } else {
    expect(rows.messages.find(row => row.id === relation.sourceMessageId)?.content).toBe('留在草稿的理由');
  }
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  await publishDraft(owner.id, draft, DEFAULT_RULES, target);
  expect(api.createRelation).toHaveBeenCalledExactlyOnceWith('root', {
    expectedRuleVersion: DEFAULT_RULES.version, relationType, targetRefs: relation.targetRefs,
    ...(omitReason ? {} : { sourceMessageId: 'new-message' }),
    ...(action === 'recap' ? { payload: { discussionNote: 'recap' } } : {}),
    ...(action === 'agree' || action === 'disagree' ? { wager: 5 } : { recommendation: 1 }),
  });
  expect(api.createMessage).toHaveBeenCalledTimes(omitReason ? 0 : 1);
});

it('puts the message graph above the original and next to a reply preview without publishing it', async () => {
  auth.user = owner; budget(100);
  mount();
  const graph = await screen.findByRole('link', { name: '打开消息图' });
  expect(graph).toHaveAttribute('href', '/messages?msg=root&locate=1');
  expect(graph.closest('article')).toBeTruthy();
  expect(graph.compareDocumentPosition(screen.getByText('关于 root')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(button('回复'));
  fireEvent.change(screen.getByRole('textbox', { name: '正文' }), { target: { value: '不进分享地址' } });
  fireEvent.click(button('预览回复'));
  const composer = within(screen.getByRole('region', { name: '参与讨论' }));
  expect(composer.getByRole('link', { name: '在消息图中预览' })).toHaveAttribute('href', graph.getAttribute('href'));
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('keeps the sign-in destination for guests opening the graph', async () => {
  mount();
  fireEvent.click(await screen.findByRole('link', { name: '登录后打开消息图' }));
  expect(screen.getByText('/messages?msg=root&locate=1')).toBeVisible();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

function GraphEditor({ revision = 1 }: { revision?: number }) {
  const navigate = useNavigate();
  const location = useLocation();
  return <>
    <p data-testid="address">{location.pathname + location.search + JSON.stringify(location.state)}</p>
    <button onClick={() => navigate(-1)}>返回讨论</button>
    <DiscussionComposer target={{ ...preview('root'), revision }} terms={DEFAULT_RULES} onSent={() => {}} />
  </>;
}
function roundTrip(revision = 1) {
  auth.user = owner; budget(1000);
  render(<MemoryRouter initialEntries={['/discussion?msg=root']}><RetainedAppRoutes>
    <Route path="/discussion" element={<DiscussionPage />} />
    <Route path="/messages" element={<GraphEditor revision={revision} />} />
  </RetainedAppRoutes></MemoryRouter>);
}

it('continues a guest/account draft choice on Back from the graph without revealing or choosing either draft', async () => {
  auth.user = owner; budget(100);
  const previous = localStorage.getItem('user');
  localStorage.setItem('user', JSON.stringify(owner));
  const origin = { id: 'root', key: 'original', visit: performance.timeOrigin };
  const login = { returnTo: '/messages?msg=root&locate=1', graphAfterLogin: origin };
  try {
    storeDraft(draftKey(owner.id, 'root'), { action: 'reply', content: '账号原稿', points: '1', revision: 1 });
    storeDraft(draftKey(undefined, 'root'), { action: 'reply', content: '刚才的访客原稿', points: '1', revision: 1 });
    expect(readerExit(login)).toMatchObject({ label: '返回原讨论', back: true });
    expect(authReturnOptions({ ...login, returnTo: '/messages?msg=elsewhere' })).toEqual({ replace: true });
    expect(authReturnOptions({ ...login, graphAfterLogin: { ...origin, visit: 0 } })).toEqual({ replace: true });
    render(<MemoryRouter initialEntries={[
      { pathname: '/discussion', search: '?msg=root', key: origin.key },
      { pathname: '/messages', search: '?msg=root&locate=1', state: authReturnOptions(login).state },
    ]}><RetainedAppRoutes>
      <Route path="/discussion" element={<DiscussionPage />} />
      <Route path="/messages" element={<GraphEditor />} />
    </RetainedAppRoutes></MemoryRouter>);
    await screen.findByRole('button', { name: '保留账号草稿' });
    expect(screen.getByTestId('address')).not.toHaveTextContent('原稿');
    fireEvent.click(button('返回讨论'));
    await screen.findByRole('link', { name: '打开消息图' });
    fireEvent.click(await screen.findByRole('button', { name: '使用刚才的访客草稿' }));
    expect(screen.getByRole('textbox', { name: '正文' })).toHaveValue('刚才的访客原稿');
    expect(screen.queryByRole('button', { name: /确认发布/ })).toBeNull();
    expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  } finally {
    if (previous == null) localStorage.removeItem('user');
    else localStorage.setItem('user', previous);
  }
});

it('carries the preview both ways, follows graph edits and leaves neither text nor a command in navigation state', async () => {
  roundTrip();
  fireEvent.click(await screen.findByRole('button', { name: '回复' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '仅属于我的草稿' } });
  fireEvent.click(button('预览回复'));
  await screen.findByRole('button', { name: /确认发布 ·/ });
  fireEvent.click(screen.getByRole('link', { name: '打开消息图' }));
  expect(await screen.findByTestId('address')).not.toHaveTextContent(/仅属于我的草稿|commands|content/);
  expect(screen.getByText('仅属于我的草稿')).toBeVisible();
  fireEvent.click(button('继续编辑'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '在图里改过了' } });
  fireEvent.click(button('预览回复'));
  fireEvent.click(button('返回讨论'));
  await screen.findByRole('link', { name: '打开消息图' });
  expect(screen.getByText('在图里改过了')).toBeVisible();
  expect(await screen.findByRole('button', { name: /确认发布 ·/ })).toBeEnabled();
  fireEvent.click(screen.getByRole('link', { name: '在消息图中预览' }));
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  fireEvent.click(button('返回讨论'));
  await screen.findByRole('link', { name: '打开消息图' });
  expect(screen.getByRole('textbox')).toHaveValue('在图里改过了');
  expect(screen.queryByRole('button', { name: /确认发布/ })).toBeNull();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('requires a new preview if the graph receives a different revision', async () => {
  roundTrip(2);
  fireEvent.click(await screen.findByRole('button', { name: '回复' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '针对第一版' } });
  fireEvent.click(button('预览回复'));
  fireEvent.click(screen.getByRole('link', { name: '在消息图中预览' }));
  expect(await screen.findByRole('button', { name: '已核对第 2 版' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /确认发布/ })).toBeNull();
  expect(screen.getByRole('textbox')).toHaveValue('针对第一版');
  expect(button('预览回复')).toBeDisabled();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('does not reuse the old confirmation if the current price changes on the way to the graph', async () => {
  roundTrip();
  fireEvent.click(await screen.findByRole('button', { name: '回复' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '带着草稿重新核价' } });
  await screen.findByText('发布需 20 点');
  fireEvent.click(button('预览回复'));
  api.getCurrentRules.mockResolvedValue({ version: 2, parameters: { ...DEFAULT_RULES, protocolFee: 2 } });
  fireEvent.click(screen.getByRole('link', { name: '在消息图中预览' }));
  await screen.findByText('发布需 22 点');
  expect(await screen.findByText('收费规则已更新，请核对费用后重新预览。')).toBeVisible();
  expect(screen.queryByRole('button', { name: /确认发布/ })).toBeNull();
  expect(screen.getByRole('textbox')).toHaveValue('带着草稿重新核价');
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('lets a guest see the cost and return to the original after signing in, without following automatically', async () => {
  mount();
  const offer = await screen.findByRole('button', { name: '关注讨论' });
  expect(offer).toHaveAccessibleDescription('2 点');
  expect(api.getCurrentRules).not.toHaveBeenCalled();
  fireEvent.click(offer);
  expect(await screen.findByText('关注需 2 点')).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: '登录后关注' }));
  const resume = '/discussion?msg=root&resume=1&intent=follow';
  expect(screen.getByText(resume)).toBeVisible();
  cleanup(); auth.user = owner; budget(10);
  api.getDiscussion.mockResolvedValueOnce({ ...page(), followState: 'none' });
  mount(resume);
  expect(await screen.findByRole('button', { name: '确认关注 · 2 点' })).toBeEnabled();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  cleanup();
  api.getDiscussion.mockResolvedValueOnce({ ...page(), followState: 'direct' });
  mount(resume);
  expect(await screen.findByRole('button', { name: '已关注' })).toHaveAttribute('aria-expanded', 'false');
  expect(button('已关注')).toHaveAccessibleDescription('取消需 2 点');
  expect(screen.queryByText('取消关注这条讨论？')).toBeNull();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('retires a pending follow confirmation when the viewer’s state changes twice in another tab', async () => {
  auth.user = owner; budget(100);
  api.getDiscussion.mockResolvedValueOnce({ ...page(), followState: 'none' })
    .mockResolvedValueOnce({ ...page(), followState: 'direct' }).mockResolvedValue({ ...page(), followState: 'none' });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '关注讨论' }));
  await screen.findByText('确认关注 · 2 点');
  fireEvent.click(button('刷新讨论'));
  expect(await screen.findByRole('button', { name: '已关注' })).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(button('刷新讨论'));
  expect(await screen.findByRole('button', { name: '关注讨论' })).toHaveAttribute('aria-expanded', 'false');
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('can restore the current discussion without a paid action and warns about a reduced parent without identifying it', async () => {
  auth.user = owner;
  api.getDiscussion.mockResolvedValueOnce({ ...page(), followState: 'none', feedReduction: 'self' })
    .mockResolvedValue({ ...page(), followState: 'direct', feedReduction: 'context' });
  api.setFeedHidden.mockRejectedValueOnce(new Error('请稍后再试')).mockResolvedValue({ ok: true });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '免费恢复展示' }));
  expect(await screen.findByText('请稍后再试')).toBeVisible();
  fireEvent.click(button('免费恢复展示'));
  expect(await screen.findByRole('link', { name: '管理已减少的讨论' })).toHaveAttribute('href', '/?feed=following&reduced=1');
  expect(api.setFeedHidden).toHaveBeenLastCalledWith('root', false);
  expect(screen.queryByText('免费恢复展示')).toBeNull();
  expect(api.getCurrentRules).not.toHaveBeenCalled();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('quotes follow and unfollow separately and submits the exact account, decision and revision only after confirmation', async () => {
  auth.user = owner; budget(1);
  api.getDiscussion.mockResolvedValueOnce({ ...page(), followState: 'none' })
    .mockResolvedValueOnce({ ...page(), followState: 'direct' }).mockResolvedValue({ ...page(), followState: 'none' });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '回复' }));
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '未发出的回复' } });
  fireEvent.click(button('关注讨论'));
  const follow = await screen.findByRole('button', { name: '确认关注 · 2 点' });
  expect(follow).toBeDisabled();
  expect(screen.getByText(/价值正方/)).toBeVisible();
  act(() => budget(2));
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  fireEvent.click(follow); fireEvent.click(follow);
  expect(await screen.findByRole('link', { name: '查看关注列表' })).toHaveAttribute('href', '/?feed=following');
  expect(api.withDiscussionBatch).toHaveBeenCalledExactlyOnceWith('a', expect.any(Function));
  expect(api.createRelation).toHaveBeenCalledExactlyOnceWith('root', {
    relationType: 'ATTENTION', payload: { subType: 'YES' }, expectedFollowState: 'none', expectedRuleVersion: 1,
    recommendation: 1, targetRefs: [{ kind: 'message', messageId: 'root',
      reference: { messageId: 'root', revision: 1, context: { kind: 'MESSAGE' } } }],
  });
  fireEvent.click(await screen.findByRole('button', { name: '已关注' }));
  expect(screen.getByText(/价值反方/)).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: '确认取消关注 · 2 点' }));
  expect(await screen.findByText('已取消关注。')).toBeVisible();
  expect(api.createRelation).toHaveBeenLastCalledWith('root',
    expect.objectContaining({ expectedFollowState: 'direct', payload: { subType: 'NO' } }));
  expect(api.createMessage).not.toHaveBeenCalled();
  expect(screen.getByLabelText('正文')).toHaveValue('未发出的回复');
});

it('explains inherited follows and retires a stale confirmation without retrying it', async () => {
  auth.user = owner; budget(100);
  api.getDiscussion.mockResolvedValueOnce({ ...page(), followState: 'inherited' })
    .mockResolvedValue({ ...page(), followState: 'none' });
  api.createRelation.mockRejectedValueOnce(Object.assign(new Error('关注状态已变化'), { code: 'FOLLOW_CHANGED' }));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '随上级关注' }));
  expect(screen.getByText(/上级.*仍/)).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: '确认取消关注 · 2 点' }));
  expect(await screen.findByText('关注状态已变化')).toBeVisible();
  expect(await screen.findByRole('button', { name: '关注讨论' })).toBeVisible();
  expect(screen.queryByText(/确认取消关注/)).toBeNull();
  expect(api.createRelation).toHaveBeenCalledTimes(1);
});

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

it('pairs only explicit opposing reasons on the original and identifies votes on a reply', async () => {
  const root = preview('root');
  const response = (id: string, relation: DiscussionLink, message = root): FeedItem =>
    ({ ...preview(id), inReplyTo: { message, relation } });
  const neutral = response('ordinary', 'reply');
  api.getPublicFeed.mockResolvedValueOnce({ mode: 'latest', items: [
    neutral, response('nested', 'disagree', neutral), response('yes', 'agree'), response('no', 'disagree'), root,
  ], nextCursor: null });
  mount('/');
  const card = within(await screen.findByRole('article'));
  const links = card.getAllByRole('link', { name: /正文/ }).filter(link => !link.closest('details:not([open])'));
  expect(links.map(link => link.textContent)).toEqual(['正文 root', '正文 yes', '正文 no']);
  expect(card.getByText('正文 nested')).not.toBeVisible();
  fireEvent.click(card.getByText('再看 2 条回应'));
  expect(card.getByText('正文 nested')).toBeVisible();
  expect(card.getByText('针对 甲 的回应')).toHaveAttribute('href', '/discussion?msg=ordinary');
  expect(card.getByText('正文 nested')).toHaveAttribute('href', '/discussion?msg=nested');
});

it('lets a guest rehearse both sides and reset the example without reading or writing a real discussion', async () => {
  api.getPublicFeed.mockResolvedValueOnce({ mode: 'latest', items: [], nextCursor: null });
  mount('/');
  fireEvent.click(await screen.findByRole('link', { name: '体验一次表态' }));
  expect(await screen.findByText('反对方领先 5 点 · 尚未结算')).toBeVisible();
  fireEvent.click(button('支持 6 点'));
  expect(screen.getByText('支持方领先 1 点 · 尚未结算')).toBeVisible();
  expect(screen.getByText('查看 5 位参与者的投入')).toBeInTheDocument();
  fireEvent.click(button('反对 6 点'));
  expect(screen.getByText('反对方领先 11 点 · 尚未结算')).toBeVisible();
  fireEvent.click(button('重置'));
  expect(screen.getByText('查看 4 位参与者的投入')).toBeInTheDocument();
  expect(screen.getByText('反对方领先 5 点 · 尚未结算')).toBeVisible();
  expect(api.getDiscussion).not.toHaveBeenCalled();
  expect(api.getCurrentRules).not.toHaveBeenCalled();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  expect(api.createMessage).not.toHaveBeenCalled();
  expect(api.createRelation).not.toHaveBeenCalled();
});

it.each([
  ['支持 6 点', 7, 11, '+4', '支持方胜出', '反对方胜出', 31],
  ['反对 6 点', 7, 9, '+2', '反对方胜出', '支持方胜出', 31],
  ['支持 5 点', 6, 5, '−1', '双方持平', '反对方胜出', 30],
] as const)('walks through %s with the fee, the integer split and a second-round reversal entirely offline',
async (label, cost, payout, net, first, second, pool) => {
  mount('/discussion?example=1');
  fireEvent.click(await screen.findByRole('button', { name: label }));
  const trial = screen.getByRole('region', { name: '模拟表态' });
  expect(trial).toHaveTextContent(`模拟累计变化−${cost} 点`);
  expect(trial).toHaveTextContent('协议费 1 点');
  fireEvent.click(button('模拟结算'));
  expect(screen.getByText(`本轮已结算，${first}`)).toBeVisible();
  expect(trial).toHaveTextContent(`第一轮分配+${payout} 点`);
  expect(trial).toHaveTextContent(`模拟累计变化${net} 点`);
  if (first === '双方持平') expect(trial).toHaveTextContent('协议费不退');
  fireEvent.click(screen.getByText(`这 ${pool} 点怎么分？`));
  const table = within(trial).getByRole('table');
  expect(table).toBeVisible();
  const rows = within(table).getAllByRole('row').slice(1);
  const amount = (row: HTMLElement) => within(row).getAllByRole('cell').at(-1)!;
  expect(rows.reduce((sum, row) => sum + Number.parseInt(amount(row).textContent!), 0)).toBe(pool);
  expect(amount(within(table).getByRole('row', { name: /你（模拟）/ }))).toHaveTextContent(`${payout} 点`);
  fireEvent.click(button('再看下一轮'));
  expect(screen.getByText(`本轮已结算，${second}`)).toBeVisible();
  expect(trial).toHaveTextContent(`第二轮撤回−${payout} 点`);
  expect(trial).toHaveTextContent('第二轮分配0 点');
  expect(trial).toHaveTextContent(`模拟累计变化−${cost} 点`);
  expect(screen.getByRole('group', { name: '我的立场明细' })).toHaveTextContent(`本次分配净变动−${payout} 点`);
  fireEvent.click(button('重置'));
  expect(screen.queryByText('模拟累计变化')).toBeNull();
  expect(screen.getByText('反对方领先 5 点 · 尚未结算')).toBeVisible();
  expect(api.getDiscussion).not.toHaveBeenCalled();
  expect(api.getCurrentRules).not.toHaveBeenCalled();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('keeps the new total and keyboard focus together after advancing past an expanded distribution', async () => {
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockClear();
  try {
    mount('/discussion?example=1');
    fireEvent.click(await screen.findByRole('button', { name: '支持 6 点' }));
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.click(button('模拟结算'));
    const split = screen.getByText('这 31 点怎么分？');
    expect(split).toHaveFocus();
    fireEvent.click(split);
    expect(screen.getByRole('table', { name: '模拟分配明细' })).toBeVisible();
    scroll.mockClear();
    const next = button('再看下一轮');
    next.focus();
    fireEvent.click(next);
    const updated = screen.getByText('这 43 点怎么分？');
    expect(updated).toHaveFocus();
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
    expect(scroll.mock.instances[0]).toContainElement(screen.getByText('模拟累计变化'));
    expect(scroll.mock.instances[0]).toContainElement(updated);
    fireEvent.click(button('重置'));
    expect(scroll).toHaveBeenCalledTimes(1);
  } finally { scroll.mockRestore(); }
});

it('keeps ordinary replies readable when the last filterable response disappears', async () => {
  const reply = { ...preview('reply'), relationId: 'link-reply', relation: 'reply' };
  const recap = { ...preview('recap'), relationId: 'link-recap', relation: 'recap' };
  api.getDiscussion.mockResolvedValueOnce({ ...page(), responses: [recap, reply] })
    .mockResolvedValueOnce({ ...page(), responses: [reply] });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '发起人小结' }));
  expect(screen.getByText('正文 recap')).toBeVisible();
  expect(screen.queryByText('正文 reply')).toBeNull();
  fireEvent.click(button('刷新讨论'));
  expect(await screen.findByText('正文 reply')).toBeVisible();
  expect(screen.queryByRole('button', { name: '发起人小结' })).toBeNull();
});

it('shows the latest author recap even if only plain replies are on screen and pages older reasons by type', async () => {
  const latestRecap = { ...preview('plan'), relation: 'recap' as const, relationId: 'plan-link' };
  const first = { ...page(), latestRecap, responses: [{ ...preview('new'), relationId: 'r', relation: 'reply' }], nextCursor: 'all-2' };
  const argument = (id: string) => ({ ...preview(id), relationId: id + '-link', relation: 'disagree' });
  api.getDiscussion.mockResolvedValueOnce(first)
    .mockResolvedValueOnce({ ...first, responses: [argument('against')], nextCursor: 'against-2' })
    .mockResolvedValueOnce({ ...first, responses: [argument('older')], nextCursor: null })
    .mockResolvedValueOnce(first);
  mount();
  expect(await screen.findByRole('link', { name: /发起人小结.*正文 plan/ })).toHaveAttribute('href', '/discussion?msg=plan');
  fireEvent.click(button('反对理由'));
  expect(await screen.findByText('正文 against')).toBeVisible();
  expect(api.getDiscussion).toHaveBeenLastCalledWith('root', undefined, expect.any(AbortSignal), 'disagree');
  expect(screen.queryByText('正文 new')).toBeNull();
  fireEvent.click(button('加载更多回应'));
  expect(await screen.findByText('正文 older')).toBeVisible();
  expect(api.getDiscussion).toHaveBeenLastCalledWith('root', 'against-2', expect.any(AbortSignal), 'disagree');
  expect(screen.getByText('正文 against')).toBeVisible();
  fireEvent.click(button('全部'));
  expect(await screen.findByText('正文 new')).toBeVisible();
  expect(screen.queryByText('正文 against')).toBeNull();
});

it('ignores a slower earlier filter and keeps the composer draft while changing filters', async () => {
  let finish!: (value: unknown) => void;
  api.getDiscussion.mockResolvedValueOnce({ ...page(), nextCursor: 'more' })
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ ...page(), responses: [{ ...preview('source'), relation: 'reference', relationId: 's' }] });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '回复' }));
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '先写一半' } });
  await screen.findByText('发布需 20 点');
  fireEvent.click(button('支持理由'));
  fireEvent.click(button('引用与批注'));
  await screen.findByText('正文 source');
  await act(async () => finish({ ...page(), responses: [{ ...preview('obsolete'), relation: 'agree', relationId: 'a' }] }));
  expect(screen.queryByText('正文 obsolete')).toBeNull();
  expect(screen.getByLabelText('正文')).toHaveValue('先写一半');
  expect(button('引用与批注')).toHaveAttribute('aria-pressed', 'true');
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

it('shows actual personal payouts and the prior reversal separately, and keeps value apart from stance', async () => {
  auth.user = owner;
  const closed = page();
  closed.stance = { ...closed.stance!, status: 'settled', result: 'con', hasPreviousRound: true,
    mine: { pro: 3, con: 0, currentStake: 0, payout: 0, priorPayout: 5 } };
  closed.value = { pro: { points: 1, people: 1, contributors: [{ username: '甲', points: 1 }] },
    con: { points: 0, people: 0, contributors: [] }, status: 'settled', result: 'pro', endsAt: null,
    people: 1, mine: { pro: 1, con: 0, currentStake: 1, payout: 1 } };
  api.getDiscussion.mockResolvedValue(closed);
  mount();
  const receipt = await screen.findByRole('group', { name: '我的立场明细' });
  expect(receipt).toHaveTextContent('累计投入 3 点');
  expect(receipt).toHaveTextContent('本轮新增 0 点');
  expect(receipt).toHaveTextContent('支持 3 点 · 反对 0 点');
  expect(receipt).toHaveTextContent('本轮分配0 点');
  expect(receipt).toHaveTextContent('撤回上轮分配−5 点');
  expect(receipt).toHaveTextContent('本次分配净变动−5 点');
  expect(receipt).toHaveTextContent('本轮分配比累计投入少 3 点');
  fireEvent.click(screen.getByText('这些点怎么结算？'));
  expect(screen.getByText(/双方共 25 点/)).toBeVisible();
  expect(screen.getByRole('link', { name: '免费演练两轮结算' })).toHaveAttribute('href', '/discussion?example=1');
  fireEvent.click(button('讨论价值'));
  expect(screen.queryByRole('group', { name: '我的立场明细' })).toBeNull();
  const value = screen.getByRole('group', { name: '我的讨论价值明细' });
  expect(value).not.toHaveTextContent('撤回上轮分配');
  expect(value).toHaveTextContent('有价值 1 点 · 低价值 0 点');
  expect(value).toHaveTextContent('本轮分配1 点');
  expect(value).toHaveTextContent('本轮分配与累计投入相同');
  expect(screen.getByText(/单边投入/)).toBeVisible();
});

it('distinguishes an open round and a missing distribution from an actual payout of zero', async () => {
  auth.user = owner;
  const open = page();
  open.terms = { ...DEFAULT_RULES, settlementDelayMs: 45000 };
  open.stance = { ...open.stance!, hasPreviousRound: true, mine: { pro: 3, con: 2, currentStake: 2, priorPayout: 5 } };
  api.getDiscussion.mockResolvedValueOnce(open);
  mount();
  const receipt = await screen.findByRole('group', { name: '我的立场明细' });
  expect(receipt).toHaveTextContent('支持 3 点 · 反对 2 点');
  expect(receipt).toHaveTextContent('上轮已分配 5 点');
  expect(receipt).not.toHaveTextContent('本轮分配');
  fireEvent.click(screen.getByText('这些点怎么结算？'));
  expect(screen.getByText(/等待 45 秒/)).toBeVisible();
  expect(screen.getByText(/撤回上轮分配，再按累计投入重算/)).toBeVisible();
  expect(screen.queryByText(/本次分配净变动/)).toBeNull();
  api.getDiscussion.mockResolvedValueOnce({ ...open, stance: { ...open.stance, status: 'settled', result: 'con' } });
  fireEvent.click(button('刷新讨论'));
  expect(await screen.findByText('暂无本轮个人分配记录。')).toBeVisible();
  expect(screen.queryByText(/本次分配净变动/)).toBeNull();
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
  await screen.findByText('发布需 20 点');
});

it.each([true, false])('asks before replacing an account draft after sign-in (use visitor=%s)', async visitor => {
  auth.user = owner;
  mount('/discussion?new=1');
  await screen.findByText('发布需 18 点');
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '账号的草稿' } });
  cleanup(); auth.user = null;
  mount('/discussion?new=1');
  await screen.findByText('发布需 18 点');
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '访客刚写的草稿' } });
  cleanup(); auth.user = owner;
  mount(discussionSignInPath({ pathname: '/discussion', search: '?new=1' }));
  const guest = await screen.findByLabelText('访客草稿全文');
  const account = screen.getByLabelText('账号草稿全文');
  expect(guest).toHaveValue('访客刚写的草稿');
  expect(account).toHaveValue('账号的草稿');
  for (const field of [guest, account]) expect(field).toHaveAttribute('readonly');
  expect(screen.queryByRole('button', { name: '预览讨论' })).toBeNull();
  expect(screen.queryByLabelText('正文')).toBeNull();
  expect(screen.queryByText(/确认发布/)).toBeNull();
  fireEvent.click(button(visitor ? '使用刚才的访客草稿' : '保留账号草稿'));
  await screen.findByText('发布需 18 点');
  expect(screen.getByLabelText('正文')).toHaveValue(visitor ? '访客刚写的草稿' : '账号的草稿');
  expect(button('预览讨论')).toBeEnabled();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  cleanup(); auth.user = { id: 'other', username: '乙' };
  mount('/discussion?new=1&resume=1');
  await screen.findByText('发布需 18 点');
  expect(screen.getByLabelText('正文')).toHaveValue('');
});

it('offers the author an optional recap outline without overwriting a draft or publishing empty headings', async () => {
  auth.user = owner; budget(20); mount();
  fireEvent.click(await screen.findByRole('button', { name: '写小结' }));
  await screen.findByText('发布需 20 点');
  const input = screen.getByLabelText('正文') as HTMLTextAreaElement;
  expect(input.value).toBe('');
  fireEvent.click(button('插入小结提纲'));
  expect(input.value).toBe('【已有共识】\n\n\n【仍有分歧】\n\n\n【下一步】\n');
  expect(button('预览小结')).toBeDisabled();
  fireEvent.click(button('支持'));
  expect(button('预览表态')).toBeDisabled();
  fireEvent.click(button('写小结'));
  const content = input.value.replace('【下一步】\n', '【下一步】\n试行四周，月底复盘。');
  fireEvent.change(input, { target: { value: content } });
  expect(screen.queryByText('插入小结提纲')).toBeNull();
  fireEvent.click(button('预览小结'));
  expect(api.createMessage).not.toHaveBeenCalled();
  fireEvent.click(button('确认发布 · 20 点'));
  expect(await screen.findByText('发起人小结已发布。')).toBeVisible();
  expect(api.createMessage).toHaveBeenCalledWith('root', expect.objectContaining({ content }));
  expect(api.createRelation).toHaveBeenCalledWith('root', expect.objectContaining({
    relationType: 'REPLY', payload: { discussionNote: 'recap' }, sourceMessageId: 'new-message',
  }));
});

it('compares entry costs before opening an action, then uses the latest confirmed policy even after closing', async () => {
  auth.user = owner; budget(0);
  api.getCurrentRules.mockResolvedValue({ version: 2, parameters: { ...DEFAULT_RULES, protocolFee: 3,
    moderation: { ...DEFAULT_RULES.moderation, enabled: false } } });
  mount();
  const agree = await screen.findByRole('button', { name: '支持' });
  expect(agree).toHaveAccessibleDescription('2 点起');
  expect(button('反对')).toHaveAccessibleDescription('2 点起');
  for (const action of ['回复', '补充依据', '写小结']) expect(button(action)).toHaveAccessibleDescription('20 点');
  expect(screen.getByText(/附上理由另需 18 点/)).toBeVisible();
  expect(screen.getByText(/还差 2 点，保持页面开启约 3 秒/)).toBeVisible();
  expect(api.getCurrentRules).not.toHaveBeenCalled();
  fireEvent.click(agree);
  expect(await screen.findByText('发布需 4 点')).toBeVisible();
  expect(button('回复')).toHaveAccessibleDescription('8 点');
  fireEvent.change(screen.getByLabelText('理由（可选）'), { target: { value: '这一项可执行' } });
  expect(screen.getByRole('checkbox', { name: /一并发布理由.*另需 4 点/ })).toBeChecked();
  expect(screen.getByText('发布需 8 点')).toBeVisible();
  fireEvent.click(button('收起'));
  expect(agree).toHaveAccessibleDescription('4 点起');
  expect(api.getCurrentRules).toHaveBeenCalledOnce();
});

it('preserves an excluded reason across sign-in, sends only a stance, then restores an ordinary unsent reply', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '支持' }));
  await screen.findByText('发布需 2 点');
  const reason = '  这句暂时不公开。\n先确认日期。  ';
  fireEvent.change(screen.getByLabelText('理由（可选）'), { target: { value: reason } });
  expect(screen.getByText('发布需 20 点')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /一并发布理由/ }));
  expect(screen.getByText('发布需 2 点')).toBeVisible();
  fireEvent.click(button('预览表态'));
  expect(screen.queryByText(/这句暂时不公开/)).toBeNull();
  expect(screen.getByText(/本次只表态，理由不会发布/)).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: '登录后继续' }));
  cleanup(); auth.user = owner; budget(2); mount('/discussion?msg=root&resume=1');
  expect(await screen.findByLabelText('理由（可选）')).toHaveValue(reason);
  expect(screen.getByRole('checkbox', { name: /一并发布理由/ })).not.toBeChecked();
  expect(await screen.findByText(/预计剩余 0 点/)).toBeVisible();
  fireEvent.click(button('预览表态'));
  expect(screen.getByText(/支持 10 → 11 点/)).toBeVisible();
  fireEvent.click(button('确认发布 · 2 点'));
  act(() => budget(0));
  expect(await screen.findByText(/理由未发布/)).toBeVisible();
  expect(screen.getByText(/本次支持 1 点，共占用 2 点/)).toBeVisible();
  expect(screen.queryByText(/只表态还差/)).toBeNull();
  expect(api.createMessage).not.toHaveBeenCalled();
  expect(api.createRelation).toHaveBeenCalledExactlyOnceWith('root', {
    relationType: 'AGREE', wager: 1, expectedRuleVersion: 1,
    targetRefs: [{ kind: 'message', messageId: 'root', reference: { messageId: 'root', revision: 1, context: { kind: 'MESSAGE' } } }],
  });
  cleanup(); mount();
  expect(await screen.findByLabelText('正文')).toHaveValue(reason);
  expect(button('回复')).toHaveAttribute('aria-pressed', 'true');
  expect(await screen.findByText('发布需 20 点')).toBeVisible();
  act(() => budget(20));
  fireEvent.click(button('预览回复'));
  expect(api.withDiscussionBatch).toHaveBeenCalledTimes(1);
  fireEvent.click(button('确认发布 · 20 点'));
  await screen.findByText(/已公开发布/);
  expect(api.createMessage).toHaveBeenCalledExactlyOnceWith('root', expect.objectContaining({ content: reason.trim() }));
  expect(api.createRelation).toHaveBeenLastCalledWith('root', expect.objectContaining({ relationType: 'REPLY' }));
});

it('clarifies that a repeat or opposite vote adds to the existing stakes and shows the new cumulative amount', async () => {
  const topic = page();
  topic.stance!.mine = { pro: 3, con: 1, currentStake: 4 };
  api.getDiscussion.mockResolvedValue(topic);
  auth.user = owner; budget(50); mount();
  fireEvent.click(await screen.findByRole('button', { name: '反对' }));
  await screen.findByText('发布需 2 点');
  expect(screen.getByText(/再次表态会追加投入/)).toBeVisible();
  fireEvent.change(screen.getByRole('textbox', { name: /反对投入/ }), { target: { value: String(Number.MAX_SAFE_INTEGER - 1) } });
  expect(button('预览表态')).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox', { name: /反对投入/ }), { target: { value: '2' } });
  fireEvent.click(button('预览表态'));
  expect(screen.getByText(/你的累计投入将变为支持 3 点、反对 3 点/)).toBeVisible();
  expect(screen.getByText(/反对 15 → 17 点/)).toBeVisible();
  fireEvent.click(button('继续编辑'));
  fireEvent.click(button('支持'));
  fireEvent.click(button('预览表态'));
  expect(screen.getByText(/你的累计投入将变为支持 4 点、反对 1 点/)).toBeVisible();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('returns to a distant draft only on auth resume and never takes the keyboard or scrolls on later balance updates', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '回复' }));
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '接着写' } });
  cleanup();
  const bounds = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 1000, 340, 500));
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
  try {
    mount();
    await screen.findByText('发布需 20 点');
    await new Promise<void>(done => requestAnimationFrame(() => done()));
    expect(scroll).not.toHaveBeenCalled();
    cleanup(); auth.user = owner; budget(0); mount('/discussion?msg=root&resume=1');
    await waitFor(() => expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'start' }));
    expect(scroll.mock.instances[0]).toBe(screen.getByRole('region', { name: '参与讨论' }));
    expect(screen.getByLabelText('正文')).not.toHaveFocus();
    act(() => budget(30));
    fireEvent.click(button('刷新讨论'));
    await screen.findByRole('button', { name: '刷新讨论' });
    await new Promise<void>(done => requestAnimationFrame(() => done()));
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  } finally { bounds.mockRestore(); scroll.mockRestore(); }
});

it('offers a free rehearsal from a shortfall and returns to the original draft without a paid command', async () => {
  auth.user = owner; budget(2); mount();
  fireEvent.click(await screen.findByRole('button', { name: '支持' }));
  fireEvent.change(screen.getByLabelText('理由（可选）'), { target: { value: '要再核实一条数据' } });
  fireEvent.click(await screen.findByRole('link', { name: '用模拟点数试一试' }));
  fireEvent.click(await screen.findByRole('button', { name: '支持 6 点' }));
  fireEvent.click(button('模拟结算'));
  fireEvent.click(button('← 返回草稿'));
  expect(await screen.findByLabelText('理由（可选）')).toHaveValue('要再核实一条数据');
  expect(await screen.findByText('发布需 20 点')).toBeVisible();
  expect(screen.queryByRole('button', { name: /确认发布/ })).toBeNull();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('refreshes a pending quote before publishing a reason and never carries a stale confirmation across policies', async () => {
  auth.user = owner; budget(22); mount();
  fireEvent.click(await screen.findByRole('button', { name: '反对' }));
  await screen.findByText('发布需 2 点');
  fireEvent.change(screen.getByLabelText('理由（可选）'), { target: { value: '保留沟通时间' } });
  expect(screen.getByText('只表态需 2 点')).toBeVisible();
  fireEvent.click(button('预览表态'));
  expect(button('确认发布 · 20 点')).toBeEnabled();
  const terms = { ...DEFAULT_RULES, version: 2, protocolFee: 2 };
  api.getCurrentRules.mockResolvedValue({ version: 2, parameters: terms });
  api.getDiscussion.mockResolvedValue({ ...page(), terms });
  fireEvent.click(button('刷新讨论'));
  expect(await screen.findByText('发布需 22 点')).toBeVisible();
  expect(screen.queryByRole('button', { name: /确认发布/ })).toBeNull();
  expect(screen.getByLabelText('理由（可选）')).toHaveValue('保留沟通时间');
  expect(screen.getByText('只表态需 3 点')).toBeVisible();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
  fireEvent.click(button('预览表态'));
  expect(screen.getByText(/反对 15 → 16 点/)).toBeVisible();
  fireEvent.click(button('确认发布 · 22 点'));
  await screen.findByText(/已公开发布/);
  expect(api.createMessage).toHaveBeenCalledExactlyOnceWith('root',
    { content: '保留沟通时间', recommendation: 1, expectedRuleVersion: 2 });
  expect(api.createRelation).toHaveBeenCalledExactlyOnceWith('root', expect.objectContaining({
    relationType: 'DISAGREE', sourceMessageId: 'new-message', expectedRuleVersion: 2, wager: 1,
  }));
});

it('keeps a skipped reason editable even when storage runs out immediately after a successful vote', async () => {
  auth.user = owner; budget(2); mount();
  fireEvent.click(await screen.findByRole('button', { name: '支持' }));
  await screen.findByText('发布需 2 点');
  fireEvent.change(screen.getByLabelText('理由（可选）'), { target: { value: '请保留这句话' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /一并发布理由/ }));
  fireEvent.click(button('预览表态'));
  const failure = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  try {
    fireEvent.click(button('确认发布 · 2 点'));
    expect(await screen.findByText(/理由未发布/)).toBeVisible();
    expect(screen.getByLabelText('正文')).toHaveValue('请保留这句话');
    expect(screen.getByText(/浏览器无法暂存草稿/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /确认发布/ })).toBeNull();
    expect(api.createRelation).toHaveBeenCalledTimes(1);
    expect(api.createMessage).not.toHaveBeenCalled();
    fireEvent.click(button('反对'));
    expect(screen.getByRole('checkbox', { name: /一并发布理由/ })).not.toBeChecked();
  } finally { failure.mockRestore(); }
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
  api.withDiscussionBatch.mockRejectedValueOnce(Object.assign(new Error('原文已更新'), { code: 'DISCUSSION_CHANGED' }));
  fireEvent.click(button('确认发布 · 22 点'));
  await screen.findByText(/请核对新版原文/);
  expect(await screen.findByLabelText('正文')).toHaveValue('保留我');
  expect(screen.queryByText('确认发布 · 22 点')).toBeNull();
  await screen.findByText('发布需 22 点');
  expect(api.createMessage).not.toHaveBeenCalled();
});

it('does not load the directory until requested and preserves an open response through a person filter', async () => {
  auth.user = owner;
  budget(500);
  const row = { ...preview('another'), author: { id: 'other', username: '乙' }, relation: 'reply', relationId: 'edge' };
  api.getDiscussion.mockResolvedValue({ ...page(), responses: [row] });
  api.getDiscussionPeople.mockResolvedValue({ kind: 'replies', person: row.author, items: [row] });
  mount();
  const entry = await screen.findByRole('button', { name: '参与者' });
  expect(entry).toHaveAttribute('aria-expanded', 'false');
  expect(api.getDiscussionPeople).not.toHaveBeenCalled();
  fireEvent.click(button('回复'));
  const draft = screen.getByRole('textbox', { name: '正文' });
  fireEvent.change(draft, { target: { value: '按人查看也要保留这段文字' } });
  const trigger = button('只看此人');
  fireEvent.click(trigger);
  const directory = within(await screen.findByRole('region', { name: '本版参与者' }));
  expect(await directory.findByText('正文 another')).toHaveAttribute('href', '/discussion?msg=another');
  expect(api.getDiscussionPeople).toHaveBeenCalledExactlyOnceWith(
    { id: 'root', revision: 1, section: 'replies', person: 'other', cursor: undefined }, expect.any(AbortSignal));
  fireEvent.click(directory.getByRole('button', { name: '收起' }));
  expect(screen.queryByRole('region', { name: '本版参与者' })).toBeNull();
  expect(trigger).toHaveFocus();
  expect(draft).toHaveValue('按人查看也要保留这段文字');
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('applies a new participant link on a mounted discussion without resetting the draft or keeping my private tab', async () => {
  auth.user = owner;
  budget(500);
  const speaker = { id: 'other', username: '乙' };
  api.getDiscussionPeople.mockImplementation(async ({ section }) => section === 'mine'
    ? { kind: 'mine', items: [], muted: true }
    : section === 'history' ? { kind: 'history', person: speaker, items: [] } : { kind: 'people', items: [] });
  function Links() {
    const navigate = useNavigate();
    return <>
      <button onClick={() => navigate('/discussion?msg=root&people=history&person=other&revision=1')}>乙的链接</button>
      <button onClick={() => navigate('/discussion?msg=root&people=history&person=other&revision=2')}>过期链接</button>
      <button onClick={() => navigate('/discussion?msg=root')}>纯讨论链接</button>
      <DiscussionPage />
    </>;
  }
  render(<MemoryRouter initialEntries={['/discussion?msg=root&people=mine']}><Links /></MemoryRouter>);
  await screen.findByText('本讨论已单独静音');
  fireEvent.click(button('回复'));
  const draft = screen.getByRole('textbox', { name: '正文' });
  fireEvent.change(draft, { target: { value: '同一条原文上的草稿' } });
  fireEvent.click(button('乙的链接'));
  expect(await screen.findByText(/此人对本版原文暂无可见的公开表态/)).toBeVisible();
  expect(screen.queryByText('本讨论已单独静音')).toBeNull();
  fireEvent.click(button('过期链接'));
  expect(await screen.findByText(/链接中的记录对应旧版原文/)).toBeVisible();
  expect(button('发言与表态')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(button('纯讨论链接'));
  expect(screen.queryByRole('region', { name: '本版参与者' })).toBeNull();
  expect(draft).toBeInTheDocument();
  expect(draft).toHaveValue('同一条原文上的草稿');
  expect(api.getDiscussion).toHaveBeenCalledTimes(1);
});

it('hides the directory for an author-only draft and links real public contributors by ID', async () => {
  auth.user = owner;
  const sample = page();
  sample.stance!.pro.contributors.push({ id: 'speaker', username: '发言人', points: 10 });
  api.getDiscussion.mockResolvedValue({ ...sample, publiclyReadable: false });
  mount('/discussion?msg=root&people=all');
  expect(await screen.findByText('这条发言暂不对访客开放')).toBeVisible();
  expect(screen.queryByRole('button', { name: '参与者' })).toBeNull();
  expect(api.getDiscussionPeople).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('查看 4 位参与者的投入'));
  expect(screen.getByRole('link', { name: '发言人' })).toHaveAttribute('href', '/users/speaker');
  expect(screen.queryByRole('link', { name: '乙' })).toBeNull();
});

it('appends replies, opens individual threads and clears stale content when visibility changes', async () => {
  const reply = (id: string) => ({ ...preview(id), relationId: 'link-' + id, relation: 'reply' });
  api.getDiscussion.mockResolvedValueOnce({ ...page(), responses: [reply('a')], nextCursor: 'cursor' })
    .mockResolvedValueOnce({ ...page(), responses: [reply('b')] });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '加载更多回应' }));
  expect(await screen.findByText('正文 b')).toBeVisible();
  expect(api.getDiscussion).toHaveBeenLastCalledWith('root', 'cursor', expect.any(AbortSignal), 'all');
  expect(screen.getByText('正文 a')).toBeVisible();
  api.getDiscussion.mockRejectedValueOnce(Object.assign(new Error('已限制'), { status: 404 }));
  fireEvent.click(button('刷新讨论'));
  await waitFor(() => expect(screen.queryByText('正文 a')).toBeNull());
  expect(screen.queryByText('关于 root')).toBeNull();
});

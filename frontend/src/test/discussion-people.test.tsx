import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultContactPolicy, type DiscussionPage, type DiscussionPeopleRequest, type InvitationView } from '@gonglun/core';
import { refreshNotifications } from '../data/notifications';
import DiscussionPeople from '../pages/discussion/DiscussionPeople';

const api = vi.hoisted(() => ({ getDiscussionPeople: vi.fn(), muteNotifications: vi.fn() }));
vi.mock('../api', () => ({ api }));
const author = { id: 'author', username: '作者' }, other = { id: 'speaker', username: '周宁' };
const at = '2026-04-10T15:00:00Z';
const page: DiscussionPage = {
  message: { author, id: 'q', revision: 3, excerpt: '计划', content: '计划', kind: '讨论', hasCorrections: false,
    createdAt: at, updatedAt: at }, followState: 'inherited', nextCursor: null, responses: [], stance: null, value: null,
};
const stance = { sourceId: 'decision', side: 'con', createdAt: at };
const response = { ...page.message, id: 'reason', author: other, relationId: 'decision', relation: 'disagree', excerpt: '我反对的理由' };
const actor = { person: other, author: false, response, stance, policy: defaultContactPolicy };
const invitation: InvitationView = {
  id: 'promise', inviter: other, invitee: author, state: 'promised', amount: 15, settlement: 'locked',
  createdAt: at, dueAt: '2099-05-30T12:00:00Z', supporters: 1, canReview: false, policy: defaultContactPolicy,
  question: { reference: { messageId: 'q', revision: 3 }, currentRevision: 3, text: '计划', author },
  requirement: 'answer', votes: { pay: 0, refund: 0 },
};
const close = vi.fn(), refresh = vi.fn();
function view(owner?: string, search = '', source = page) {
  return <MemoryRouter initialEntries={['/discussion?msg=q' + search]}>
    <DiscussionPeople page={source} owner={owner} close={close} refresh={refresh} />
  </MemoryRouter>;
}
function click(label: string | RegExp) { fireEvent.click(screen.getByRole('button', { name: label })); }
beforeEach(() => {
  api.getDiscussionPeople.mockImplementation(async ({ section, cursor }: DiscussionPeopleRequest) => {
    if (section === 'history') return { kind: 'history', person: other, items: [
      { ...stance, current: true, points: 5, reason: response },
      { sourceId: 'previous', side: 'pro', current: false, createdAt: at, points: 1 },
    ] };
    if (section === 'mine') return { kind: 'mine', muted: false, items: [invitation] };
    if (section === 'invitations') return { kind: 'invitations', items: [invitation] };
    if (section === 'replies') return { kind: 'replies', person: other, items: [response] };
    if (section === 'pro') return { kind: 'people', items: [] };
    if (cursor) return { kind: 'people', items: [{ ...actor, person: author, author: true, stance: undefined, response: undefined }] };
    return { kind: 'people', items: [actor], nextCursor: 'others' };
  });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('shows a public action history, with exact reasons and points, without sending a visitor to the graph', async () => {
  render(view());
  expect(await screen.findByText('周宁')).toHaveAttribute('href', '/users/speaker');
  expect(screen.getByText('请此人回应')).toHaveAttribute('href', '/invitations/new?question=q&person=speaker');
  expect(screen.queryByText('与我有关')).toBeNull();
  expect(screen.queryByText('静音此讨论')).toBeNull();
  expect(screen.queryByText('以此人视角看图')).toBeNull();
  click(/周宁 · 反对/);
  expect(await screen.findByText('最新表态')).toBeVisible();
  expect(screen.getByText('投入 5 点')).toBeVisible();
  expect(screen.getByText('投入 1 点')).toBeVisible();
  expect(screen.getByText('我反对的理由')).toHaveAttribute('href', '/discussion?msg=reason');
  expect(screen.queryByText('在消息图中核对 →')).toBeNull();
  expect(api.getDiscussionPeople).toHaveBeenLastCalledWith(
    { section: 'history', id: 'q', revision: 3, person: 'speaker', cursor: undefined }, expect.any(AbortSignal));
  click('← 返回参与者');
  await screen.findByText('周宁');
  click('下一页 →');
  expect(await screen.findByText('原作者')).toBeVisible();
  click('赞同');
  expect(await screen.findByText(/暂无对本版原文明确表示赞同/)).toBeVisible();
  expect(api.getDiscussionPeople).toHaveBeenLastCalledWith(
    { section: 'pro', id: 'q', revision: 3, person: undefined, cursor: undefined }, expect.any(AbortSignal));
});

it('shows terms before opening the composer, including deposit waivers and paused contact', async () => {
  const person = (id: string) => ({ ...actor, person: { username: id, id } });
  api.getDiscussionPeople.mockResolvedValueOnce({ kind: 'people', items: [
    { ...person('押金'), policy: { ...defaultContactPolicy, pricing: 'deposit', minimum: 12, waiver: 'interview' } },
    { ...person('报酬'), policy: { ...defaultContactPolicy, minimum: 20 } },
    { ...person('暂停'), policy: { ...defaultContactPolicy, accepting: false } },
  ] });
  render(view());
  expect(await screen.findByText('联系押金 12 点 · 真实的面试邀请应退回')).toBeVisible();
  expect(screen.getByText('邀答报酬 20 点起 · 可共同出资')).toBeVisible();
  expect(screen.getByText('已暂停接收新邀请')).toBeVisible();
  expect(screen.getAllByText('请此人回应')).toHaveLength(2);
});

it('distinguishes active funding for one quoted part from the current contact policy', async () => {
  const partial = { ...invitation, state: 'funding', amount: 6, requirement: 'evidence',
    question: { ...invitation.question, text: '开放时间', reference: { ...invitation.question.reference, partId: 'body' } },
    policy: { ...defaultContactPolicy, minimum: 20 } };
  api.getDiscussionPeople.mockResolvedValueOnce({ kind: 'people', items: [{ ...actor,
    policy: { ...defaultContactPolicy, minimum: 50 }, invitation: { ...partial, fragment: '开放时间' } }] })
    .mockResolvedValueOnce({ kind: 'invitations', items: [partial] });
  render(view());
  for (const section of ['people', 'invitations']) {
    if (section === 'invitations') click('邀答');
    expect(await screen.findByText('共同出资中')).toBeVisible();
    expect(screen.getByText('受邀片段').parentElement).toHaveTextContent('开放时间');
    expect(screen.getByText('需提交依据')).toBeVisible();
    expect(screen.getByText('报酬 6 / 20 点')).toBeVisible();
    expect(screen.queryByText(/50 点/)).toBeNull();
    expect(screen.queryByText('请此人回应')).toBeNull();
  }
});

it('separates my decisions, existing invitations and a different person’s reading perspective', async () => {
  api.getDiscussionPeople.mockResolvedValueOnce({ kind: 'people', items: [{ ...actor, invitation: { ...invitation, invitee: other, inviter: author } }] });
  render(view(author.id));
  expect(await screen.findByText('查看已有邀答')).toHaveAttribute('href', '/invitations/promise');
  expect(screen.queryByText('请此人回应')).toBeNull();
  expect(screen.getByText('以此人视角看图')).toHaveAttribute('href', '/messages?msg=q&locate=1&perspective=speaker');
  click('邀答');
  expect(await screen.findByText('已承诺')).toBeVisible();
  expect(screen.queryByText('我收到的')).toBeNull();
  click('与我有关');
  expect(await screen.findByText('我收到的')).toBeVisible();
  expect(screen.getByText('我是原作者')).toBeVisible();
  expect(screen.getByText('随上级关注')).toBeVisible();
  expect(screen.getByText('去履行承诺 →')).toHaveAttribute('href', '/invitations/promise');
  expect(screen.getByText('全部待我处理的邀答 →')).toHaveAttribute('href', '/invitations?box=todo');
  click('查看我的直接回应 →');
  await screen.findByText('我反对的理由');
  expect(api.getDiscussionPeople).toHaveBeenLastCalledWith(expect.objectContaining({ section: 'replies', person: author.id }), expect.any(AbortSignal));
});

it('keeps a prior decision tied to its own version and separate from current statements', async () => {
  api.getDiscussionPeople.mockResolvedValueOnce({ kind: 'mine', muted: false, items: [], earlier: {
    sourceId: 'older-position', side: 'pro', revision: 1, content: '原建议周日开放。', createdAt: at,
  } });
  render(view(author.id, '&people=mine'));
  fireEvent.click(await screen.findByText('我在第 1 版表过态 · 赞同'));
  expect(screen.getByText('原建议周日开放。')).toBeVisible();
  expect(screen.getByText('我对本版全文暂无公开表态')).toBeVisible();
  expect(screen.getByText(/这次表态只计入第 1 版。现在是第 3 版/)).toBeVisible();
  expect(screen.getByText('在消息图中核对当时的表态 →')).toHaveAttribute('href', '/messages?msg=older-position&locate=1');
  expect(screen.queryByText('表态记录')).toBeNull();
  click('发言与表态');
  await screen.findByText('周宁');
  expect(screen.queryByText('原建议周日开放。')).toBeNull();
  expect(screen.queryByText('我在第 1 版表过态 · 赞同')).toBeNull();
});

it('keeps the speaker’s identity visible when a shared list no longer has public replies', async () => {
  api.getDiscussionPeople.mockResolvedValueOnce({ kind: 'replies', person: other, items: [] });
  render(view(undefined, '&people=replies&person=speaker&revision=3'));
  expect(await screen.findByText('周宁')).toHaveAttribute('href', '/users/speaker');
  expect(screen.getByText(/暂无此人对本版原文的直接回应/)).toBeVisible();
  expect(screen.queryByText('复制公开回应链接')).toBeNull();
});

it('can mute and restore a discussion independently of public follows, even without an inbox entry', async () => {
  api.muteNotifications.mockRejectedValueOnce(new Error('未能保存偏好')).mockResolvedValue({ ok: true });
  render(view(author.id, '&people=mine'));
  const mute = await screen.findByRole('button', { name: '静音此讨论' });
  expect(api.muteNotifications).not.toHaveBeenCalled();
  expect(mute).toHaveAccessibleDescription(/资金通知照常，邀答期限继续计算/);
  fireEvent.click(mute);
  expect(await screen.findByRole('alert')).toHaveTextContent('未能保存偏好');
  click('静音此讨论');
  expect(await screen.findByText('本讨论已单独静音')).toBeVisible();
  expect(api.muteNotifications).toHaveBeenLastCalledWith('q', true);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('随上级关注')).toBeVisible();
  expect(screen.getByText('去履行承诺 →')).toHaveAttribute('href', '/invitations/promise');
  click('恢复此讨论通知');
  expect(await screen.findByText('本讨论未单独静音')).toBeVisible();
  expect(api.muteNotifications).toHaveBeenLastCalledWith('q', false);
  expect(api.getDiscussionPeople).toHaveBeenCalledTimes(1);

  api.getDiscussionPeople.mockResolvedValueOnce({ kind: 'mine', muted: true, items: [] });
  act(() => refreshNotifications());
  expect(await screen.findByText('恢复此讨论通知')).toBeEnabled();
  expect(api.getDiscussionPeople).toHaveBeenCalledTimes(2);
});

it('distinguishes support without a pledge from my portion of the pool and from someone else’s payment', async () => {
  const funded = { ...invitation, inviter: other, invitee: { id: 'third', username: '第三人' } };
  api.getDiscussionPeople.mockResolvedValueOnce({ kind: 'mine', muted: false, items: [
    { ...funded, id: 'encouragement', myContribution: 0 },
    { ...funded, id: 'pooled', myContribution: 5, state: 'answered', settlement: 'pending', confirmed: true },
    { ...funded, id: 'returned', myContribution: 2, state: 'declined', settlement: 'refunded' },
    { ...funded, id: 'settled', myContribution: 3, state: 'answered', settlement: 'paid' },
  ] });
  render(view(author.id, '&people=mine'));
  expect(await screen.findByText('我支持的')).toBeVisible();
  expect(screen.getByText('我未出资')).toBeVisible();
  expect(screen.getAllByText('我参与出资的')).toHaveLength(3);
  expect(screen.getByText('我出资 5 点（已确认）')).toBeVisible();
  expect(screen.getByText('我的 2 点已退回')).toBeVisible();
  expect(screen.getByText('我的 3 点已支付')).toBeVisible();
  expect(screen.queryByText('核对回应 →')).toBeNull();
  expect(screen.queryByText('我出资 15 点')).toBeNull();
});

it.each(['history', 'replies'] as const)('copies only the public %s scope and version from a deep link', async section => {
  render(view(author.id, '&people=' + section + '&person=speaker&revision=3&cursor=local-only&perspective=private'));
  const copy = await screen.findByRole('button', { name: section === 'history' ? '复制公开表态链接' : '复制公开回应链接' });
  expect(screen.getByText('周宁')).toHaveAttribute('href', '/users/speaker');
  fireEvent.click(copy);
  const url = new URL((await screen.findByLabelText('复制此链接') as HTMLTextAreaElement).value);
  expect(url.pathname).toBe('/discussion');
  expect(Object.fromEntries(url.searchParams)).toEqual({ msg: 'q', revision: '3', person: 'speaker', people: section });
  expect(api.getDiscussionPeople).toHaveBeenCalledWith(expect.objectContaining({ section, cursor: undefined, person: 'speaker' }),
    expect.any(AbortSignal));
});

it('cancels an in-flight section when switching and rechecks on discussion refresh', async () => {
  let finish!: (value: unknown) => void;
  api.getDiscussionPeople.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const active = render(view(author.id));
  const first = api.getDiscussionPeople.mock.calls[0]![1] as AbortSignal;
  click('与我有关');
  expect(await screen.findByText('我收到的')).toBeVisible();
  expect(first.aborted).toBe(true);
  await act(async () => finish({ kind: 'people', items: [actor] }));
  expect(screen.queryByText('我反对的理由')).toBeNull();
  api.getDiscussionPeople.mockResolvedValueOnce({ kind: 'mine', muted: false, items: [] });
  active.rerender(view(author.id, '', { ...page }));
  expect(screen.queryByText('我收到的')).toBeNull();
  expect(await screen.findByText(/你在这一版还没有/)).toBeVisible();
});

it('never attributes a link from another edition or an expired continuation to this edition', async () => {
  api.getDiscussionPeople.mockResolvedValueOnce({ kind: 'people', items: [actor], nextCursor: 'expired' })
    .mockRejectedValueOnce(new Error('这次翻页已失效'));
  render(view(undefined, '&people=history&revision=2&person=speaker'));
  expect(await screen.findByText(/对应旧版原文/)).toBeVisible();
  await screen.findByText('周宁');
  expect(api.getDiscussionPeople).toHaveBeenCalledWith(expect.objectContaining({ section: 'all', person: undefined }), expect.any(AbortSignal));
  click('下一页 →');
  const alert = within(await screen.findByRole('alert'));
  fireEvent.click(alert.getByText('刷新讨论'));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(await screen.findByText('周宁')).toBeVisible();
  expect(api.getDiscussionPeople).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: undefined }), expect.any(AbortSignal));
});

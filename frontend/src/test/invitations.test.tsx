import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_RULES, defaultContactPolicy, type InvitationView } from '@gonglun/core';
import { publishReaderPoints } from '../components/readerPoints';
import { WorkbenchContact, WorkbenchInvitation, WorkbenchInvitations } from '../components/WorkbenchInvitations';
import { recoverPublication } from '../pages/discussion/draftStorage';
import InvitationPage from '../pages/invitations/InvitationPage';
import UserPage from '../pages/UserPage';
import { authReturnPath, readerExit } from '../utils/authReturnPath';

const { api, auth } = vi.hoisted(() => ({
  api: {
    getDiscussion: vi.fn(), getInvitations: vi.fn(), getInvitationTasks: vi.fn(), getInvitation: vi.fn(), getContact: vi.fn(), getContactActivity: vi.fn(),
    findContacts: vi.fn(), withDiscussionBatch: vi.fn(), getCurrentRules: vi.fn(), createMessage: vi.fn(),
    createRelation: vi.fn(), saveContactPolicy: vi.fn(), getInvitationCounts: vi.fn(),
  },
  auth: { user: { id: 'asker' } as {id: string} | null, loading: false },
}));
vi.mock('../api', () => ({ api }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));

const author = { id: 'author', username: '原作者' };
const expert = { id: 'expert', username: '检测员' };
const contact = { ...expert, policy: defaultContactPolicy, blocked: false };
const row: InvitationView = {
  id: 'invite-1', inviter: { id: 'asker', username: '发起人' }, invitee: expert,
  question: { reference: { messageId: 'question', revision: 2 }, currentRevision: 3, text: '提供依据吗？', author },
  policy: defaultContactPolicy, state: 'open', amount: 0, supporters: 0, settlement: 'none', requirement: 'answer',
  createdAt: '2026-12-16T00:00:00.000Z', dueAt: '2099-12-16T00:00:00.000Z', canReview: false, votes: { pay: 0, refund: 0 },
};
function visit(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/invitations/:invitationId?" element={<InvitationPage />} />
    <Route path="/users/:userId" element={<UserPage />} />
  </Routes></MemoryRouter>);
}
function points(owner: string, available = 200) {
  auth.user = { id: owner };
  publishReaderPoints({ owner, available, failed: false, timer: null });
}
beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  points('asker');
  api.getCurrentRules.mockResolvedValue({ version: 8, parameters: DEFAULT_RULES });
  api.withDiscussionBatch.mockImplementation(async (_: string, work: () => Promise<unknown>) => work());
  api.getInvitations.mockResolvedValue({ invitations: [] });
  api.getInvitation.mockResolvedValue({ invitations: [row] });
  api.getDiscussion.mockResolvedValue({ message: { author, id: 'question', revision: 2, content: '请说明材质依据', textPartId: 'body' } });
  api.getContact.mockImplementation(async (id: string) => ({ person: id === 'author' ? { ...contact, ...author } : contact, messages: [] }));
  api.findContacts.mockResolvedValue({ people: [contact] });
  api.createMessage.mockResolvedValue({ id: 'text-id', revision: 1 });
  api.createRelation.mockResolvedValue({ id: 'invite-1' });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.restoreAllMocks(); publishReaderPoints(null); });

it('opens my deadline list without posting, distinguishes personal decisions and pages by opaque cursor', async () => {
  const person = row.inviter, question = { ...row.question, currentRevision: 2 };
  api.getInvitationTasks.mockResolvedValueOnce({ items: [
    { ...row, question, invitee: person, inviter: expert, state: 'promised' },
    { ...row, id: 'pending', question, state: 'answered', answer: question, settlement: 'pending', amount: 13, myContribution: 5 },
  ], nextCursor: 'early' }).mockResolvedValueOnce({ items: [
    { ...row, id: 'dispute', invitee: person, inviter: expert, state: 'answered', settlement: 'disputed',
      reviewStartsAt: '2099-12-14T12:00:00.000Z' },
  ] });
  visit('/invitations?box=todo');
  expect(await screen.findByRole('link', { name: '去履行承诺 →' })).toHaveAttribute('href', '/invitations/invite-1');
  expect(screen.getByText(/你出资 5 点.*自动支付/)).toBeVisible();
  expect(screen.getByRole('link', { name: '核对回应 →' })).toHaveAttribute('href', '/invitations/pending');
  expect(screen.getAllByRole('link', { name: '查看我的参与' })[0]).toHaveAttribute('href', '/discussion?msg=question&people=mine');
  fireEvent.click(screen.getByRole('button', { name: '下一页 →' }));
  expect(await screen.findByRole('link', { name: '去补答 →' })).toHaveAttribute('href', '/invitations/dispute');
  expect(api.getInvitationTasks).toHaveBeenLastCalledWith('early', expect.any(AbortSignal));
  expect(screen.queryByText('查看我的参与')).toBeNull();
  expect(api.getInvitations).not.toHaveBeenCalled();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});
it('requires login before loading any personal invitation deadlines', async () => {
  auth.user = null;
  visit('/invitations?box=todo');
  expect(screen.getByRole('link', { name: /登录/ })).toHaveAttribute('href', '/login');
  expect(api.getInvitationTasks).not.toHaveBeenCalled();
});
it('opens the guest’s corresponding public statement history without requiring a graph account', async () => {
  auth.user = null;
  api.getContactActivity.mockResolvedValue({ kind: 'positions', items: [{
    message: { id: 'source', author, revision: 3, excerpt: '一条原文' },
    person: { sourceId: 'position', side: 'pro', createdAt: row.createdAt },
  }] });
  visit('/users/expert?section=stances');
  expect(await screen.findByRole('link', { name: /检测员 · 赞同/ })).toHaveAttribute('href',
    '/discussion?msg=source&people=history&person=expert&revision=3');
});

it('preserves the author choice when the suggested participant is unavailable', async () => {
  api.getContact.mockRejectedValueOnce({ status: 404 });
  visit('/invitations/new?question=question');
  fireEvent.click(await screen.findByText('检测员'));
  expect(await screen.findByRole('button', { name: '发出邀请' })).toBeTruthy();
  expect(api.createRelation).not.toHaveBeenCalled();
});
it('renders redacted events without their actor or vote and avoids offering to approve an unreadable answer', async () => {
  api.getInvitation.mockResolvedValue({ invitations: [{ ...row, state: 'answered', settlement: 'pending',
    amount: 20, myContribution: 20, answer: { ...row.question, text: null },
    events: [{ restricted: true, createdAt: row.createdAt, id: 'hidden' }] }] });
  visit('/invitations/invite-1');
  expect(await screen.findByText('此项记录暂时无法公开查看')).toBeTruthy();
  expect(screen.queryByText('确认支付')).toBeNull();
  expect(screen.getByText('提出异议')).toBeTruthy();
});
it('shows only a notice when the entire invitation is restricted', async () => {
  api.getInvitation.mockResolvedValue({ invitations: [{ id: 'hidden', restricted: true }] });
  visit('/invitations/hidden');
  expect(await screen.findByText(/原文暂时无法公开查看/)).toBeTruthy();
  expect(screen.queryByText('邀请已发出')).toBeNull();
});
it('loads earlier events, keeping the current objection and latest events in view', async () => {
  const event = { id: 'event', actor: expert, action: 'invite-accept', createdAt: row.createdAt };
  api.getInvitation.mockResolvedValueOnce({ invitations: [{ ...row, state: 'answered', settlement: 'disputed',
    objection: { ...event, id: 'why', action: 'invite-dispute', reason: '费用还有一项没有回答' },
    events: [event], eventCursor: 22,
  }] }).mockResolvedValueOnce({ invitations: [{ ...row, events: [{ ...event, id: 'older', action: 'invite-support', amount: 34 }] }] });
  visit('/invitations/invite-1');
  fireEvent.click(await screen.findByText('查看更早记录'));
  await screen.findByText(/我也想知道 · 34 点/);
  expect(api.getInvitation).toHaveBeenLastCalledWith('invite-1', undefined, 22);
  expect(screen.getByText('费用还有一项没有回答')).toBeTruthy();
  expect(screen.getByText(/承诺回应/)).toBeTruthy();
  expect(screen.queryByText('查看更早记录')).toBeNull();
});
it('makes a sponsor explicitly confirm the pledge amount separately from ordinary costs', async () => {
  points('reader');
  visit('/invitations/invite-1');
  fireEvent.click(await screen.findByText('我也想知道'));
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '60' } });
  await screen.findByText('本次占用 62 点');
  fireEvent.click(screen.getByRole('button', { name: '确认出资 60 点' }));
  await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
  expect(api.createRelation.mock.calls[0]![1]).toMatchObject({ relationType: 'INVITE_SUPPORT', payload: { amount: 60 } });
});
it('selects someone who never posted, references just the chosen text, and submits one priced batch', async () => {
  visit('/invitations/new?question=question');
  fireEvent.click(await screen.findByText('换个人'));
  fireEvent.click(await screen.findByText('检测员'));
  fireEvent.click(screen.getByText('只引用一段'));
  const quote = screen.getByRole('textbox', { name: /选中要回应/ }) as HTMLTextAreaElement;
  quote.setSelectionRange(3, 5);
  fireEvent.click(screen.getByText('使用选中片段'));
  expect(screen.getByText('材质')).toBeTruthy();
  fireEvent.click(screen.getByText('引用并另写问题'));
  fireEvent.change(screen.getByRole('textbox', { name: '公开问题' }), { target: { value: '有报告吗？' } });
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '100' } });
  expect(await screen.findByText('本次占用 122 点')).toBeTruthy();
  expect(screen.getByText(/对方可以静音提醒，发出邀请不代表对方已读/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '发出邀请' }));
  await screen.findByText('已发出公开邀请。');
  expect(api.withDiscussionBatch).toHaveBeenCalledTimes(1);
  expect(api.createMessage).toHaveBeenCalledWith('root', { content: '有报告吗？', expectedRuleVersion: 8, recommendation: 1 });
  expect(api.createRelation.mock.calls.map(c => c[1])).toMatchObject([
    { relationType: 'REPLY', sourceMessageId: 'text-id', targetRefs: [{ reference: { messageId: 'question', revision: 2, partId: 'body', range: { start: 3, end: 5 } } }] },
    { relationType: 'INVITE_RESPONSE', payload: { inviteeId: 'expert', amount: 100 }, targetRefs: [{ reference: { messageId: 'text-id', revision: 1 } }] },
  ]);
});
const multi: InvitationView = {
  ...row, question: { ...row.question, text: '哪天？几点？哪天？' }, itemProgress: { matched: 0, total: 3 },
  items: [0, 3, 6].map((start, index) => ({
    number: index + 1,
    question: { messageId: 'question', revision: 2, partId: 'body', range: { start, end: start + 3 } },
  })),
};
const clickButton = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
it('sends only pinned references after splitting and editing a new question, retaining one publication and charge', async () => {
  visit('/invitations/new?person=expert');
  const editor = await screen.findByLabelText('公开问题');
  fireEvent.change(editor, { target: { value: '  📍哪里？哪天？几点？  ' } });
  clickButton('按问号拆分');
  expect(screen.getByText('共 3 问')).toBeVisible();
  fireEvent.change(editor, { target: { value: '  📍哪里？星期几？几点？  ' } });
  expect(screen.getByText(/已取消改动处/)).toBeVisible();
  expect(screen.getByText('共 2 问')).toBeVisible();
  clickButton('按问号拆分');
  clickButton('移除第 2 问');
  expect(await screen.findByText('本次占用 20 点')).toBeVisible();
  clickButton('发出邀请');
  await screen.findByText('已发出公开邀请。');
  expect(api.createMessage).toHaveBeenCalledTimes(1);
  expect(api.createMessage.mock.calls[0]![1].content).toBe('📍哪里？星期几？几点？');
  expect(api.createRelation).toHaveBeenCalledTimes(1);
  expect(api.createRelation.mock.calls[0]![1].questionRefs).toEqual([
    { messageId: 'text-id', revision: 1, partId: 'body', range: { start: 0, end: 5 } },
    { messageId: 'text-id', revision: 1, partId: 'body', range: { start: 9, end: 12 } },
  ]);
});

it('reuses exact workbench selections without copying text into the URL or losing the version', async () => {
  const message = { id: 'q', authorId: 'author', author: '甲', kind: 'normal' as const, content: '甲？乙？', revision: 3, createdAt: '' };
  const units = [2, 0].map(start => ({ messageId: 'q', selection: { kind: 'text' as const, start, len: 2, text: '用户选段' },
    reference: { messageId: 'q', revision: 3, partId: 'speech', range: { start, end: start + 2 } } }));
  api.getInvitationCounts.mockResolvedValue({ counts: { q: { total: 0, answered: 0 } } });
  const view = (n: number) => <MemoryRouter><WorkbenchInvitations owner="asker" rows={[message]}>
    <WorkbenchInvitation message={message} selectedUnits={units.slice(0, n)} />
  </WorkbenchInvitations></MemoryRouter>;
  const active = render(view(1));
  expect(await screen.findByText('请回应选段')).toHaveAttribute('href', '/invitations/new?question=q&revision=3&part=speech&range=2-4');
  active.rerender(view(2));
  const link = screen.getByText('请回应这 2 问').getAttribute('href')!;
  expect(link).toBe('/invitations/new?question=q&revision=3&part=speech&items=0-2%2C2-4');
  active.unmount();
  api.getDiscussion.mockResolvedValue({ message: { ...message, author, textPartId: 'speech' } });
  visit(link);
  expect(await screen.findByText('共 2 问')).toBeVisible();
  await screen.findByText('本次占用 2 点');
  clickButton('发出邀请');
  await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
  expect(api.createRelation.mock.calls[0]![1].questionRefs).toEqual([units[1]!.reference, units[0]!.reference]);
  expect(api.createMessage).not.toHaveBeenCalled();
});

it('rejects stale selection links before offering a paid operation', async () => {
  visit('/invitations/new?question=question&revision=1&part=body&items=1-3%2C3-5');
  expect(await screen.findByRole('alert')).toHaveTextContent('无法沿用这些标注');
  expect(screen.getByRole('link', { name: /重新选择/ })).toHaveAttribute('href', '/invitations/new?question=question');
  expect(screen.queryByRole('button', { name: '发出邀请' })).toBeNull();
  expect(api.withDiscussionBatch).not.toHaveBeenCalled();
});

it('keeps absolute offsets when splitting a selected passage containing CRLF, emoji and repeated phrases', async () => {
  const content = '背景\r\n  📍哪天？\r\n哪天？\r\n尾注';
  api.getDiscussion.mockResolvedValue({ message: { author, id: 'question', revision: 2, content, textPartId: 'speech' } });
  visit('/invitations/new?question=question');
  fireEvent.click(await screen.findByText('只引用一段'));
  const input = screen.getByLabelText(/在原文中选中/) as HTMLTextAreaElement;
  input.setSelectionRange(input.value.indexOf('  '), input.value.indexOf('\n尾注'));
  clickButton('使用选中片段');
  clickButton('按行拆分');
  expect(screen.getByText('共 2 问')).toBeVisible();
  await screen.findByText('本次占用 2 点');
  clickButton('发出邀请');
  await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
  expect(api.createRelation.mock.calls[0]![1]).toMatchObject({
    targetRefs: [{ reference: { range: { start: 4, end: 16 } } }],
    questionRefs: [{ partId: 'speech', range: { start: 6, end: 11 } }, { partId: 'speech', range: { start: 13, end: 16 } }],
  });
});

it('submits one reply with only the explicitly answered items, without counting the deposit reason', async () => {
  points('expert');
  api.getInvitation.mockResolvedValue({ invitations: [{
    ...multi, amount: 20, policy: { ...defaultContactPolicy, pricing: 'deposit', minimum: 20 },
  }] });
  visit('/invitations/invite-1');
  fireEvent.click(await screen.findByText('现在回应'));
  fireEvent.change(screen.getByLabelText('第 2 问的回答'), { target: { value: '  🕗 八点。  ' } });
  expect(screen.getByText(/第 1、3 问仍未标注/)).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.change(screen.getByLabelText(/保留押金的理由/), { target: { value: '重复邀请' } });
  await screen.findByText('本次占用 20 点');
  clickButton('回应并申请保留押金');
  await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
  const body = api.createMessage.mock.calls[0]![1].content;
  expect(body).toBe('第 2 问\n🕗 八点。\n\n申请保留押金的理由\n重复邀请');
  const relation = api.createRelation.mock.calls[0]![1];
  expect(relation.payload).toEqual({ itemNumbers: [2], retain: true });
  expect(relation.answerRefs).toEqual([{ messageId: 'text-id', revision: 1, partId: 'body', range: { start: 6, end: 12 } }]);
});

it('marks a shared answer passage, removes one association, and retains the surviving match after a prefix edit', async () => {
  points('expert');
  api.getInvitation.mockResolvedValue({ invitations: [multi] });
  visit('/invitations/invite-1');
  fireEvent.click(await screen.findByText('现在回应'));
  clickButton('整段标注');
  const editor = screen.getByLabelText('公开回应') as HTMLTextAreaElement;
  fireEvent.change(editor, { target: { value: '  周六。周六。' } });
  editor.setSelectionRange(5, 8);
  clickButton('对应第 3 问');
  clickButton('对应第 1 问');
  clickButton('取消第 1 问的对应');
  fireEvent.change(editor, { target: { value: '  通知。周六。周六。' } });
  await screen.findByText('本次占用 20 点');
  clickButton('现在回应');
  await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
  expect(api.createRelation.mock.calls[0]![1]).toMatchObject({ payload: { itemNumbers: [3] },
    answerRefs: [{ messageId: 'text-id', range: { start: 6, end: 9 } }] });
});

it('highlights the pinned question, filters missing items, and identifies them on a whole-invitation dispute', async () => {
  const answer = { ...row.question, reference: { messageId: 'reply', revision: 1 }, text: '正文。八点。其他说明。', author: expert };
  const item = { ...multi, state: 'answered', answer, settlement: 'pending', myContribution: 10,
    itemProgress: { total: 3, matched: 1 }, items: multi.items!.map(i => i.number !== 2 ? i :
      { ...i, answer: { messageId: 'reply', revision: 1, partId: 'body', range: { start: 3, end: 6 } } }) };
  api.getInvitation.mockResolvedValue({ invitations: [item] });
  visit('/invitations/invite-1?item=2');
  expect(await screen.findByText('已对应 1 / 3 问')).toBeVisible();
  expect(screen.getByText('正文。八点。其他说明。')).toBeVisible();
  const selected = screen.getByRole('listitem', { name: '第 2 问' });
  expect(selected).toHaveAttribute('aria-current', 'location');
  clickButton('第 2 问 · 查看本人回答上下文');
  expect(selected.querySelector('mark')?.textContent).toBe('八点。');
  expect(screen.getByRole('button', { name: '复制第 2 问链接' })).toBeVisible();
  clickButton('未标注 2');
  expect(screen.queryByRole('listitem', { name: '第 2 问' })).toBeNull();
  expect(screen.getAllByText('未标注对应回答')).toHaveLength(2);
  clickButton('提出异议');
  fireEvent.click(screen.getByRole('checkbox', { name: /第 3 问/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /第 1 问/ }));
  fireEvent.change(screen.getByLabelText('公开异议理由'), { target: { value: '漏了日期。' } });
  await waitFor(() => expect(screen.getByRole('button', { name: '提出异议' })).toBeEnabled());
  clickButton('提出异议');
  await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
  expect(api.createRelation.mock.calls[0]![1].payload).toEqual({ itemNumbers: [1, 3], content: '漏了日期。' });
});

it('pins an existing answer, charges one relation and never republishes the original text', async () => {
  points('expert', 2);
  const speech = { id: 'stored', author: expert, revision: 4, excerpt: '已有公开说明', createdAt: row.createdAt };
  api.getContact.mockResolvedValue({ person: contact, messages: [speech] });
  api.getDiscussion.mockResolvedValue({ message: { ...speech, textPartId: 'paragraph', content: '  背景。\r\n📚 八点。' } });
  api.getInvitation.mockResolvedValue({ invitations: [multi] });
  visit('/invitations/invite-1');
  fireEvent.click(await screen.findByText('现在回应'));
  fireEvent.change(screen.getByLabelText('第 1 问的回答'), { target: { value: '未提交的草稿' } });
  clickButton('引用已有发言');
  fireEvent.click(await screen.findByText('已有公开说明'));
  const editor = await screen.findByLabelText('已选公开发言') as HTMLTextAreaElement;
  expect(editor.readOnly).toBe(true);
  editor.setSelectionRange(editor.value.indexOf('八'), editor.value.length);
  clickButton('对应第 2 问');
  clickButton('逐项填写');
  expect(screen.getByDisplayValue('未提交的草稿')).toBeVisible();
  clickButton('引用已有发言');
  await screen.findByText('本次占用 2 点');
  clickButton('引用这条发言作答');
  await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
  expect(api.createMessage).not.toHaveBeenCalled();
  const call = api.createRelation.mock.calls[0]![1];
  expect(call.sourceRefs).toEqual([{ messageId: 'stored', revision: 4 }]);
  expect(call.answerRefs).toEqual([{ messageId: 'stored', revision: 4, partId: 'paragraph', range: { start: 10, end: 13 } }]);
  expect(call.payload).toEqual({ itemNumbers: [2] });
  expect(JSON.stringify(call)).not.toMatch(/未提交的草稿|八点/);
});

it('never binds a changed or foreign publication and clears a prior selection when changing source', async () => {
  points('expert');
  const own = { id: 'stored', author: expert, revision: 4, excerpt: '我的旧版', createdAt: row.createdAt };
  api.getInvitation.mockResolvedValue({ invitations: [multi] });
  api.getContact.mockResolvedValue({ person: contact, messages: [own,
    { ...own, id: 'question', excerpt: '不能自问自答' }, { ...own, id: 'other', author, excerpt: '其他人的发言' }] });
  const record = { ...own, textPartId: 'body', content: '公开说明' };
  api.getDiscussion.mockResolvedValueOnce({ message: { ...record, revision: 5 } })
    .mockResolvedValueOnce({ message: { ...record, author } }).mockResolvedValueOnce({ message: record });
  visit('/invitations/invite-1');
  fireEvent.click(await screen.findByText('现在回应'));
  clickButton('引用已有发言');
  fireEvent.click(await screen.findByText('我的旧版'));
  expect(await screen.findByText(/这条发言已更新/)).toBeVisible();
  expect(screen.queryByText('不能自问自答')).toBeNull();
  expect(screen.queryByText('其他人的发言')).toBeNull();
  fireEvent.click(await screen.findByText('我的旧版'));
  expect(await screen.findByText(/请换一条自己公开/)).toBeVisible();
  expect(screen.getByRole('button', { name: '引用这条发言作答' })).toBeDisabled();
  fireEvent.click(screen.getByText('我的旧版'));
  fireEvent.click(await screen.findByText('换一条发言'));
  expect(screen.queryByLabelText('已选公开发言')).toBeNull();
  expect(screen.getByRole('button', { name: '引用这条发言作答' })).toBeDisabled();
  expect(api.createRelation).not.toHaveBeenCalled();
});

it('bounds repeated long excerpts but keeps the entire answer in its context', async () => {
  const text = '说明。'.repeat(300) + '完整结尾。';
  const answer = { ...multi.question, reference: { messageId: 'long', revision: 1 }, currentRevision: 1, author: expert, text };
  api.getInvitation.mockResolvedValue({ invitations: [{ ...multi, answer, state: 'answered', itemProgress: { matched: 3, total: 3 },
    items: multi.items!.map(i => ({ ...i, answer: { ...answer.reference, partId: 'body', range: { start: 0, end: text.length } } })) }] });
  visit('/invitations/invite-1?item=3');
  const group = await screen.findByRole('listitem', { name: '第 3 问' });
  expect(group.textContent).not.toContain('完整结尾');
  clickButton('第 3 问 · 查看本人回答上下文');
  expect(group.querySelector('mark')?.textContent).toBe(text);
});

it('offers the existing invitation instead of charging for a duplicate, and hides recipient controls from others', async () => {
  api.getInvitations.mockResolvedValue({ invitations: [row] });
  visit('/invitations/new?question=question&person=expert');
  await screen.findByText(/这一版已经请过/);
  expect(screen.queryByRole('button', { name: '发出邀请' })).toBeNull();
  fireEvent.click(screen.getAllByText('查看详情 →')[0]!);
  await screen.findByText(/原文已更新至第 3 版/);
  expect(screen.queryByText('现在回应')).toBeNull();
  expect(api.createRelation).not.toHaveBeenCalled();
});

it('uses the original deposit terms, requires a public reason and keeps text after a failed submission', async () => {
  points('expert');
  api.getInvitation.mockResolvedValue({ invitations: [{ ...row, amount: 45, settlement: 'locked',
    policy: { ...defaultContactPolicy, pricing: 'deposit', minimum: 45, waiver: 'interview' } }] });
  api.createRelation.mockRejectedValueOnce(new Error('请重新核对'));
  visit('/invitations/invite-1');
  await screen.findByText(/真实的面试邀请/);
  fireEvent.click(await screen.findByText('现在回应'));
  fireEvent.change(screen.getByLabelText('公开回应'), { target: { value: '不参加' } });
  expect(await screen.findByText('本次占用 20 点')).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox'));
  const send = screen.getByRole('button', { name: '回应并申请保留押金' }) as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/保留押金的理由/), { target: { value: '与面试无关' } });
  fireEvent.click(send);
  await screen.findByText('请重新核对');
  expect(screen.getByDisplayValue('与面试无关')).toBeTruthy();
  expect(api.createMessage.mock.calls[0]![1].content).toContain('与面试无关');
  expect(api.createRelation.mock.calls[0]![1]).toMatchObject({ relationType: 'INVITE_ANSWER', payload: { retain: true } });
});
it('opens a named graph independently of the contact policy and links verified conversation context', async () => {
  api.getContact.mockResolvedValue({ person: { ...contact, policy: { ...contact.policy, accepting: false } },
    messages: [{ id: 'speech', excerpt: '我的回应', author: expert, createdAt: row.createdAt,
      inReplyTo: { relation: 'reply', message: { id: 'first', author, excerpt: '最初的问题' } },
      updates: [{ id: 'later', relation: 'disagree', author, excerpt: '另一条质疑' }] }] });
  visit('/users/expert');
  expect(await screen.findByRole('link', { name: '以此人的视角阅览 →' })).toHaveAttribute('href', '/messages?perspective=expert');
  expect(await screen.findByRole('link', { name: '以此人视角看图' })).toHaveAttribute('href', '/messages?msg=speech&locate=1&perspective=expert');
  expect(screen.getByText('最初的问题')).toHaveAttribute('href', '/discussion?msg=first');
  expect(screen.getByText('另一条质疑')).toHaveAttribute('href', '/discussion?msg=later');
  expect(screen.queryByText('向这位与会者提问')).not.toBeInTheDocument();
  expect(api.getContactActivity).not.toHaveBeenCalled();
  expect(authReturnPath({ returnTo: '/messages?perspective=expert' })).toBe('/messages?perspective=expert');
});
it('refreshes the first page when a contact continuation expires instead of recycling the expired link', async () => {
  api.getContact.mockResolvedValueOnce({ person: contact, messages: [], nextCursor: 'expired' })
    .mockRejectedValueOnce(new Error('这次翻页已失效，请返回第一页'))
    .mockResolvedValueOnce({ person: contact, messages: [], nextCursor: 'fresh' })
    .mockResolvedValueOnce({ person: contact, messages: [] });
  visit('/users/expert');
  fireEvent.click(await screen.findByText(/更早的发言/));
  fireEvent.click(await screen.findByRole('button', { name: '返回第一页' }));
  fireEvent.click(await screen.findByText(/更早的发言/));
  expect(await screen.findByRole('button', { name: /上一页/ })).toBeVisible();
  expect(api.getContact.mock.calls.map(([, cursor]) => cursor)).toEqual([undefined, 'expired', undefined, 'fresh']);
});

it('keeps public actions and the reader’s personal comparison separate, with links to both records', async () => {
  const message = { id: 'subject', revision: 2, author, excerpt: '共同讨论的原文' };
  api.getContactActivity.mockImplementation(async (_: string, section: string, cursor?: string) => {
    if (section === 'comparison') return { kind: 'positions', items: [{ message,
      person: { sourceId: 'their-vote', side: 'con', createdAt: row.createdAt },
      mine: { sourceId: 'my-vote', side: cursor ? 'con' : 'pro', createdAt: row.createdAt } }], nextCursor: cursor ? undefined : 'next-comparison' };
    if (section === 'dialogue') return { kind: 'dialogue', items: [] };
    return { kind: 'invitations', items: [row] };
  });
  visit('/users/expert?section=responses');
  expect(await screen.findByText('提供依据吗？')).toBeVisible();
  fireEvent.click(screen.getByText('我和此人'));
  expect(await screen.findByText('还没有可见的直接往来。')).toBeVisible();
  fireEvent.click(screen.getByText('观点对照'));
  expect(await screen.findByText('立场不同')).toBeVisible();
  expect(screen.getByRole('link', { name: /检测员 · 反对/ })).toHaveAttribute('href', '/messages?msg=their-vote&locate=1');
  expect(screen.getByRole('link', { name: /我 · 赞同/ })).toHaveAttribute('href', '/messages?msg=my-vote&locate=1');
  fireEvent.click(screen.getByText(/更早的记录/));
  expect(await screen.findByText('立场相同')).toBeVisible();
  expect(api.getContactActivity).toHaveBeenLastCalledWith('expert', 'comparison', 'next-comparison', expect.any(AbortSignal));
  fireEvent.click(screen.getByText('待处理'));
  expect(await screen.findByText('提供依据吗？')).toBeVisible();
  expect(api.getContactActivity).toHaveBeenLastCalledWith('expert', 'pending', undefined, expect.any(AbortSignal));
  fireEvent.click(screen.getByRole('link', { name: '公开发言' }));
  expect(await screen.findByText('本页暂无可见发言。')).toBeVisible();
});
it('never requests a comparison for a guest or creates an identity from a profile link', async () => {
  auth.user = null;
  visit('/users/expert?section=comparison');
  expect(await screen.findByText('登录查看')).toHaveAttribute('href', '/login');
  expect(screen.getByRole('link', { name: '登录后以此人的视角阅览 →' })).toHaveAttribute('href', '/login');
  expect(api.getContactActivity).not.toHaveBeenCalled();
});
it('prevents an unaffordable invitation and preserves the login destination from a public contact card', async () => {
  points('asker', 1);
  visit('/users/expert');
  fireEvent.click(await screen.findByText('向这位与会者提问'));
  fireEvent.change(await screen.findByLabelText('公开问题'), { target: { value: '可以参加吗？' } });
  await screen.findByText(/还差 19 点/);
  expect((screen.getByRole('button', { name: '发出邀请' }) as HTMLButtonElement).disabled).toBe(true);
  expect(authReturnPath({ returnTo: '/invitations/new?person=expert' })).toBe('/invitations/new?person=expert');
  expect(authReturnPath({ returnTo: '/users/expert' })).toBe('/users/expert');
  expect(readerExit({ returnTo: '/users/expert' })).toMatchObject({ path: '/users/expert', label: '返回名片' });
  expect(readerExit({ returnTo: '/invitations/new?person=expert' })).toMatchObject({ path: '/invitations/new?person=expert' });
  expect(authReturnPath({ returnTo: '/users/../foreign' })).toBe('/');
});
it('keeps standalone author lists independent of the site router', () => {
  const message = { id: 'q', authorId: 'writer', author: '作者', kind: 'normal' as const, content: '问题', createdAt: '' };
  render(<WorkbenchInvitations owner="reader" rows={[message]}>
    <WorkbenchContact message={message} /><WorkbenchInvitation message={message} />
  </WorkbenchInvitations>);
  expect(screen.queryByRole('link')).toBeNull();
});
it('never treats imported names as site accounts or consults the live server for offline cards', async () => {
  const message = { id: 'q', authorId: 'writer', author: '同名人', kind: 'normal' as const, content: '问题', createdAt: '' };
  const view = (owner?: string, revision = 1) => <MemoryRouter><WorkbenchInvitations owner={owner} rows={[{ ...message, revision }]}>
    <WorkbenchInvitation message={message} /><WorkbenchContact message={message} /></WorkbenchInvitations></MemoryRouter>;
  const active = render(view());
  expect(screen.queryByRole('link')).toBeNull();
  expect(api.getInvitationCounts).not.toHaveBeenCalled();
  api.getInvitationCounts.mockResolvedValue({ counts: { q: { total: 2, answered: 1 } } });
  active.rerender(view('asker'));
  expect((await screen.findByText('回应 1/2')).getAttribute('href')).toBe('/invitations/new?question=q');
  expect(screen.getByText('查看参与者')).toHaveAttribute('href', '/discussion?msg=q&people=all');
  api.getInvitationCounts.mockResolvedValue({ counts: { q: { total: 0, answered: 0 } } });
  active.rerender(view('asker', 2));
  expect(screen.queryByText('回应 1/2')).toBeNull();
  expect(await screen.findByText('请回应')).toBeTruthy();
  active.rerender(view());
  await waitFor(() => expect(screen.queryByRole('link')).toBeNull());
});
it('routes uncertain receipts to their own invitation, preserving unrelated reader drafts', () => {
  expect(recoverPublication('a', { requestId: 'batch', commands: [
    { id: 'question', method: 'POST', path: '/messages', body: { content: '问题' } },
    { id: 'reply', method: 'POST', path: '/relations', body: { relationType: 'REPLY' } },
    { id: 'new-invite', method: 'POST', path: '/relations', body: { relationType: 'INVITE_RESPONSE' } },
  ] }).invitationId).toBe('new-invite');
});

function perQuestion(): InvitationView {
  const answer = { ...row.question, reference: { messageId: 'reply', revision: 1 }, text: '周二。八点。', author: expert };
  return { ...multi, amount: 30, myContribution: 30, state: 'answered', answer, settlement: 'pending',
    itemProgress: { total: 3, matched: 2 },
    items: multi.items!.map((item, index) => index > 1 ? item : { ...item,
      answer: { ...answer.reference, partId: 'body', range: { start: index * 3, end: index * 3 + 3 } } }),
    rewards: multi.items!.map(({ number }) => ({ number, amount: 10, myShare: 10, contributors: 1, confirmations: 0,
      dueAt: row.dueAt, settlement: number === 3 ? 'locked' : 'pending', supplemented: false,
      votes: { pay: 0, refund: 0 }, canReview: false })),
  };
}

it('previews exact per-question funding and signs the chosen terms without changing free invitations', async () => {
  visit('/invitations/new?person=expert');
  fireEvent.change(await screen.findByLabelText('公开问题'), { target: { value: '哪里？何时？费用？' } });
  clickButton('按问号拆分');
  const mode = screen.getByRole('checkbox', { name: '逐项结算报酬' });
  expect(mode).not.toBeChecked();
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '10' } });
  expect(mode).toBeChecked();
  expect(screen.getByRole('list', { name: '我出资的分配' })).toHaveTextContent('第 1 问 4 点第 2 问 3 点第 3 问 3 点');
  fireEvent.click(mode);
  expect(screen.getByText(/裁决会影响整笔报酬/)).toBeVisible();
  fireEvent.click(mode);
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '2' } });
  expect(screen.getByText(/还差 1 点/)).toBeVisible();
  expect(screen.getByRole('button', { name: '发起共同出资' })).toBeVisible();
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '30' } });
  await screen.findByText('本次占用 50 点');
  clickButton('发出邀请');
  await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
  expect(api.createRelation.mock.calls[0]![1]).toMatchObject({ relationType: 'INVITE_RESPONSE', payload: { amount: 30, termsVersion: 2 } });
});

it('confirms only answered questions in one message and previews the immediate payment', async () => {
  api.getInvitation.mockResolvedValue({ invitations: [perQuestion()] });
  visit('/invitations/invite-1');
  fireEvent.click(await screen.findByRole('button', { name: '确认支付' }));
  expect(screen.queryByRole('checkbox', { name: '选择第 3 问' })).toBeNull();
  expect(screen.getByRole('button', { name: '确认支付' })).toBeDisabled();
  fireEvent.click(screen.getByLabelText('选择第 2 问'));
  fireEvent.click(screen.getByLabelText('选择第 1 问'));
  expect(screen.getByText('已选第 1、2 问 · 报酬共 20 点')).toBeVisible();
  expect(screen.getByText(/确认后可立即支付 20 点/)).toBeVisible();
  await screen.findByText('本次占用 2 点');
  clickButton('确认第 1、2 问');
  await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
  expect(api.createRelation.mock.calls[0]![1]).toMatchObject({ relationType: 'INVITE_CONFIRM', payload: { itemNumbers: [1, 2] } });
});

it('distinguishes my locked share from the full pool and keeps a shared item waiting for another sponsor', async () => {
  const split = perQuestion();
  Object.assign(split.rewards![0]!, { myShare: 3, contributors: 2 });
  Object.assign(split.rewards![1]!, { myShare: undefined });
  api.getInvitation.mockResolvedValue({ invitations: [split] });
  visit('/invitations/invite-1');
  fireEvent.click(await screen.findByRole('button', { name: '确认支付' }));
  clickButton('全选可操作的 1 问');
  expect(screen.getByText(/其中我出资 3 点/)).toBeVisible();
  expect(screen.getByText(/10 点仍需其他出资人确认/)).toBeVisible();
  clickButton('取消');
  clickButton('提出异议');
  expect(screen.queryByRole('checkbox', { name: '选择第 2 问' })).toBeNull();
  fireEvent.click(screen.getByLabelText('选择第 1 问'));
  expect(screen.getByRole('button', { name: '提交异议' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('公开异议理由'), { target: { value: '没有说明具体日期。' } });
  await waitFor(() => expect(screen.getByRole('button', { name: '提交异议' })).toBeEnabled());
  clickButton('提交异议');
  await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
  expect(api.createRelation.mock.calls[0]![1]).toMatchObject({
    relationType: 'INVITE_DISPUTE', payload: { itemNumbers: [1], content: '没有说明具体日期。' },
  });
});

it('submits a reasoned review for eligible questions without voting again on another question', async () => {
  points('judge');
  const split = perQuestion();
  split.myContribution = undefined;
  split.settlement = 'disputed';
  split.rewards!.forEach((r, index) => Object.assign(r, { myShare: undefined, settlement: index === 2 ? 'locked' : 'disputed',
    reviewStartsAt: index === 2 ? undefined : '2000-01-01T00:00:00.000Z', canReview: index === 1,
    myVote: index === 0 ? 'pay' : undefined, myVoteCounted: index === 0 ? false : undefined }));
  api.getInvitation.mockResolvedValue({ invitations: [split] });
  visit('/invitations/invite-1');
  expect(await screen.findByText('我支持支付（理由暂不可见，未计入）')).toBeVisible();
  clickButton('参与裁决');
  expect(screen.queryByRole('listitem', { name: '第 1 问' })).toBeNull();
  expect(screen.getByRole('listitem', { name: '第 2 问' })).toBeVisible();
  expect(screen.queryByRole('listitem', { name: '第 3 问' })).toBeNull();
  expect(screen.queryByLabelText('选择第 1 问')).toBeNull();
  fireEvent.click(screen.getByLabelText('选择第 2 问'));
  clickButton('退回出资人');
  expect(screen.getByRole('button', { name: '提交裁决意见' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('公开裁决理由'), { target: { value: '未说明时区。' } });
  await waitFor(() => expect(screen.getByRole('button', { name: '提交裁决意见' })).toBeEnabled());
  clickButton('提交裁决意见');
  await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
  expect(api.createRelation.mock.calls[0]![1]).toMatchObject({
    relationType: 'INVITE_REVIEW', payload: { itemNumbers: [2], vote: 'refund', content: '未说明时区。' },
  });
});

it('keeps separate drafts for missing questions and objections with their original item numbers', async () => {
  points('expert');
  const split = perQuestion();
  split.settlement = 'disputed';
  Object.assign(split.rewards![0]!, { settlement: 'paid', dueAt: null, outcome: 'confirmed' });
  Object.assign(split.rewards![1]!, { settlement: 'disputed', reviewStartsAt: row.dueAt });
  api.getInvitation.mockResolvedValue({ invitations: [split] });
  visit('/invitations/invite-1');
  fireEvent.click(await screen.findByRole('button', { name: '继续回答' }));
  expect(screen.queryByLabelText('第 2 问的回答')).toBeNull();
  fireEvent.change(screen.getByLabelText('第 3 问的回答'), { target: { value: '星期五。' } });
  clickButton('取消');
  clickButton('提交补答');
  expect(screen.queryByLabelText('第 3 问的补答')).toBeNull();
  fireEvent.change(screen.getByLabelText('第 2 问的补答'), { target: { value: '上午八点。' } });
  clickButton('取消');
  clickButton('继续回答');
  expect(screen.getByLabelText('第 3 问的回答')).toHaveValue('星期五。');
  await screen.findByText('本次占用 20 点');
  clickButton('继续回答');
  await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
  expect(api.createMessage.mock.calls[0]![1].content).toBe('第 3 问\n星期五。');
  expect(api.createRelation.mock.calls[0]![1]).toMatchObject({ relationType: 'INVITE_ANSWER', payload: { itemNumbers: [3] } });
});

it('shows later answers in their own context and returns the selected pending share only', async () => {
  points('expert');
  const split = perQuestion();
  split.deliveries = [{ ...split.answer!, reference: { messageId: 'later', revision: 2 }, text: '补说明。周六。' }];
  split.items![2]!.answer = { messageId: 'later', revision: 2, partId: 'body', range: { start: 4, end: 7 } };
  split.itemProgress = { matched: 3, total: 3 };
  Object.assign(split.rewards![0]!, { settlement: 'paid', dueAt: null, outcome: 'confirmed' });
  split.rewards![2]!.settlement = 'pending';
  api.getInvitation.mockResolvedValue({ invitations: [split] });
  visit('/invitations/invite-1?item=3');
  fireEvent.click(await screen.findByRole('button', { name: '第 3 问 · 查看本人回答上下文' }));
  expect(screen.getByRole('listitem', { name: '第 3 问' }).querySelector('mark')).toHaveTextContent('周六。');
  clickButton('主动退回');
  expect(screen.queryByLabelText('选择第 1 问')).toBeNull();
  fireEvent.click(screen.getByLabelText('选择第 3 问'));
  await screen.findByText('本次占用 2 点');
  clickButton('确认退回 10 点');
  await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
  expect(api.createRelation.mock.calls[0]![1]).toMatchObject({ relationType: 'INVITE_RETURN', payload: { itemNumbers: [3] } });
});

it('pins the funding quote so a changed pool cannot silently shift a new supporter’s share', async () => {
  points('sponsor');
  const split = perQuestion();
  api.getInvitation.mockResolvedValue({ invitations: [{ ...multi, amount: 5, settlement: 'locked',
    rewards: split.rewards!.map(r => ({ ...r, myShare: undefined, settlement: 'locked', amount: r.number === 3 ? 1 : 2 })) }] });
  visit('/invitations/invite-1');
  fireEvent.click(await screen.findByRole('button', { name: '我也想知道' }));
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '1' } });
  expect(screen.getByRole('list', { name: '我出资的分配' })).toHaveTextContent('第 1 问 0 点第 2 问 0 点第 3 问 1 点');
  await screen.findByText('本次占用 3 点');
  clickButton('确认出资 1 点');
  await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
  expect(api.createRelation.mock.calls[0]![1]).toMatchObject({ relationType: 'INVITE_SUPPORT', payload: { amount: 1, expectedAmount: 5 } });
});

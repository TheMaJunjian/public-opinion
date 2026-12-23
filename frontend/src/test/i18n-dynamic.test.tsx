import { convertMessagesToDemoModel } from '../utils/modelBridge';
import { archiveToWorkbenchSnapshot, projectWorkbenchSnapshot } from '../utils/workbenchProjection';
import ThemeTierPreview from '../theme/ThemeTierPreview';
import { correctionDisplayText, displayAuthor, getMessageCardContent, getOrganizationTitle } from '../utils/messageDisplay';
import { exportPreviewTitle, validateExportForViewing } from '../utils/exportArchive';
import { archiveNoticeText } from '../i18n/archiveNotice';
import { fileFailure, formatFileFailure } from '../i18n/fileFailure';
import { prepareZhihuForViewing, serializeZhihuViewingData } from '../utils/zhihuArchive';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { login } from '../api/client';
import OperationFeedback from '../components/OperationFeedback';
import { resetRequestOperations } from '../utils/requestLifecycle';
import { correctionSummaryFields, messageCorrectionSummary, defaultContactPolicy, type InvitationReward, type InvitationView } from '@gonglun/core';
import { setLocale, translate } from '../i18n/messages';
import { notificationAction } from '../data/notifications';
import { selectedInvitation } from '../utils/invitationSelection';
import { pointsReasonLabel } from '../utils/pointTransactions';
import type { CorrectionVersion, DemoMessage } from '../utils/modelBridge';
import { readingVersionChoices, readingVersionLabel } from '../pages/workbench/model/readingVersions';
import { comparisonChanges } from '../pages/workbench/projections/comparisonChanges';
import { Deadline } from '../pages/invitations/InvitationList';
import { RewardLine } from '../pages/invitations/QuestionRewards';

afterEach(async () => {
  cleanup();
  await setLocale('zh-CN', false);
});

const message: DemoMessage = { id: 'q', revision: 3, kind: 'normal', content: '原文正文', author: '关闭', createdAt: '' };

it('keeps reading versions and original names while translating the source and exclusion reason', async () => {
  const version: CorrectionVersion = { correctionId: 'c1', targetId: 'q', content: '推荐选择', baseContent: '原文正文',
    valid: true, createdAt: '', exclusionReason: 'personal' };
  const options = () => readingVersionChoices(message.content, undefined, undefined, true, [version], undefined, message.author);
  const before = options();
  await setLocale('en', false);
  const after = options();
  expect(after.map(({ value, content, identity }) => [value, content, identity])).toEqual(
    before.map(({ value, content, identity }) => [value, content, identity]));
  expect(readingVersionLabel(after, message.content)).toBe('Original (same as Recommended version, 关闭’s choice)');
  expect(readingVersionLabel(after, '推荐选择')).toBe('Correction c1 (Opposed by 关闭)');
  expect(readingVersionLabel(after, 'unknown')).toBe('Correction preview');
});

it('retains comparison keys across languages so the order and membership tests also work in English', async () => {
  const rows = [message, { ...message, id: 'r' }];
  const compare = () => comparisonChanges({ messages: rows, edges: [] },
    { messages: [{ ...message, content: '修改' }, rows[1]], edges: [], widths: { q: 320 } });
  const before = compare();
  await setLocale('en', false);
  const after = compare();
  expect(after).toEqual(before);
  expect(after[0].reasons).toContain('正文');
  expect(after[0].reasons.map(key => translate(key)).join(translate('、'))).not.toMatch(/\p{Script=Han}/u);
});

it('localizes invitation selections and generated notices without changing links, excerpts or other data', async () => {
  const units = [0, 2].map(start => ({ messageId: 'q', selection: { kind: 'text' as const, start, len: 2, text: message.content.slice(start, start + 2) },
    reference: { messageId: 'q', revision: 3, partId: 'body', range: { start, end: start + 2 } } }));
  const invitationId = 'invite-1';
  const notice = { invitationId, action: '第 1、3 问报酬已退回 4 点', excerpt: '第 1、3 问报酬已退回 4 点' };
  const original = selectedInvitation(message, units);
  expect(notificationAction(notice)).toEqual(notice.action);
  await setLocale('en', false);
  expect(selectedInvitation(message, units)).toEqual({ path: original?.path, label: 'Invite answers to these 2 questions' });
  expect(selectedInvitation(message, units.slice(0, 1))?.label).toBe('Invite a reply to this passage');
  expect(notificationAction(notice)).toBe('Refunded 4 points for questions 1, 3');
  expect(notice.excerpt).toBe('第 1、3 问报酬已退回 4 点');
  expect(notificationAction({ action: '补答了第 2 问', invitationId })).toBe('Added to the answer to question 2');
  expect(notificationAction({ action: '审核通过，允许传播' })).toBe('Review passed. Sharing is allowed.');
  expect(notificationAction({ action: '用户原话' })).toBe('用户原话');
  expect(pointsReasonLabel('审核保证金解锁')).toBe('Review deposit unlocked');
});

it('keeps the disputed question in its follow-up period when the open list changes language', async () => {
  const reward: InvitationReward = { number: 3, settlement: 'disputed', amount: 4, dueAt: '2099-05-17T00:00:00Z',
    reviewStartsAt: '2099-05-15T00:00:00Z', supplemented: false, contributors: 1, confirmations: 0,
    canReview: false, votes: { pay: 0, refund: 0 } };
  const author = { id: 'a', username: '登录' };
  const row: InvitationView = { id: 'invite-1', inviter: author, invitee: { id: 'b', username: '回复' },
    question: { reference: { messageId: 'q', revision: 3 }, currentRevision: 3, text: '问题', author },
    policy: defaultContactPolicy, state: 'answered', amount: 4, supporters: 0, settlement: 'disputed', requirement: 'answer',
    createdAt: '2099-05-12T00:00:00Z', dueAt: reward.dueAt, canReview: false, votes: reward.votes, rewards: [reward] };
  const { container } = render(<><Deadline row={row} task="supplement"/><RewardLine row={row} reward={reward}/></>);
  expect(screen.getByText('补答期')).toBeVisible();
  await act(() => setLocale('en', false));
  expect(screen.getByText('Follow-up period')).toBeVisible();
  expect(screen.getByText('One follow-up available')).toBeVisible();
  expect(container.querySelectorAll('time')).toHaveLength(2);
  expect(container.textContent).not.toMatch(/\p{Script=Han}/u);
  await act(() => setLocale('zh-CN', false));
  expect(screen.getByText('可补答一次')).toBeVisible();
});

it('switches archive validation and generated warnings without translating the file or imported issue text', async () => {
  const file = { format: 'gonglun-zhihu-archive', version: 1, platform: 'zhihu', comments: [],
    items: [{ id: '1', type: 'article', title: '登录', text: '关闭', sourceLabels: ['推荐'],
      completeness: { body: 'partial', comments: 'complete' } }], issues: [{ message: '发送消息' }] };
  const data = prepareZhihuForViewing(file);
  const prepared = validateExportForViewing(file);
  const saved = serializeZhihuViewingData(data);
  const details = data.zhihu.warningDetails!;
  expect(details.map(item => archiveNoticeText(item))).toEqual(data.zhihu.warnings);
  const bad = { ...file, items: [{ ...file.items[0], title: 123 }] };
  let failure;
  try { prepareZhihuForViewing(bad); }
  catch (error) { failure = fileFailure('打开阅览文件失败\n{0}', error, 'unchanged', '本次文件处理已取消，原 JSON 文件和缓存均未修改。'); }
  expect(failure!.report.reason).toBe('作品标题必须是文字');
  expect(formatFileFailure(failure!)).toContain('作品标题必须是文字');
  const stamp = failure!.report.failedAt;
  expect(prepared.verification).toContain('知乎导出文件');
  await setLocale('en', false);
  expect(prepared.verification).toContain('Zhihu export');
  const preview = { title: '知乎资料 · 推荐', reference: { archiveId: 'zhihu:1', viewCacheId: '1' } };
  expect(exportPreviewTitle({ title: data.scope.title, data })).toBe('Zhihu archive');
  expect(exportPreviewTitle(preview)).toBe('Zhihu archive · 推荐');
  expect(exportPreviewTitle({ title: preview.title })).toBe(preview.title);
  expect(formatFileFailure(failure!)).toContain('Post title must be text');
  expect(formatFileFailure(failure!)).not.toMatch(/\p{Script=Han}/u);
  const warnings = details.map(item => archiveNoticeText(item));
  expect(warnings.filter(text => /\p{Script=Han}/u.test(text))).toEqual(['Issue in original file: 发送消息']);
  expect(warnings.join(' ')).toContain('1 post as partial');
  expect(serializeZhihuViewingData(prepareZhihuForViewing(file))).toBe(saved);
  expect(serializeZhihuViewingData(data)).toBe(saved);
  expect(file.items[0]).toMatchObject({ title: '登录', text: '关闭', sourceLabels: ['推荐'] });
  await setLocale('zh-CN', false);
  expect(failure!.report.failedAt).toBe(stamp);
  expect(formatFileFailure(failure!)).toContain('作品标题必须是文字');
});

it('translates source categories and reserved senders without changing a matching article title or real author', async () => {
  const category: DemoMessage = { ...message, id: 'zhihu:type:answer', author: '阅览分类', authorId: 'zhihu:viewer-category',
    kind: 'relation', relationType: 'classify', relationPayload: { source: 'zhihu-local-view', title: '回答' } };
  await setLocale('en', false);
  expect(getOrganizationTitle(category)).toBe('Answer');
  expect(getOrganizationTitle({ ...category, id: 'zhihu:article:32' })).toBe('回答');
  expect(displayAuthor(category, category.author)).toBe('Reading categories');
  expect(displayAuthor({ ...category, authorId: 'person' }, category.author)).toBe('阅览分类');
});

it('formats every tier range at render time, including when the theme preview stays open', async () => {
  const { container } = render(<ThemeTierPreview theme="opus-paper" />);
  expect(screen.getByText('小于 1,000 点')).toBeVisible();
  await act(() => setLocale('en', false));
  expect([...container.querySelectorAll('.theme-carrier-heading small')].map(el => el.textContent)).toEqual([
    'Under 1,000 pts', '1,000–99,999 pts', '100,000–999,999 pts', '1,000,000 pts or more',
  ]);
  expect(container.textContent).not.toMatch(/\p{Script=Han}/u);
  await act(() => setLocale('zh-CN', false));
  expect(screen.getByText('1,000,000 点及以上')).toBeVisible();
});

it('formats migration diagnostics with literal IDs and leaves unknown external errors intact', async () => {
  const failure = (reason: string) => fileFailure('打开阅览文件失败\n{0}', new Error(reason), 'unchanged',
    '本次文件处理已取消，原 JSON 文件和缓存均未修改。');
  const ambiguous = failure('消息 登录$&{0} 的片段位置不唯一，原文件未修改');
  await setLocale('en', false);
  expect(formatFileFailure(ambiguous)).toContain('in message 登录$&{0}');
  expect(formatFileFailure(failure('关系编号缺失或重复'))).toContain('Missing or duplicate relation ID');
  expect(formatFileFailure(failure('记录不连续：游标 23 之后的变更缺失或顺序错误'))).toContain('after cursor 23');
  expect(formatFileFailure(failure('第 17 次变更资金不守恒'))).toContain('at change 17');
  expect(formatFileFailure(failure('第三方错误 postgres://redacted'))).toContain('第三方错误 [database address hidden]');
  await setLocale('zh-CN', false);
  expect(formatFileFailure(ambiguous)).toContain(ambiguous.report.reason);
});

it('localizes correction actions without altering either excerpt or the stored notification summary', async () => {
  const record: DemoMessage = { ...message, kind: 'relation', relationType: 'correct', content: '关闭', parts: [
    { id: 'corrected-body', type: 'text', text: '关闭' },
    { id: 'relation', type: 'relation', relation: 'correct', roles: { target: [{ id: 'target', reference: { messageId: 'm' } }] } },
    { id: 'data', type: 'data', value: { correctionBeforeContent: '登录' } },
  ] };
  expect(getMessageCardContent(record)).toBe('将「登录」修改为「关闭」');
  await setLocale('en', false);
  expect(getMessageCardContent(record)).toBe('Replace “登录” with “关闭”');
  expect(messageCorrectionSummary({ parts: record.parts! })).toBe('将「登录」修改为「关闭」');
  expect(correctionDisplayText(correctionSummaryFields('', '推荐{0}'))).toBe('Insert “推荐{0}” at the selected position');
  expect(correctionDisplayText(correctionSummaryFields('回答', ''))).toBe('Delete “回答”');
  expect(correctionDisplayText(correctionSummaryFields(undefined, undefined))).toBe('Correct the selection');
  expect(record.content).toBe('关闭');
});

it('distinguishes missing source names and titles from identical text supplied by an author', async () => {
  const data = prepareZhihuForViewing({ format: 'gonglun-zhihu-archive', version: 1, platform: 'zhihu', comments: [],
    items: [{ type: 'article', id: '1', text: '登录' },
      { type: 'article', id: '2', text: '关闭', title: '文章（标题未取得）', author: { name: '作者未提供' } }] });
  const { messages } = projectWorkbenchSnapshot(archiveToWorkbenchSnapshot(data), { sourceInfo: data.zhihu.byMessageId });
  const find = (id: string) => messages.find(row => row.id === id)!;
  const missing = find('zhihu:item:article:1'), real = find('zhihu:item:article:2');
  await setLocale('en', false);
  expect(displayAuthor(missing, missing.author)).toBe('Author unavailable');
  expect(displayAuthor(real, real.author)).toBe('作者未提供');
  expect(getOrganizationTitle(find('zhihu:article:1'))).toBe('Article (title unavailable)');
  expect(getOrganizationTitle(find('zhihu:article:2'))).toBe('文章（标题未取得）');
  expect(getMessageCardContent(missing)).toBe('登录');
  await setLocale('zh-CN', false);
  expect(getOrganizationTitle(find('zhihu:article:1'))).toBe('文章（标题未取得）');
});

it('localizes a legacy empty-body placeholder but preserves a literal post with the same wording', async () => {
  const rows = ['[文本消息]', null].map((content, i) => ({
    id: String(i), kind: 'TEXT', content, contentType: 'TEXT' as const, createdAt: '',
    createdBy: { id: 'u', username: '登录', createdAt: '' },
  }));
  const { messages } = convertMessagesToDemoModel(rows as Parameters<typeof convertMessagesToDemoModel>[0], []);
  await setLocale('en', false);
  expect(messages.map(getMessageCardContent)).toEqual(['[文本消息]', '[Text message]']);
  expect(messages.map(row => row.content)).toEqual(['[文本消息]', '[文本消息]']);
  expect(rows[1].content).toBeNull();
});

it('reformats a failed login notification with details and a code without repeating the request', async () => {
  const fetcher = vi.fn(async () => Response.json({ error: '用户名或密码错误', code: 'INVALID_LOGIN',
    details: [{ field: '登录', message: '用户不存在' }] }, { status: 401 }));
  vi.stubGlobal('fetch', fetcher);
  const view = render(<OperationFeedback />);
  try {
    await act(async () => {
      await expect(login({ username: 'test', password: 'wrong' })).rejects.toMatchObject({ status: 401 });
    });
    const alert = screen.getByRole('alert');
    const original = '登录：用户名或密码错误（登录: 用户不存在） [INVALID_LOGIN]';
    expect(alert).toHaveTextContent(original);
    await act(() => setLocale('en', false));
    expect(alert).toHaveTextContent('Sign in: Incorrect username or password (登录: User not found) [INVALID_LOGIN]');
    await act(() => setLocale('zh-CN', false));
    expect(alert).toHaveTextContent(original);
    expect(fetcher).toHaveBeenCalledOnce();
  } finally {
    view.unmount();
    resetRequestOperations();
    vi.unstubAllGlobals();
  }
});

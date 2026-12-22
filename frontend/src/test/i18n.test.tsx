import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_RULES } from '@gonglun/core';
import LanguageSwitcher from '../components/LanguageSwitcher';
import Navbar from '../components/Navbar';
import WelfareModal from '../components/WelfareModal';
import { localeIds, locales, type Locale } from '../i18n/locales';
import DiscussionPage from '../pages/DiscussionPage';
import ExampleDiscussion from '../pages/discussion/ExampleDiscussion';
import { choices, rehearse } from '../pages/discussion/exampleSettlement';
import { PersonalReceipt } from '../pages/discussion/RoundDetails';
import { discussionText } from '../pages/discussion/DiscussionText';
import { getLocale, getTranslator, initializeLocale, LOCALE_STORAGE_KEY, resolveLocale, setLocale, systemLabel, translate } from '../i18n/messages';
import { fileFailure, formatFileFailure } from '../i18n/fileFailure';
import { LocalDiscussion } from '../utils/localDiscussion';
import { createLocalMessageFile } from '../utils/localMessageFile';
import { validateExportForViewing } from '../utils/exportArchive';
import { getMessageCardContent } from '../utils/messageDisplay';
import { getRelationRecordContentLabel } from '../utils/attachedRelationLabels';
import { convertMessagesToDemoModel } from '../utils/modelBridge';
import { archiveToWorkbenchSnapshot } from '../utils/workbenchProjection';
import { delegationFields } from '../pages/workbench/model/delegationFields';
import { getFeishuStatus } from '../api/client';
import { isFeishuSetupRequired } from '../utils/feishuSetup';
import type { ExportData } from '../api/client';

const api = vi.hoisted(() => ({ getDiscussion: vi.fn(), getCurrentRules: vi.fn() }));
vi.mock('../api', () => ({ api }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }));

async function switchTo(next: Locale) {
  if (localeIds.length > 2) {
    fireEvent.change(screen.getByRole('combobox', { name: translate('界面语言') }), { target: { value: next } });
  } else {
    fireEvent.click(screen.getByRole('button', { name: locales[next].switchLabel }));
  }
  await waitFor(() => expect(getLocale()).toBe(next));
}

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem(LOCALE_STORAGE_KEY);
  await setLocale('zh-CN', false);
});

it.each(['/messages', '/'])('uses the same label for the tools button and dialog on %s', async path => {
  const open = vi.fn(), close = vi.fn();
  const view = (shown: boolean) => <MemoryRouter initialEntries={[path]}>
    <Navbar onOpenWelfare={open} />
    <WelfareModal open={shown} onClose={close} />
  </MemoryRouter>;
  const { rerender } = render(view(false));
  if (path === '/') fireEvent.click(screen.getByText('更多'));
  const button = screen.getByRole('button', { name: '工具' });
  if (path === '/messages') expect(button).toHaveAttribute('title', '打开工具');
  fireEvent.click(button);
  expect(open).toHaveBeenCalledOnce();
  rerender(view(true));
  const dialog = screen.getByRole('dialog', { name: '工具' });
  expect(within(dialog).getByText('工具')).toBeVisible();
  expect(within(dialog).getByRole('button', { name: '关闭工具' })).toBeVisible();
  const links = within(dialog).getAllByRole('link');
  const rows = () => links.map(link => link.parentElement!.textContent);
  expect(rows()).toEqual(['环序：' + links[0].textContent, '天道酬勤：' + links[1].textContent]);
  await act(() => setLocale('en', false));
  expect(button).toHaveTextContent('Tools');
  expect(dialog).toHaveAccessibleName('Tools');
  expect(within(dialog).getByText('Tools')).toBeVisible();
  expect(rows()).toEqual(['CycleOrder: ' + links[0].textContent, 'Skill Ledger: ' + links[1].textContent]);
  for (const link of links) expect(link).toHaveAttribute('href', link.textContent);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close tools' }));
  expect(close).toHaveBeenCalledOnce();
});

it('recognizes missing Feishu configuration before translating a legacy API error', async () => {
  await setLocale('en', false);
  const error = '本站尚未配置飞书会议存储。';
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ error }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ error, code: 'OTHER' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ error }, { status: 403 })));
  const failure = await getFeishuStatus().catch(cause => cause);
  expect(failure.message).toBe(translate(error));
  await setLocale('zh-CN', false);
  expect(isFeishuSetupRequired(failure)).toBe(true);
  expect(await getFeishuStatus().catch(isFeishuSetupRequired)).toBe(false);
  expect(await getFeishuStatus().catch(isFeishuSetupRequired)).toBe(false);
});

it('uses a saved preference, then the first supported browser language, with a Chinese fallback', () => {
  expect(resolveLocale('zh-CN', ['en-US'])).toBe('zh-CN');
  expect(resolveLocale('en', ['zh-Hans'])).toBe('en');
  expect(resolveLocale('invalid', ['und', 'EN-gb', 'zh'])).toBe('en');
  expect(resolveLocale(null, ['zh-TW', 'en-US'])).toBe('zh-CN');
  expect(resolveLocale(null, ['und'])).toBe('zh-CN');
  expect(resolveLocale(null, [])).toBe('zh-CN');
});

it('switches without reloading, persists explicit choices and follows other tabs without writing back', async () => {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US']);
  const dispose = await initializeLocale();
  try {
    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toContain('Gonglun');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();
    render(<LanguageSwitcher />);
    await switchTo('zh-CN');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('zh-CN');
    expect(document.documentElement.lang).toBe('zh-CN');
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: LOCALE_STORAGE_KEY, newValue: 'en' }));
    });
    expect(document.documentElement.lang).toBe('en');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('zh-CN');
  } finally { dispose(); }
});

it('opens a guide link in its language without changing the saved preference or the discussion route', async () => {
  const original = location.href;
  localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-CN');
  window.history.replaceState({ visit: 3 }, '', '/?lang=en&keep=1#/discussion?example=1');
  const dispose = await initializeLocale();
  try {
    expect(getLocale()).toBe('en');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('zh-CN');
    expect(location.search + location.hash).toBe('?keep=1#/discussion?example=1');
    expect(window.history.state).toEqual({ visit: 3 });
  } finally {
    dispose();
    window.history.replaceState(null, '', original);
  }
});

it('keeps switching available if the browser blocks preference storage', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en']);
  const dispose = await initializeLocale();
  try {
    expect(getLocale()).toBe('en');
    await setLocale('zh-CN');
    expect(translate('登录')).toBe('登录');
  } finally { dispose(); }
});

it('formats UI counts, reorders slots and never interprets or translates substituted text', async () => {
  const pending = getTranslator();
  await setLocale('en');
  expect(pending('登录')).toBe('Sign in');
  expect(translate('{0} 点', 1)).toBe('1 pt');
  expect(translate('{0} 点', 0)).toBe('0 pts');
  expect(translate('{0}的{1}', '登录 $& {1}', '赞同')).toBe('赞同 by 登录 $& {1}');
  expect(systemLabel('toString')).toBe('toString');
  expect(systemLabel('unrecognized')).toBe('unrecognized');
  expect(discussionText('登录\n赞同', '关闭', '讨论')).toMatchObject({ title: '登录', body: '赞同' });
  expect(discussionText('登录\n赞同', '关闭', '代码')).toMatchObject({ hasTitle: false, body: '登录\n赞同' });
});

it('changes discussion controls but leaves author, title, body and an in-progress reply intact', async () => {
  api.getCurrentRules.mockResolvedValue({ version: 1, parameters: DEFAULT_RULES });
  api.getDiscussion.mockResolvedValue({ message: {
    id: 'root', revision: 1, kind: '讨论', content: '登录\n赞同', excerpt: '登录\n赞同', hasCorrections: false,
    createdAt: '', updatedAt: '', author: { id: 'someone', username: '关闭' },
  }, responses: [], nextCursor: null, terms: DEFAULT_RULES, stance: null, value: null });
  const { container } = render(<MemoryRouter initialEntries={['/discussion?msg=root']}>
    <LanguageSwitcher /><DiscussionPage />
  </MemoryRouter>);
  await screen.findByRole('heading', { level: 1, name: '登录' });
  fireEvent.click(screen.getByRole('button', { name: '回复' }));
  const field = await screen.findByRole('textbox');
  const value = '发起讨论\n登录 $& {0}';
  fireEvent.change(field, { target: { value } });
  await switchTo('en');
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('登录');
  expect(container.querySelector('.discussion-body')).toHaveTextContent('赞同');
  expect(screen.getByRole('link', { name: '关闭' })).toBeVisible();
  expect(field).toHaveValue(value);
  expect(document.body).toHaveTextContent('Reply');
  expect(api.getDiscussion).toHaveBeenCalledTimes(1);
});

it('uses complete English labels for personal and simulated stakes', async () => {
  await setLocale('en', false);
  const props = { round: rehearse(choices[0], 1).stance, dimension: 'Position', pro: 'Support', con: 'Oppose' };
  const { rerender } = render(<PersonalReceipt {...props} simulated={false} />);
  expect(screen.getByText('Your total stake · 6 pts')).toBeVisible();
  rerender(<PersonalReceipt {...props} simulated />);
  expect(screen.getByText('Simulated stake · 6 pts')).toBeVisible();
});

it('localizes only the built-in discussion, including both rounds and the simulated participants', async () => {
  const { container } = render(<MemoryRouter><LanguageSwitcher /><ExampleDiscussion /></MemoryRouter>);
  const example = container.querySelector('.discussion-grid')!;
  const trial = container.querySelector('.reader-trial')!;
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('周五下午要不要取消组内例会？');
  fireEvent.click(screen.getByRole('button', { name: '支持 6 点' }));
  fireEvent.click(screen.getByRole('button', { name: '模拟结算' }));
  expect(trial).toHaveTextContent('模拟累计变化+4 点');
  await switchTo('en');
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Should we cancel our Friday afternoon meeting?');
  expect(screen.getByText('Lin Ran', { selector: 'strong' })).toBeVisible();
  expect(example.textContent).not.toMatch(/\p{Script=Han}/u);
  expect(trial).toHaveTextContent('Simulated net change+4 pts');
  expect(trial).toHaveTextContent('protocol fee 1 pt');
  fireEvent.click(screen.getByRole('button', { name: 'See the next round' }));
  expect(example.textContent).not.toMatch(/\p{Script=Han}/u);
  expect(trial).toHaveTextContent('Zhou');
  expect(trial).toHaveTextContent('Simulated net change−7 pts');
  await switchTo('zh-CN');
  expect(trial).toHaveTextContent('第二轮 · 结果反转');
  expect(trial).toHaveTextContent('模拟累计变化−7 点');
  expect(screen.getByText('林然', { selector: 'strong' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '重置' }));
  await switchTo('en');
  expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();
  expect(example.textContent).not.toMatch(/\p{Script=Han}/u);
});

it('round-trips authored text, quotes and titles unchanged through a local file in both languages', async () => {
  await setLocale('en');
  const draft = new LocalDiscussion(createLocalMessageFile(), '登录');
  const original = await draft.createMessage('root', { content: '赞同' });
  const reply = await draft.createMessage('root', { content: '发起讨论\n关闭 $& {0}' });
  const targetRefs = [{ kind: 'message' as const, messageId: original.id }];
  const quoted = await draft.createRelation('root', { relationType: 'REFERENCE', sourceMessageId: reply.id, targetRefs, payload: { label: '注册' } });
  const category = await draft.createRelation('root', { relationType: 'CLASSIFY', targetRefs, payload: { title: '回复' } });
  let data!: ExportData;
  await draft.commit(async saved => { data = saved; });
  const file = JSON.stringify(data);
  for (const lang of ['en', 'zh-CN'] as const) {
    await setLocale(lang);
    const loaded = validateExportForViewing(JSON.parse(file)).data;
    const snapshot = archiveToWorkbenchSnapshot(loaded);
    const { messages } = convertMessagesToDemoModel(snapshot.messages, snapshot.relations);
    const byId = (id: string) => messages.find(row => row.id === id)!;
    expect(getMessageCardContent(byId(original.id))).toBe('赞同');
    expect(getMessageCardContent(byId(reply.id))).toBe('发起讨论\n关闭 $& {0}');
    expect(getMessageCardContent(byId(category.id))).toBe('回复');
    expect(getRelationRecordContentLabel(byId(quoted.id))).toBe('注册');
    expect(byId(original.id).author).toBe('登录');
    expect(JSON.stringify(data)).toBe(file);
  }
});

it('accepts both task templates regardless of the current interface language', async () => {
  for (const locale of ['zh-CN', 'en'] as const) {
    await setLocale(locale);
    expect(delegationFields('报酬数量=100\n委托内容=登录', false)).toEqual(delegationFields('rewardAmount=100\ntask=登录', false));
    expect(delegationFields('completion=赞同', true)).toMatchObject({ validReward: true, description: '赞同' });
    expect(delegationFields('完成说明=赞同', true)).toMatchObject({ validReward: true, description: '赞同' });
    expect(delegationFields('rewardAmount=-1\ntask=wrong', false).validReward).toBe(false);
  }
});

it('reads rewards only from distinct task fields, never from instructions or ambiguous aliases', () => {
  expect(delegationFields('rewardAmount=7\ntask=核查数量=500', false)).toMatchObject({
    validReward: true, amount: 7, description: '核查数量=500',
  });
  expect(delegationFields('数量：7； 委托内容=check rewardRatio=10%', false)).toMatchObject({
    validReward: true, amount: 7, description: 'check rewardRatio=10%',
  });
  expect(delegationFields('rewardAmount=7\n报酬数量=500\ntask=check', false).validReward).toBe(false);
  expect(delegationFields('rewardAmount=7\nsubtask=check', false).description).toBeFalsy();
  expect(delegationFields('completion=已核查数量=500', true).validReward).toBe(true);
});

it('changes the labels and reason on an existing file error without rewriting its diagnostics', async () => {
  await setLocale('en', false);
  const error = await Promise.resolve().then(() => validateExportForViewing([])).catch(reason => reason);
  expect(error).toBeInstanceOf(Error);
  const failure = fileFailure('导出失败\n{0}', error, 'unchanged', '本次文件处理已取消，原 JSON 文件和缓存均未修改。');
  const original = JSON.stringify(failure.report);
  expect(formatFileFailure(failure)).toContain('Reason: Invalid export format');
  await setLocale('zh-CN', false);
  expect(formatFileFailure(failure)).toContain('失败原因：导出文件格式无效');
  expect(JSON.stringify(failure.report)).toBe(original);
});

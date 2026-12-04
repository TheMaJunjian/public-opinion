import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import FeishuDocumentChooser from '../components/FeishuDocumentChooser';
import FeishuMeetingPage from '../pages/FeishuMeetingPage';
import { getFeishuStatus } from '../api/client';
import { clearFeishuInvites, getFeishuInvite, setFeishuInvite } from '../utils/feishuMeetingSource';
import { parseFeishuEntry, startFeishuDocumentOpen } from '../utils/feishuInvitation';

const { auth, readStart, prepare, viewer } = vi.hoisted(() => ({
  auth: vi.fn(), readStart: vi.fn(), prepare: vi.fn(), viewer: vi.fn(),
}));
vi.mock('../context/AuthContext', () => ({ useAuth: auth }));
vi.mock('../utils/feishuMeetingTransport', () => ({ readFeishuMeetingStart: readStart }));
vi.mock('../utils/prepareMeetingViewer', () => ({ prepareMeetingViewer: prepare }));
vi.mock('../utils/exportViewerSession', () => ({ createExportViewerState: viewer }));
vi.mock('../api/client', async importOriginal => ({ ...await importOriginal<typeof import('../api/client')>(), getFeishuStatus: vi.fn() }));

const source = { kind: 'feishu' as const, baseToken: 'baseExample', tableId: 'tblOne' };
const join = '/feishu?base=baseExample&table=tblOne';
const raw = 'https://example.feishu.cn/base/baseExample?table=tblOne';
const invite = '1ce6f9f2-9686-49bb-a8d8-28cfd292fc30';
function Destination() {
  const { pathname, state, hash } = useLocation();
  return <output>{JSON.stringify({ pathname, state, hash })}</output>;
}
function show(path: string, state?: Record<string, unknown>) {
  const url = new URL(path, location.origin);
  return render(<MemoryRouter initialEntries={[{ pathname: url.pathname, search: url.search, hash: url.hash, state }]}><Routes>
    <Route path="/" element={<FeishuDocumentChooser expanded />} />
    <Route path="/feishu/:legacyId?" element={<FeishuMeetingPage />} />
    <Route path="/viewer" element={<Destination />} />
    <Route path="/login" element={<Destination />} />
  </Routes></MemoryRouter>);
}
function pasteAndOpen(link: string, privateMeeting = false) {
  fireEvent.change(screen.getByLabelText('飞书数据表或公论邀请链接'), { target: { value: link } });
  if (privateMeeting) fireEvent.click(screen.getByLabelText('仅限持公论邀请链接的人加入'));
  fireEvent.click(screen.getByRole('button', { name: '打开讨论' }));
}
beforeEach(() => {
  clearFeishuInvites();
  vi.resetAllMocks();
  vi.mocked(getFeishuStatus).mockResolvedValue({ enabled: true });
  auth.mockReturnValue({ user: { id: 'accountA' }, loading: false });
  readStart.mockResolvedValue({ viewerUsername: '甲', users: [{ id: 'accountA', username: '甲' }] });
  prepare.mockResolvedValue({ data: { scope: { title: '飞书' } }, navigation: null });
  viewer.mockReturnValue({ viewerInstanceKey: 'viewer1' });
});
afterEach(cleanup);

it('opens a chosen Feishu table in the existing workbench with the verified account', async () => {
  show('/');
  expect(readStart).not.toHaveBeenCalled();
  expect(screen.queryByText(/模板|邀请码/)).toBeNull();
  pasteAndOpen('资料讨论 ' + raw);
  expect(await screen.findByText(/"pathname":"\/viewer"/)).toBeInTheDocument();
  expect(readStart).toHaveBeenCalledWith(source, undefined, expect.any(AbortSignal), { initialize: true });
  expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ viewerUsername: '甲' }), source, expect.any(AbortSignal));
});

it('preserves the selected table across sign-in without putting its secret in the login destination', async () => {
  auth.mockReturnValue({ user: null, loading: false });
  show(join + '#key=' + invite);
  const destination = await screen.findByText(/"pathname":"\/login"/);
  expect(destination).toHaveTextContent(join);
  expect(destination.textContent).not.toContain(invite);
  expect(getFeishuInvite(source)).toBe(invite);
  expect(getFeishuInvite({ ...source, tableId: 'tblOther' })).toBeUndefined();
  expect(readStart).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
});

it('leaves unauthorized tables closed and retries the same table with a corrected invite', async () => {
  readStart.mockRejectedValueOnce(Object.assign(new Error('这张表尚未授权'), { code: 'FEISHU_INVITE_REQUIRED' })).mockResolvedValueOnce({});
  show(join);
  expect(await screen.findByRole('alert')).toHaveTextContent('尚未授权');
  expect(prepare).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('邀请码（可选）'), { target: { value: invite } });
  fireEvent.click(screen.getByRole('button', { name: '重新打开' }));
  await waitFor(() => expect(viewer).toHaveBeenCalledTimes(1));
  expect(readStart).toHaveBeenLastCalledWith(source, invite, expect.any(AbortSignal), undefined);
});

it('carries a private first open through login once and never puts its secret in a return address', async () => {
  auth.mockReturnValue({ user: null, loading: false });
  const first = show('/');
  pasteAndOpen(raw, true);
  const login = await screen.findByText(/"pathname":"\/login"/);
  const returnTo = JSON.parse(login.textContent!).state.returnTo;
  expect(getFeishuInvite(source)).toBeUndefined();
  expect(returnTo).toContain(join + '&open=');
  expect(readStart).not.toHaveBeenCalled();
  first.unmount();
  auth.mockReturnValue({ user: { id: 'accountA' }, loading: false });
  const other = show(returnTo.replace('tblOne', 'tblOther'));
  await screen.findByText(/"pathname":"\/viewer"/);
  expect(readStart).toHaveBeenLastCalledWith({ ...source, tableId: 'tblOther' }, undefined, expect.any(AbortSignal), undefined);
  other.unmount();
  const joined = show(returnTo);
  await screen.findByText(/"pathname":"\/viewer"/);
  const secret = getFeishuInvite(source);
  expect(secret).toMatch(/^[\da-f-]{36}$/);
  expect(returnTo).not.toContain(secret);
  expect(readStart).toHaveBeenLastCalledWith(source, secret, expect.any(AbortSignal), { initialize: true, privateMeeting: true });
  joined.unmount();
  show(returnTo);
  await screen.findByText(/"pathname":"\/viewer"/);
  expect(readStart).toHaveBeenLastCalledWith(source, secret, expect.any(AbortSignal), undefined);
});

it.each(['raw-private', 'public-invite', 'private-invite'])('keeps %s in ordinary joining mode', async kind => {
  show('/');
  if (kind === 'raw-private') setFeishuInvite(source, invite);
  const link = kind === 'raw-private' ? raw : location.origin + join + (kind === 'private-invite' ? '#key=' + invite : '');
  pasteAndOpen(link);
  await screen.findByText(/"pathname":"\/viewer"/);
  expect(readStart).toHaveBeenCalledWith(source, kind === 'public-invite' ? undefined : invite, expect.any(AbortSignal), undefined);
});

it('resumes interrupted private setup on reload for its initiating account until the table opens', async () => {
  const path = startFeishuDocumentOpen(source, true);
  readStart.mockRejectedValueOnce(new Error('建表暂时中断'));
  const first = show(path);
  await screen.findByText('建表暂时中断');
  const key = getFeishuInvite(source);
  expect(key).toBeTruthy();
  first.unmount();

  auth.mockReturnValue({ user: { id: 'accountB' }, loading: false });
  readStart.mockRejectedValueOnce(new Error('讨论仍在创建'));
  const other = show(path);
  await screen.findByText('讨论仍在创建');
  expect(readStart).toHaveBeenLastCalledWith(source, key, expect.any(AbortSignal), undefined);
  other.unmount();

  auth.mockReturnValue({ user: { id: 'accountA' }, loading: false });
  const resumed = show(path);
  await screen.findByText(/"pathname":"\/viewer"/);
  expect(readStart).toHaveBeenLastCalledWith(source, key, expect.any(AbortSignal), { initialize: true, privateMeeting: true });
  resumed.unmount();
  show(path);
  await screen.findByText(/"pathname":"\/viewer"/);
  expect(readStart).toHaveBeenLastCalledWith(source, key, expect.any(AbortSignal), undefined);
});

it('offers Feishu authorization only for a document permission denial and retries the original table', async () => {
  const denied = Object.assign(new Error('需要飞书文档权限'), { code: 'FEISHU_DOCUMENT_ACCESS_REQUIRED', status: 403 });
  readStart.mockRejectedValueOnce(denied);
  show('/');
  pasteAndOpen(raw, true);
  const action = await screen.findByRole('link', { name: '在飞书登录或申请权限' });
  const secret = getFeishuInvite(source);
  expect(action).toHaveAttribute('href', raw);
  expect(action.getAttribute('href')).not.toContain(secret);
  expect(action).toHaveAttribute('target', '_blank');
  expect(action).toHaveAttribute('referrerpolicy', 'no-referrer');
  fireEvent.click(screen.getByRole('button', { name: '完成授权后重试' }));
  await screen.findByText(/"pathname":"\/viewer"/);
  expect(readStart).toHaveBeenCalledTimes(2);
  expect(readStart).toHaveBeenLastCalledWith(source, secret, expect.any(AbortSignal), { initialize: true, privateMeeting: true });
});

it.each([403, 503, undefined])('does not offer document authorization for unrelated failures (%s)', async status => {
  readStart.mockRejectedValueOnce(Object.assign(new Error('暂时无法加入'), { status }));
  show(join);
  await screen.findByRole('alert');
  expect(screen.queryByRole('link', { name: '在飞书登录或申请权限' })).toBeNull();
  expect(screen.queryByRole('dialog', { name: '配置飞书会议存储' })).toBeNull();
});

it('opens the setup dialog on a missing configuration, allows dismissal and retries the same private creation', async () => {
  const failure = Object.assign(new Error('本站尚未配置飞书会议存储。'), { status: 503, code: 'FEISHU_NOT_CONFIGURED' });
  readStart.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);
  show('/');
  pasteAndOpen(raw, true);
  const dialog = await screen.findByRole('dialog', { name: '配置飞书会议存储' });
  const secret = getFeishuInvite(source);
  expect(within(dialog).getByText('FEISHU_APP_SECRET')).not.toBeVisible();
  fireEvent.click(within(dialog).getByText('站点管理员设置'));
  expect(within(dialog).getByText('FEISHU_APP_ID')).toBeVisible();
  expect(within(dialog).getByText('FEISHU_APP_SECRET')).toBeVisible();
  expect(within(dialog).getByRole('link', { name: '打开飞书开发者后台' })).toHaveAttribute('href', 'https://open.feishu.cn/app');
  expect(within(dialog).queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('link', { name: '在飞书登录或申请权限' })).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
  expect(screen.queryByRole('dialog', { name: '配置飞书会议存储' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看飞书配置步骤' }));
  expect(readStart).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '配置完成后重试' }));
  const reopened = await screen.findByRole('dialog', { name: '配置飞书会议存储' });
  await within(reopened).findByText(/服务端仍未启用/);
  fireEvent.click(within(reopened).getByRole('button', { name: '配置完成后重试' }));
  await screen.findByText(/"pathname":"\/viewer"/);
  expect(readStart).toHaveBeenCalledTimes(3);
  expect(readStart).toHaveBeenLastCalledWith(source, secret, expect.any(AbortSignal), { initialize: true, privateMeeting: true });
});

it('opens the same setup dialog for legacy servers and for a failure restoring a verified viewer', async () => {
  const failure = Object.assign(new Error('本站尚未配置飞书会议存储。'), { status: 503 });
  readStart.mockRejectedValueOnce(failure);
  const joined = show(join + '#key=' + invite);
  await screen.findByRole('dialog', { name: '配置飞书会议存储' });
  expect(readStart).toHaveBeenCalledWith(source, invite, expect.any(AbortSignal), undefined);
  joined.unmount();
  show(join, { feishuSetupRequired: true });
  await screen.findByRole('dialog', { name: '配置飞书会议存储' });
  expect(readStart).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '配置完成后重试' }));
  await screen.findByText(/"pathname":"\/viewer"/);
  expect(readStart).toHaveBeenLastCalledWith(source, invite, expect.any(AbortSignal), undefined);
});

it('discards an unused new private key when opening an existing public discussion', async () => {
  readStart.mockRejectedValueOnce(Object.assign(new Error('已有公开讨论'), { status: 409, code: 'FEISHU_ALREADY_PUBLIC' }));
  show('/');
  pasteAndOpen(raw, true);
  await screen.findByText('已有公开讨论');
  expect(getFeishuInvite(source)).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: '重新打开' }));
  await screen.findByText(/"pathname":"\/viewer"/);
  expect(readStart).toHaveBeenLastCalledWith(source, undefined, expect.any(AbortSignal), undefined);
});

it('recognizes pasted browser and hash-router invitations and never treats a malformed key as public', async () => {
  for (const prefix of ['', '/#']) {
    expect(parseFeishuEntry(location.origin + prefix + join + '#key=' + invite)).toEqual({ source, invite });
    expect(parseFeishuEntry(location.origin + prefix + join + '&host=team.feishu.cn#key=' + invite)).toEqual({
      source, invite, documentHost: 'team.feishu.cn',
    });
    expect(parseFeishuEntry(location.origin + prefix + join + '&host=feishu.cn.example.org#key=' + invite)).toEqual({ source, invite });
  }
  show(join + '#key=oops');
  expect(await screen.findByRole('alert')).toHaveTextContent('邀请码格式');
  expect(readStart).not.toHaveBeenCalled();
});

it('asks for a specific source when opening links from the old list', () => {
  show('/feishu/recOld');
  expect(screen.getByRole('alert')).toHaveTextContent('缺少飞书数据表');
  expect(screen.getByLabelText('飞书数据表或公论邀请链接')).toBeInTheDocument();
  expect(readStart).not.toHaveBeenCalled();
});

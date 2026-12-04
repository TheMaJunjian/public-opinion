import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import FeishuViewerAccess from '../components/FeishuViewerAccess';
import { openFeishuMeeting } from '../api/client';
import { clearCloudMeetingStorage, configuredWpsMeetingUrl, isCloudMeetingArchive } from '../utils/cloudMeetingAccount';
import { feishuDocumentAccessUrl, feishuDocumentHost, isFeishuDocumentAccessError, rememberFeishuDocumentHost, rememberFeishuDocumentLink } from '../utils/feishuDocumentAccess';
import { FEISHU_ACCESS_DENIED, feishuArchiveOrigin, feishuJoinLink, feishuSourceFromArchiveId, getFeishuInvite, parseFeishuDocumentLink, setFeishuInvite } from '../utils/feishuMeetingSource';

vi.mock('../api/client', () => ({ openFeishuMeeting: vi.fn() }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: signedIn.user, loading: false }) }));
const signedIn = { user: { id: 'account1' } };
const baseLink = 'https://team.feishu.cn/base/A1?table=tblX';
const source = parseFeishuDocumentLink(baseLink);
const identity = { speaker: '海燕', speakerId: 'local:user:one', meetingId: 'meeting1', baseHash: 'hash1' };
const archiveId = [feishuArchiveOrigin(source), encodeURIComponent(identity.speakerId), identity.meetingId, identity.baseHash].join(':');
function AccessPrompt() {
  const { state } = useLocation();
  return <p>{state?.feishuDocumentAccess ? '飞书文档授权入口' : '飞书入会入口'}</p>;
}
const renderViewer = () => <MemoryRouter initialEntries={[{ pathname: '/viewer', state: { viewerCacheRef: { archiveId } } }]}>
  <Routes>
    <Route path="/viewer" element={<FeishuViewerAccess><p>表中缓存的消息</p></FeishuViewerAccess>} />
    <Route path="/feishu" element={<AccessPrompt />} />
  </Routes>
</MemoryRouter>;

afterEach(() => {
  cleanup();
  clearCloudMeetingStorage();
  signedIn.user = { id: 'account1' };
  vi.resetAllMocks();
  window.history.replaceState({}, '', '/');
});

it('识别飞书数据表的分享文字及视图，拒绝冒用域名和不能定位数据表的链接', () => {
  expect(parseFeishuDocumentLink(`看[表格](${baseLink}&view=vew1)，另一视图 ${baseLink}&view=vew2`)).toEqual(source);
  expect(() => parseFeishuDocumentLink(baseLink + ' ' + baseLink.replace('tblX', 'tblY'))).toThrow(/多个数据表/);
  for (const link of ['https://evilfeishu.cn/base/A1?table=tblX', baseLink.replace('team.', 'user@team.'),
    baseLink.replace('/base/', '/wiki/'), baseLink.split('?')[0], baseLink.replace('https:', 'http:')]) {
    expect(() => parseFeishuDocumentLink(link)).toThrow(/具体数据表/);
  }
  expect(feishuSourceFromArchiveId(archiveId)).toEqual(source);
  expect(isCloudMeetingArchive(archiveId)).toBe(true);
  expect(configuredWpsMeetingUrl({ id: 'meeting1', baseHash: 'hash1', baseIds: [], version: 1 }, { archiveId })).toBeUndefined();
});

it('把已有专属邀请限定在标签页和链接片段，退出时清除', () => {
  const invite = crypto.randomUUID();
  setFeishuInvite(source, invite);
  expect(getFeishuInvite(source)).toBe(invite);
  expect(getFeishuInvite({ ...source, tableId: 'tblOther' })).toBeUndefined();
  for (const location of ['/', '/index.html#/viewer']) {
    window.history.replaceState({}, '', location);
    const link = new URL(feishuJoinLink(source, invite));
    expect(link.search).not.toContain(invite);
    expect(link.href).toMatch(location === '/' ? /\/feishu\?base=A1&table=tblX#key=/ : /index\.html#\/feishu\?base=A1&table=tblX#key=/);
    expect(link.hash.endsWith('#key=' + invite)).toBe(true);
  }
  expect(JSON.stringify(localStorage)).not.toContain(invite);
  clearCloudMeetingStorage();
  expect(getFeishuInvite(source)).toBeUndefined();
});

it('用原表的飞书域名去授权，屏蔽任意跳转、私密参数和跨表混用', () => {
  const other = { ...source, tableId: 'tblOther' };
  rememberFeishuDocumentLink('分享链接 ' + baseLink + '&key=private-test#tab1', source);
  expect(feishuDocumentAccessUrl(source)).toBe(baseLink);
  expect(feishuJoinLink(source, undefined, feishuDocumentHost(source))).toContain('host=team.feishu.cn');
  rememberFeishuDocumentHost(other, 'evil.example/feishu.cn');
  expect(feishuDocumentAccessUrl(other)).toBe('https://login.feishu.cn/suite/passport/page/login/');
  expect(isFeishuDocumentAccessError({ status: 403, code: 'FEISHU_INVITE_REQUIRED' })).toBe(false);
  clearCloudMeetingStorage();
  expect(feishuDocumentHost(source)).toBeUndefined();
});

it('工作台恢复和正在同步时都能把飞书权限错误带回登录引导', async () => {
  const permission = Object.assign(new Error('请在飞书确认权限'), { code: 'FEISHU_DOCUMENT_ACCESS_REQUIRED' });
  vi.mocked(openFeishuMeeting).mockRejectedValueOnce(permission);
  const first = render(renderViewer());
  await screen.findByText('飞书文档授权入口');
  first.unmount();
  vi.mocked(openFeishuMeeting).mockResolvedValueOnce(identity);
  render(renderViewer());
  await screen.findByText('表中缓存的消息');
  await act(async () => { window.dispatchEvent(new CustomEvent(FEISHU_ACCESS_DENIED, { detail: { ...source, code: permission.code } })); });
  await screen.findByText('飞书文档授权入口');
});

it('重新打开先核验原表，撤回授权后关闭已经打开的缓存', async () => {
  let allow!: (value: typeof identity) => void;
  vi.mocked(openFeishuMeeting).mockReturnValueOnce(new Promise(resolve => { allow = resolve; }));
  render(renderViewer());
  expect(screen.queryByText('表中缓存的消息')).toBeNull();
  await act(async () => { allow(identity); });
  expect(screen.getByText('表中缓存的消息')).toBeInTheDocument();
  vi.mocked(openFeishuMeeting).mockRejectedValueOnce(new Error('表主已撤回'));
  await act(async () => { window.dispatchEvent(new CustomEvent(FEISHU_ACCESS_DENIED, { detail: source })); });
  expect(screen.getByText('飞书入会入口')).toBeInTheDocument();
  expect(screen.queryByText('表中缓存的消息')).toBeNull();
});

it('切换账号后无法沿用旧账号的阅览引用', async () => {
  vi.mocked(openFeishuMeeting).mockResolvedValueOnce(identity);
  const { rerender } = render(renderViewer());
  await screen.findByText('表中缓存的消息');
  signedIn.user = { id: 'account2' };
  vi.mocked(openFeishuMeeting).mockResolvedValueOnce({ ...identity, speakerId: 'local:user:two' });
  rerender(renderViewer());
  expect(screen.queryByText('表中缓存的消息')).toBeNull();
  await screen.findByText('飞书入会入口');
});

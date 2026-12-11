import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CloudMeetingLogout from '../components/CloudMeetingLogout';
import { CLOUD_LOGOUT_KEY, requestCloudMeetingLogout } from '../utils/cloudMeetingAccount';
import { clearGitMeetingTokens, gitMeetingToken, setGitMeetingToken } from '../utils/gitMeetingSession';
import { getPendingWpsDocument } from '../utils/wpsAccessReturn';
import { signDeviceBatch } from '../utils/meetingDevice';
import { withArchiveStore } from '../utils/exportViewerCache';
import { pointProofKeyPrefix } from '../utils/gitPointProofs';
import { emptyMeetingDelta } from '@gonglun/core';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: null, logout: vi.fn() }) }));
const repository = 'https://github.com/example/group';
const closeViewers = vi.fn();

function Page() {
  const { pathname } = useLocation();
  return <><output data-testid="route">{pathname}</output>
    <button onClick={() => requestCloudMeetingLogout()}>退出云端讨论</button>
    <CloudMeetingLogout closeViewers={closeViewers} /></>;
}

function openDiscussion(archiveId: string) {
  render(<MemoryRouter initialEntries={[{ pathname: '/viewer', state: { viewerCacheRef: { archiveId } } }]}>
    <Page />
  </MemoryRouter>);
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  setGitMeetingToken(repository, 'test-credential');
});
afterEach(() => {
  cleanup(); clearGitMeetingTokens(); localStorage.clear(); sessionStorage.clear();
  window.history.replaceState(null, ''); vi.unstubAllGlobals(); vi.clearAllMocks();
});

it.each(['git-issue:example', 'feishu-table:base:tblExample'])('exits %s without offering WPS account management', async archiveId => {
  const pending = 'gonglun:git-pending:' + 'a'.repeat(64);
  sessionStorage.setItem(pending, 'pending test batch');
  localStorage.setItem('unrelated-test-key', 'keep');
  sessionStorage.setItem('lastExportData', JSON.stringify({ archiveId: 'wps-document:previous' }));
  openDiscussion(archiveId);
  fireEvent.click(screen.getByRole('button', { name: '退出云端讨论' }));
  expect(screen.queryByText(/WPS/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(gitMeetingToken(repository)).toBe('test-credential');
  expect(closeViewers).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '退出云端讨论' }));
  fireEvent.click(screen.getByRole('button', { name: '退出并清除' }));
  await screen.findByRole('dialog', { name: '已退出云端讨论' });
  expect(screen.queryByRole('link', { name: /WPS/ })).not.toBeInTheDocument();
  expect(screen.getByTestId('route')).toHaveTextContent(/^\/$/);
  expect(gitMeetingToken(repository)).toBe('');
  expect(sessionStorage.getItem(pending)).toBeNull();
  expect(localStorage.getItem('unrelated-test-key')).toBe('keep');
  expect(closeViewers).toHaveBeenCalledWith(true);
});

it('offers WPS account management and stops this viewer when another tab signs out', async () => {
  openDiscussion('wps-document:example');
  fireEvent.click(screen.getByRole('button', { name: '退出云端讨论' }));
  expect(screen.getByRole('checkbox')).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  const previousHistory = { gonglunWpsAccessReturn: 'https://www.kdocs.cn/l/example' };
  window.history.replaceState(previousHistory, '');
  expect(getPendingWpsDocument()).toBe(previousHistory.gonglunWpsAccessReturn);
  localStorage.setItem(CLOUD_LOGOUT_KEY, 'logout-in-another-tab');
  fireEvent(window, new StorageEvent('storage', { key: CLOUD_LOGOUT_KEY, newValue: 'logout-in-another-tab' }));
  await waitFor(() => expect(gitMeetingToken(repository)).toBe(''));
  expect(screen.getByTestId('route')).toHaveTextContent(/^\/$/);
  window.history.replaceState(previousHistory, '');
  expect(getPendingWpsDocument()).toBeNull();
});

it('clears private discussion details, original point receipts and their fingerprints and rotates the signing identity', async () => {
  const issue = repository + '/issues/1';
  const delta = emptyMeetingDelta({ meetingId: crypto.randomUUID(), baseHash: 'a'.repeat(64) });
  delta.entries.push({ type: 'text', id: 'local:' + crypto.randomUUID(), speakerId: 'local:user:' + crypto.randomUUID(),
    speaker: '甲', at: new Date().toISOString(), text: '发言' });
  localStorage.setItem('gonglun:git-room:' + issue, '私有讨论标题');
  const before = await signDeviceBatch(delta, issue);
  expect((await signDeviceBatch(delta, issue)).receipts![0].device).toBe(before.receipts![0].device);
  const pin = 'gonglun:repository-points:verified:' + repository;
  localStorage.setItem(pin, 'private repository fingerprint');
  await withArchiveStore('readwrite', store => {
    store.put({ records: [before] }, pointProofKeyPrefix + repository + ':1');
    store.put({ seal: 'private receipt digest' }, pointProofKeyPrefix + repository);
    return store.put('keep', 'unrelated-local-archive');
  });
  openDiscussion('git-issue:example');
  fireEvent.click(screen.getByRole('button', { name: '退出云端讨论' }));
  fireEvent.click(screen.getByRole('button', { name: '退出并清除' }));
  await screen.findByRole('dialog', { name: '已退出云端讨论' });
  expect(localStorage.getItem('gonglun:git-room:' + issue)).toBeNull();
  expect(localStorage.getItem(pin)).toBeNull();
  const keys = await withArchiveStore('readonly', store => store.getAllKeys());
  expect(keys.filter(key => String(key).startsWith(pointProofKeyPrefix))).toEqual([]);
  expect(keys).toContain('unrelated-local-archive');
  expect((await signDeviceBatch(delta, issue)).receipts![0].device).not.toBe(before.receipts![0].device);
});

it('keeps the WPS account link available after a WPS user chooses to stay on site', async () => {
  openDiscussion('wps-document:example');
  fireEvent.click(screen.getByRole('button', { name: '退出云端讨论' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '同时前往 WPS 账号中心' }));
  fireEvent.click(screen.getByRole('button', { name: '退出并清除' }));
  await screen.findByRole('dialog', { name: '已退出云端讨论' });
  expect(screen.getByRole('link', { name: /WPS 账号中心/ })).toHaveAttribute('href', 'https://account.wps.cn/usercenter/');
  expect(screen.getByTestId('route')).toHaveTextContent(/^\/$/);
});

it('leaves the Feishu entry on logout even when a previous viewer used WPS', async () => {
  sessionStorage.setItem('lastExportData', JSON.stringify({ archiveId: 'wps-document:previous' }));
  render(<MemoryRouter initialEntries={['/feishu?base=baseA&table=tblA']}><Page /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: '退出云端讨论' }));
  expect(screen.queryByText(/WPS/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '退出并清除' }));
  await screen.findByRole('dialog', { name: '已退出云端讨论' });
  expect(screen.getByTestId('route')).toHaveTextContent(/^\/$/);
  expect(closeViewers).toHaveBeenCalledWith(true);
});

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import type { PropsWithChildren } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as client from '../api/client';
import { confirmFeishuMeetingEdit, useFeishuMeetingSync } from '../hooks/useFeishuMeetingSync';
import { useWorkbenchData } from '../pages/workbench/useWorkbenchData';
import { getExportCacheReference, loadReferencedExport, openFolderMeetingExport } from '../utils/exportViewerCache';
import { FEISHU_ACCESS_DENIED, type FeishuMeetingSource } from '../utils/feishuMeetingSource';
import { appendConfirmedFeishuDelta, readFeishuMeetingDelta, readFeishuMeetingStart, type FeishuMeetingDelta } from '../utils/feishuMeetingTransport';
import { clearPendingGitDeltas } from '../utils/gitMeetingRetry';
import { LocalDiscussion } from '../utils/localDiscussion';
import { emptyMeetingIdentity, exportMeetingDelta } from '../utils/meetingExchange';

const table: FeishuMeetingSource = { kind: 'feishu', baseToken: 'baseA', tableId: 'tblA' };
beforeEach(async () => {
  const { webcrypto } = await vi.importActual<{ webcrypto: Crypto }>('node:crypto');
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected HTTP request'); }));
  localStorage.clear(); sessionStorage.clear();
});
afterEach(() => { cleanup(); clearPendingGitDeltas(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function openRoom() {
  const meeting = await emptyMeetingIdentity(crypto.randomUUID());
  const speakerId = 'local:user:' + crypto.randomUUID();
  vi.spyOn(client, 'openFeishuMeeting').mockResolvedValue({ meetingId: meeting.id, baseHash: meeting.baseHash, speaker: '已登录用户', speakerId });
  const start = await readFeishuMeetingStart(table);
  return { speakerId, start, room: await openFolderMeetingExport(start, table) };
}

async function speak(data: client.ExportData, text: string, title?: string) {
  const draft = new LocalDiscussion(data, '输入的署名', title);
  await draft.createMessage('root', { content: text });
  let next!: client.ExportData;
  await draft.commit(async value => { next = value; });
  return next;
}

it('stores only the remotely confirmed account and original message after a lost response and retry', async () => {
  const { room, speakerId } = await openRoom();
  const remote: FeishuMeetingDelta[] = [];
  const read = vi.spyOn(client, 'readFeishuMeeting').mockImplementation(async () => ({ deltas: remote, nextCursor: null }));
  const append = vi.spyOn(client, 'appendFeishuMeeting').mockImplementation(async (_source, _invite, delta) => {
    remote.push(delta);
    throw new Error('连接中断');
  });
  const wrapper = ({ children }: PropsWithChildren) =>
    <MemoryRouter initialEntries={[{ pathname: '/viewer', state: { exportData: room } }]}>{children}</MemoryRouter>;
  const view = renderHook(() => {
    const workbench = useWorkbenchData({ user: null, authLoading: false, scopeMessageId: 'root', navigate: vi.fn(), viewMode: 'list' });
    const sync = useFeishuMeetingSync(workbench.loadedExport ?? { ...room, meeting: undefined }, workbench.persistMeetingExport, '已登录用户');
    return { workbench, sync };
  }, { wrapper });
  const cached = async () => await loadReferencedExport(getExportCacheReference(room)!) as client.ExportData;
  await waitFor(() => expect(view.result.current.sync?.report.message).toContain('已与飞书'));
  const first = await speak(room, '原发言', '松风居士');
  await act(async () => { await expect(view.result.current.workbench.persistMeetingExport(first, room, true)).rejects.toThrow('连接中断'); });
  expect((await cached()).messages).toHaveLength(0);
  const retry = await speak(room, '原发言', '松风居士');
  await act(async () => { await view.result.current.workbench.persistMeetingExport(retry, room, true); });
  expect(append).toHaveBeenCalledTimes(1);
  expect(remote[0].entries[0]).toMatchObject({ speaker: '已登录用户', speakerTitle: '松风居士' });
  expect((await exportMeetingDelta(await cached())).entries[0].speakerTitle).toBe('松风居士');
  expect((await cached()).messages).toMatchObject([{ id: first.messages[0].id, authorId: speakerId, author: '已登录用户', content: '原发言' }]);
  expect(read.mock.calls.every(call => call[0].tableId === table.tableId)).toBe(true);
  view.unmount();
  await expect(confirmFeishuMeetingEdit(retry, room)).rejects.toThrow('尚未连接');
});

it('combines replies across pages and reports revoked access without saving partial reads', async () => {
  const { room, speakerId } = await openRoom();
  const first = 'local:' + crypto.randomUUID(), second = 'local:' + crypto.randomUUID();
  const common = { speakerId, speaker: '已登录用户', at: new Date().toISOString() };
  const base = { format: 'gonglun-meeting-delta', version: 1, meetingId: room.meeting!.id, baseHash: room.meeting!.baseHash };
  const reply: FeishuMeetingDelta = { ...base, entries: [{ type: 'reply', ...common, id: 'local:' + crypto.randomUUID(), source: second, targets: [first] }] };
  const messages: FeishuMeetingDelta = { ...base, entries: [first, second].map(id => ({ type: 'text', ...common, id, text: id })) };
  const read = vi.spyOn(client, 'readFeishuMeeting').mockImplementation(async (_table, _invite, cursor) =>
    cursor ? { deltas: [messages], nextCursor: null } : { deltas: [reply], nextCursor: 'next' });
  const save = vi.fn<(next: client.ExportData) => Promise<void>>().mockResolvedValue(undefined);
  const hook = renderHook(() => useFeishuMeetingSync(room, save));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save.mock.calls[0][0].relations).toHaveLength(1);
  const denied = vi.fn();
  window.addEventListener(FEISHU_ACCESS_DENIED, denied);
  try {
    read.mockImplementation(async (_table, _invite, cursor) => {
      if (cursor) throw new client.ApiError('已撤销', { status: 403, path: '/api/feishu/meeting/read' });
      return { deltas: [reply], nextCursor: 'next' };
    });
    act(() => { hook.result.current?.syncNow(); });
    await waitFor(() => expect(denied).toHaveBeenCalledTimes(1));
    expect((denied.mock.calls[0][0] as CustomEvent).detail).toEqual(table);
    expect(save).toHaveBeenCalledTimes(1);
    read.mockResolvedValue({ deltas: [], nextCursor: 'stuck' });
    await expect(readFeishuMeetingDelta(table, undefined, room.meeting!, new AbortController().signal)).rejects.toThrow('分页');
  } finally { window.removeEventListener(FEISHU_ACCESS_DENIED, denied); }
});

it('aborts the previous table scan on switch and refuses an acknowledgement with different content', async () => {
  const { room, speakerId } = await openRoom();
  const otherTable = { ...table, tableId: 'tblB' };
  const other = await openFolderMeetingExport(await readFeishuMeetingStart(otherTable), otherTable);
  const row: FeishuMeetingDelta = { format: 'gonglun-meeting-delta', version: 1, meetingId: room.meeting!.id, baseHash: room.meeting!.baseHash,
    entries: [{ type: 'text', id: 'local:' + crypto.randomUUID(), text: '第一张表', at: new Date().toISOString(), speaker: '已登录用户', speakerId }] };
  let finish!: (page: { deltas: FeishuMeetingDelta[]; nextCursor: null }) => void;
  let signal: AbortSignal | undefined;
  vi.spyOn(client, 'readFeishuMeeting').mockImplementation((source, _invite, _cursor, requestSignal) => {
    if (source.tableId !== table.tableId) return Promise.resolve({ deltas: [], nextCursor: null });
    signal = requestSignal;
    return new Promise(resolve => { finish = resolve; });
  });
  const save = vi.fn(async () => {});
  const hook = renderHook(({ data }) => useFeishuMeetingSync(data, save), { initialProps: { data: room } });
  expect(hook.result.current?.source).toEqual(table);
  await waitFor(() => expect(signal).toBeDefined());
  hook.rerender({ data: other });
  expect(signal?.aborted).toBe(true);
  await act(async () => { finish({ deltas: [row], nextCursor: null }); });
  expect(save).not.toHaveBeenCalled();
  await expect(confirmFeishuMeetingEdit(await speak(room, '旧表发言'), room)).rejects.toThrow('尚未连接');
  vi.spyOn(client, 'appendFeishuMeeting').mockResolvedValue({ delta: { ...row, entries: [] } });
  await expect(appendConfirmedFeishuDelta(table, undefined, row, new AbortController().signal)).rejects.toThrow('提交内容不同');
});

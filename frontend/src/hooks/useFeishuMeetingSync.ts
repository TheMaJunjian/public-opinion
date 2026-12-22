import { translate } from '../i18n/messages';
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { openFeishuMeeting, type ExportData } from '../api/client';
import { getExportCacheReference } from '../utils/exportViewerCache';
import { FEISHU_ACCESS_CHANGED, FEISHU_ACCESS_DENIED, feishuAccountArchiveId, feishuSourceFromArchiveId, getFeishuInvite } from '../utils/feishuMeetingSource';
import { appendConfirmedFeishuDelta, readFeishuMeetingDelta, type FeishuMeetingDelta } from '../utils/feishuMeetingTransport';
import { hasPendingGitDeltas, settlePendingGitDeltas } from '../utils/gitMeetingRetry';
import { exportMeetingDelta, reconcileMeetingRecords, type MeetingEditConfirmation } from '../utils/meetingExchange';
import { publishCloudMeetingDelta } from '../utils/publishCloudMeetingDelta';
import { isFeishuSetupRequired } from '../utils/feishuSetup';

type Save = (next: ExportData, expected: ExportData) => Promise<void>;
type Writer = (delta: FeishuMeetingDelta) => Promise<MeetingEditConfirmation>;
const writers = new Map<string, Writer>();
const connecting = { get message() { return translate('正在连接飞书会议…'); }, failed: false, setupRequired: false };
function bindingKey(data: ExportData) {
  const ref = getExportCacheReference(data);
  return JSON.stringify([ref?.archiveId, ref?.viewCacheId, data.meeting?.id, data.meeting?.baseHash]);
}

export async function confirmFeishuMeetingEdit(candidate: ExportData, expected: ExportData): Promise<MeetingEditConfirmation | false> {
  const archiveId = getExportCacheReference(expected)?.archiveId;
  if (!archiveId?.startsWith('feishu-table:')) return false;
  if (!feishuSourceFromArchiveId(archiveId)) throw new Error(translate('无法识别飞书数据表，请通过讨论链接重新加入。'));
  const write = writers.get(bindingKey(expected));
  if (!write) throw new Error(translate('飞书会议尚未连接，请重新打开该会议。'));
  const delta = await exportMeetingDelta(candidate);
  if (delta.meetingId !== expected.meeting?.id || delta.baseHash !== expected.meeting.baseHash) throw new Error(translate('已切换飞书会议，请重新发送。'));
  const before = new Set(expected.messages.map(message => message.id));
  const entries = delta.entries.filter(entry => !before.has(entry.id));
  if (!entries.length) return false;
  return write({ ...delta, entries });
}

function watchAccess(update: () => void) {
  window.addEventListener(FEISHU_ACCESS_CHANGED, update);
  return () => window.removeEventListener(FEISHU_ACCESS_CHANGED, update);
}

export function useFeishuMeetingSync(data: ExportData, onSave: Save, accountName?: string) {
  const archiveId = getExportCacheReference(data)?.archiveId;
  const source = useMemo(() => feishuSourceFromArchiveId(archiveId), [archiveId]);
  const invite = useSyncExternalStore(watchAccess, () => source && getFeishuInvite(source));
  const key = bindingKey(data);
  const latest = useRef({ data, onSave });
  useLayoutEffect(() => { latest.current = { data, onSave }; }, [data, onSave]);
  const [report, setReport] = useState(connecting);
  const synchronize = useRef<() => Promise<void>>();
  useLayoutEffect(() => {
    const meeting = latest.current.data.meeting;
    if (!source || !meeting || !archiveId) return;
    const table = source, base = meeting, archiveKey = archiveId;
    const controller = new AbortController();
    const { signal } = controller;
    let reading = false, queued = false;
    let timer: number | undefined;
    function checkAccess() {
      signal.throwIfAborted();
      if (getFeishuInvite(table) !== invite) throw new Error(translate('飞书会议邀请已变更，请重新同步。'));
    }
    function failed(error: unknown) {
      if (signal.aborted) return;
      setReport({ message: error instanceof Error ? error.message : translate('无法连接飞书会议。'), failed: true, setupRequired: isFeishuSetupRequired(error) });
      const status = (error as { status?: number } | null)?.status;
      if (status === 401 || status === 403) {
        const code = (error as { code?: string } | null)?.code;
        const detail = code === 'FEISHU_DOCUMENT_ACCESS_REQUIRED' || code === 'FEISHU_INVITE_REQUIRED' ? { ...table, code } : table;
        window.dispatchEvent(new CustomEvent(FEISHU_ACCESS_DENIED, { detail }));
      }
    }
    async function pull() {
      if (signal.aborted) return;
      window.clearTimeout(timer);
      if (reading) { queued = true; return; }
      reading = true;
      try {
        checkAccess();
        const started = latest.current.data;
        const delta = await readFeishuMeetingDelta(table, invite, base, signal);
        checkAccess();
        const current = latest.current;
        const merged = reconcileMeetingRecords(current.data, delta, started);
        checkAccess();
        if (merged.added) await current.onSave(merged.data, current.data);
        checkAccess();
        if (hasPendingGitDeltas()) {
          const unique = new Map(delta.entries.map(entry => [entry.id, entry]));
          await settlePendingGitDeltas(archiveKey, { ...delta, entries: [...unique.values()] });
        }
        checkAccess();
        setReport({ message: translate('已与飞书数据表同步'), failed: false, setupRequired: false });
      } catch (error) { failed(error); }
      finally {
        reading = false;
        if (!signal.aborted) {
          timer = window.setTimeout(onVisible, queued ? 0 : 30_000);
          queued = false;
        }
      }
    }
    // Each poll scans the selected table. Pause in hidden tabs, and catch up on return.
    function onVisible() { if (!document.hidden) void pull(); }
    const write: Writer = async requested => {
      try {
        checkAccess();
        const identity = await openFeishuMeeting(table, invite, signal);
        checkAccess();
        if (feishuAccountArchiveId(table, identity) !== archiveId || (accountName && accountName !== identity.speaker)) {
          throw new Error(translate('飞书会议或登录账号已变化，请重新打开讨论。'));
        }
        const delta = { ...requested, entries: requested.entries.map(entry => ({ ...entry, speakerId: identity.speakerId, speaker: identity.speaker })) };
        const receipt = await publishCloudMeetingDelta(delta, {
          provider: '飞书', archiveKey, signal,
          readForRetry: async () => (await readFeishuMeetingDelta(table, invite, base, signal)).entries,
          append: batch => { checkAccess(); return appendConfirmedFeishuDelta(table, invite, batch, signal); },
        });
        checkAccess();
        return { ...receipt, original: receipt.original ?? delta };
      } catch (error) { failed(error); throw error; }
    };
    setReport(connecting);
    writers.set(key, write);
    synchronize.current = pull;
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onVisible);
    void pull();
    return () => {
      controller.abort(); window.clearTimeout(timer);
      if (writers.get(key) === write) writers.delete(key);
      synchronize.current = undefined;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [key, archiveId, source, invite, accountName]);
  return source ? { source, invite, report, syncNow: () => synchronize.current?.() } : null;
}

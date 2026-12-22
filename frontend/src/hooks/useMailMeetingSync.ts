import { getLocale, translate } from '../i18n/messages';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MailDeliveryStatus, MailMeetingPage } from '@gonglun/core';
import type { ExportData } from '../api/client';
import { useMailIdentity } from '../components/MailViewerAccess';
import {
  getExportCacheReference,
  saveGitMeetingCheckpoint,
} from '../utils/exportViewerCache';
import { hasPendingGitDeltas, settlePendingGitDeltas } from '../utils/gitMeetingRetry';
import {
  exportMeetingDelta,
  reconcileMeetingRecords,
  parseEntry,
  type MeetingEditConfirmation,
} from '../utils/meetingExchange';
import {
  mailAccessChanged,
  mailRequest,
  MailRequestError,
  mailSourceFromArchiveId,
} from '../utils/mailMeeting';
import { publishCloudMeetingDelta } from '../utils/publishCloudMeetingDelta';

type Delta = Awaited<ReturnType<typeof exportMeetingDelta>>;
type Save = (next: ExportData, expected: ExportData) => Promise<void>;
const archiveWriters = new Map<string, AbortSignal>();
const deliveryChanged = 'gonglun:mail-delivery';
export function mailDeliveryMessage(status?: MailDeliveryStatus) {
  if (!status) return translate('已与归档邮箱同步');
  if (status.error) return status.error;
  if (status.queued) return status.queued + translate(' 条发言待发送，公论会自动投递。');
  if (status.sent) return status.sent + translate(' 条发言已发送，等待归档端确认。');
  if (status.syncPending) return translate('等待归档端回复同步请求，可以继续查看已收到的历史。');
  return status.lastSync
    ? translate('上次收到归档回信 · ') + new Date(status.lastSync).toLocaleTimeString(getLocale())
    : translate('正在获取讨论历史…');
}
export async function writeMailDelta(delta: Delta, signal?: AbortSignal) {
  const result = await mailRequest<{ delta: Delta; queued?: boolean; integrity?: number }>(
    '/' + delta.meetingId + '/records',
    delta,
    signal,
  );
  if (
    result.integrity !== 1 || result.delta?.meetingId !== delta.meetingId ||
    result.delta.baseHash !== delta.baseHash ||
    JSON.stringify(result.delta.entries.map(parseEntry)) !== JSON.stringify(delta.entries.map(parseEntry))
  )
    throw new Error(translate('邮箱确认的发言与提交内容不符，请重新同步。'));
  return result.queued === true;
}
export async function confirmMailMeetingEdit(
  candidate: ExportData,
  expected: ExportData,
): Promise<MeetingEditConfirmation | false> {
  const ref = getExportCacheReference(expected),
    source = mailSourceFromArchiveId(ref?.archiveId);
  if (!ref || !source) return false;
  const signal = archiveWriters.get(ref.archiveId),
    speaker = expected.viewerUsername;
  if (!signal || !speaker) throw new Error(translate('邮箱讨论尚未连接，请重新打开。'));
  const all = await exportMeetingDelta(candidate);
  if (all.meetingId !== source.meetingId || all.baseHash !== expected.meeting?.baseHash)
    throw new Error(translate('讨论已切换，请重新打开。'));
  const known = new Set(expected.messages.map((row) => row.id));
  const entries = all.entries
    .filter((row) => !known.has(row.id))
    .map((row) => ({ ...row, speaker, speakerId: source.speakerId }));
  if (!entries.length) return false;
  const delta = { ...all, entries };
  // The server checks stable entry IDs in the archive before every IMAP APPEND,
  // including a retry after loss of the original acknowledgement.
  let queued = false;
  const receipt = await publishCloudMeetingDelta(delta, {
    provider: '邮箱',
    archiveKey: ref.archiveId,
    signal,
    append: async (batch) => {
      queued = await writeMailDelta(batch, signal);
    },
  });
  if (queued) window.dispatchEvent(new CustomEvent(deliveryChanged, { detail: delta.meetingId }));
  return { ...receipt, queued, original: receipt.original ?? delta };
}

export function useMailMeetingSync(data: ExportData, onSave: Save) {
  const identity = useMailIdentity(),
    ref = getExportCacheReference(data);
  const archiveId = ref?.archiveId,
    viewCacheId = ref?.viewCacheId;
  const latest = useRef({ data, onSave });
  useLayoutEffect(() => {
    latest.current = { data, onSave };
  }, [data, onSave]);
  const [report, setReport] = useState<{
    message: string;
    failed: boolean;
    waiting?: boolean;
    delivery?: MailDeliveryStatus;
  }>({ message: translate('正在读取归档邮箱…'), failed: false });
  const sync = useRef<() => Promise<void>>();
  const id = identity?.meetingId,
    speaker = identity?.speakerId;
  const exchangeByMail = !!(identity?.viaEmail || identity?.owner);
  useEffect(() => {
    if (!archiveId || !viewCacheId || !id || mailSourceFromArchiveId(archiveId)?.speakerId !== speaker)
      return;
    const key = archiveId,
      controller = new AbortController(),
      { signal } = controller;
    let cursor: string | undefined,
      lastAudit = 0,
      mirrorRevision: string | undefined,
      loading = false,
      queued = false,
      manualQueued = false,
      timer: number | undefined;
    async function pull(manual = false) {
      if (signal.aborted) return;
      manualQueued ||= manual;
      if (loading) {
        queued = true;
        return;
      }
      loading = true;
      window.clearTimeout(timer);
      try {
        const force = manualQueued;
        manualQueued = false;
        if (exchangeByMail && (force || identity?.viaEmail))
          await mailRequest('/' + id + '/sync', { automatic: !force }, signal);
        const start = latest.current.data,
          meeting = start.meeting!;
        let full = force || !lastAudit || Date.now() - lastAudit > 300_000;
        let next = full ? undefined : cursor;
        let revision = mirrorRevision;
        let delivery: MailDeliveryStatus | undefined;
        const entries: Delta['entries'] = [];
        const modified: NonNullable<Delta['modified']> = [];
        const visited = new Set<string>();
        for (;;) {
          const page: MailMeetingPage & { integrity?: number } = await mailRequest(
            '/' + id + '/records' + (next ? '?cursor=' + encodeURIComponent(next) : ''),
            undefined,
            signal,
          );
          delivery = page.delivery;
          if (page.integrity !== 1) throw new Error(translate('请更新邮箱讨论服务以验证发言。'));
          if (next && (page.mirrorRevision !== revision || page.cursor.split(':')[0] !== next.split(':')[0])) {
            full = true; next = undefined; revision = page.mirrorRevision;
            entries.length = 0; modified.length = 0; visited.clear(); continue;
          }
          revision = page.mirrorRevision;
          if (
            typeof page.cursor !== 'string' ||
            !/^\d+:\d+$/.test(page.cursor) ||
            !Array.isArray(page.deltas) ||
            visited.has(page.cursor)
          )
            throw new Error(translate('邮箱同步位置无效，请重新打开讨论。'));
          for (const delta of page.deltas) {
            if (
              delta.format !== 'gonglun-meeting-delta' ||
              delta.version !== 1 ||
              delta.meetingId !== id ||
              delta.baseHash !== meeting.baseHash
            )
              throw new Error(translate('邮箱中的记录属于另一场讨论。'));
            entries.push(...delta.entries.map(parseEntry));
            modified.push(...delta.modified ?? []);
          }
          next = page.cursor;
          if (!page.more) break;
          visited.add(next);
        }
        signal.throwIfAborted();
        const current = latest.current;
        const delta = {
          format: 'gonglun-meeting-delta',
          version: 1,
          meetingId: meeting.id,
          baseHash: meeting.baseHash,
          entries, modified,
        };
        const merged = reconcileMeetingRecords(current.data, delta, full ? start : undefined);
        if (merged.added) await current.onSave(merged.data, current.data);
        signal.throwIfAborted();
        if (entries.length && hasPendingGitDeltas()) await settlePendingGitDeltas(key, delta);
        const owner = getExportCacheReference(current.data);
        if (owner && next !== cursor) await saveGitMeetingCheckpoint(owner, next, signal);
        cursor = next;
        mirrorRevision = revision;
        if (full) lastAudit = Date.now();
        if (!signal.aborted)
          setReport({
            message: mailDeliveryMessage(delivery),
            failed: !!delivery?.error,
            waiting: !!(delivery?.queued || delivery?.sent || delivery?.syncPending),
            delivery,
          });
      } catch (cause) {
        if (!signal.aborted) {
          setReport({ message: cause instanceof Error ? cause.message : translate('邮箱同步失败。'), failed: true });
          if (cause instanceof MailRequestError && [401, 403].includes(cause.status))
            window.dispatchEvent(new Event(mailAccessChanged));
        }
      } finally {
        loading = false;
        if (!signal.aborted) {
          timer = window.setTimeout(visible, queued ? 0 : 15_000);
          queued = false;
        }
      }
    }
    function visible() {
      if (!document.hidden) void pull();
    }
    archiveWriters.set(key, signal);
    sync.current = () => pull(true);
    function sent(event: Event) {
      if ((event as CustomEvent).detail !== id) return;
      setReport({ message: translate('发言已排队，等待归档端确认。'), failed: false, waiting: true });
      void pull();
    }
    void pull();
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('online', visible);
    window.addEventListener(deliveryChanged, sent);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      if (archiveWriters.get(key) === signal) archiveWriters.delete(key);
      sync.current = undefined;
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('online', visible);
      window.removeEventListener(deliveryChanged, sent);
    };
  }, [archiveId, viewCacheId, id, speaker, exchangeByMail, identity?.viaEmail]);
  return identity ? { identity, report, syncNow: () => sync.current?.() } : null;
}

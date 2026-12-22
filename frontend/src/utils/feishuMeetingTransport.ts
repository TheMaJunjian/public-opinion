import { translate } from '../i18n/messages';
import { appendFeishuMeeting, openFeishuMeeting, readFeishuMeeting, type ExportData, type FeishuOpenOptions } from '../api/client';
import type { FeishuMeetingSource } from './feishuMeetingSource';
import { emptyMeetingIdentity, parseEntry, type exportMeetingDelta } from './meetingExchange';

export type FeishuMeetingDelta = Awaited<ReturnType<typeof exportMeetingDelta>>;
type Meeting = NonNullable<ExportData['meeting']>;

export async function readFeishuMeetingStart(source: FeishuMeetingSource, invite?: string, signal?: AbortSignal,
  options?: FeishuOpenOptions): Promise<ExportData> {
  const identity = await openFeishuMeeting(source, invite, signal, options);
  const meeting = await emptyMeetingIdentity(identity.meetingId);
  signal?.throwIfAborted();
  if (meeting.baseHash !== identity.baseHash) throw new Error(translate('飞书返回的会议起始指纹不符。'));
  const exportedAt = new Date().toISOString();
  return { format: 'gonglun-view-3', formatVersion: 5, exportedAt, meeting,
    scope: { messageId: null, title: '飞书云文档 · ' + source.tableId },
    messages: [], relations: [], viewerUsername: identity.speaker,
    users: [{ id: identity.speakerId, username: identity.speaker, createdAt: exportedAt }] };
}

function checkedEntries(delta: FeishuMeetingDelta, meeting: Pick<Meeting, 'id' | 'baseHash'>) {
  if (delta?.format !== 'gonglun-meeting-delta' || delta.version !== 1 || delta.meetingId !== meeting.id ||
    delta.baseHash !== meeting.baseHash || !Array.isArray(delta.entries)) throw new Error(translate('飞书返回的记录与当前会议不符。'));
  return delta.entries.map(parseEntry);
}

/** A Feishu page token is valid only within a single scan. Join all pages before resolving replies. */
export async function readFeishuMeetingDelta(source: FeishuMeetingSource, invite: string | undefined, meeting: Meeting, signal: AbortSignal) {
  const entries: FeishuMeetingDelta['entries'] = [];
  const modified: NonNullable<FeishuMeetingDelta['modified']> = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    signal.throwIfAborted();
    const page = await readFeishuMeeting(source, invite, cursor, signal);
    signal.throwIfAborted();
    if (!Array.isArray(page?.deltas)) throw new Error(translate('飞书返回的会议页无效。'));
    for (const delta of page.deltas) {
      entries.push(...checkedEntries(delta, meeting));
      modified.push(...delta.modified ?? []);
    }
    if (page.nextCursor === null) break;
    if (typeof page.nextCursor !== 'string' || !page.nextCursor || seen.has(page.nextCursor)) throw new Error(translate('飞书返回的分页标记无效。'));
    seen.add(page.nextCursor);
    cursor = page.nextCursor;
  }
  return { format: 'gonglun-meeting-delta', version: 1, meetingId: meeting.id, baseHash: meeting.baseHash, entries, modified };
}

export async function appendConfirmedFeishuDelta(source: FeishuMeetingSource, invite: string | undefined,
  delta: FeishuMeetingDelta, signal: AbortSignal) {
  const response = await appendFeishuMeeting(source, invite, delta, signal);
  signal.throwIfAborted();
  const entries = checkedEntries(response?.delta, { id: delta.meetingId, baseHash: delta.baseHash });
  if (JSON.stringify(entries) !== JSON.stringify(delta.entries.map(parseEntry))) throw new Error(translate('飞书返回的记录与提交内容不同，请同步后核对。'));
}

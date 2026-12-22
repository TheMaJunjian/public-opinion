import { translate } from '../i18n/messages';
import type { MailMeetingAccess, MailMeetingIdentity } from '@gonglun/core';
import type { ExportData } from '../api/client';
import { emptyMeetingIdentity } from './meetingIdentity';

const api = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '') + '/mail';
export type MailAccountStatus = { enabled: boolean; connected: boolean; email?: string; domains: string[] };
export const mailSessionKey = 'gonglun:mail-session';
export const mailAccessChanged = 'gonglun:mail-access-changed';
export class MailRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export async function mailRequest<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(api + path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json', 'X-Gonglun-Mail': '1' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  const value = await response.json().catch(() => {
    signal?.throwIfAborted();
    throw new MailRequestError(translate('当前页面无法连接邮箱后端，请打开已启用邮箱功能的公论。'), response.status);
  });
  if (!response.ok) throw new MailRequestError(value.error || translate('无法连接邮箱讨论。'), response.status);
  return value as T;
}
let verifiedOnThisPage = false;
export async function readMailAccess(id: string, signal?: AbortSignal) {
  const access = await mailRequest<MailMeetingAccess>('/' + id + '/access', undefined, signal);
  if (access.state !== 'verify') verifiedOnThisPage = true;
  return access;
}
export function markMailSession() {
  verifiedOnThisPage = true;
  try {
    localStorage.setItem(mailSessionKey, crypto.randomUUID());
  } catch {
    /* The cookie also works without local storage. */
  }
  window.dispatchEvent(new Event(mailAccessChanged));
}
export async function logoutMail() {
  if (!verifiedOnThisPage && !localStorage.getItem(mailSessionKey)) return;
  await mailRequest('/logout', {});
  verifiedOnThisPage = false;
  localStorage.removeItem(mailSessionKey);
  window.dispatchEvent(new Event(mailAccessChanged));
}
export type MailMeetingSource = { kind: 'mail'; meetingId: string; speakerId: string };
export const mailArchiveId = (source: MailMeetingSource) =>
  'mail-meeting:' + source.meetingId + ':' + source.speakerId;
export function mailSourceFromArchiveId(id?: string): MailMeetingSource | undefined {
  const parts = /^mail-meeting:([a-f0-9-]{36}):(local:user:[a-f0-9-]{36})$/i.exec(id ?? '');
  if (parts) return { kind: 'mail', meetingId: parts[1], speakerId: parts[2] };
}
export async function mailMeetingStart(identity: MailMeetingIdentity): Promise<ExportData> {
  const meeting = await emptyMeetingIdentity(identity.meetingId);
  if (meeting.baseHash !== identity.baseHash) throw new Error(translate('邮箱会议起始内容不匹配。'));
  const exportedAt = new Date().toISOString();
  return {
    format: 'gonglun-view-3',
    formatVersion: 5,
    meeting,
    exportedAt,
    scope: { messageId: null, title: identity.title },
    users: [{ id: identity.speakerId, username: identity.speaker, createdAt: exportedAt }],
    viewerUsername: identity.speaker,
    messages: [],
    relations: [],
  };
}

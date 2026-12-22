import { translate } from '../i18n/messages';
export type FeishuMeetingSource = { kind: 'feishu'; baseToken: string; tableId: string };

const invitePrefix = 'gonglun:feishu-invite:';
const temporaryInvites = new Map<string, string>();
export const FEISHU_ACCESS_CHANGED = 'gonglun:feishu-access-changed';
export const FEISHU_ACCESS_DENIED = 'gonglun:feishu-access-denied';

export function feishuSourceFromIds(base: unknown, table: unknown): FeishuMeetingSource | undefined {
  if (typeof base !== 'string' || !/^[a-zA-Z0-9]{1,100}$/.test(base)
    || typeof table !== 'string' || !/^tbl[a-zA-Z0-9]{1,47}$/.test(table)) return;
  return { kind: 'feishu', baseToken: base, tableId: table };
}

export function feishuArchiveOrigin(source: FeishuMeetingSource) {
  return `feishu-table:${source.baseToken}:${source.tableId}`;
}

export function feishuAccountArchiveId(source: FeishuMeetingSource, identity: { speakerId: string; meetingId: string; baseHash: string }) {
  return [feishuArchiveOrigin(source), encodeURIComponent(identity.speakerId), identity.meetingId, identity.baseHash].join(':');
}

export function feishuSourceFromArchiveId(id: unknown) {
  if (typeof id !== 'string') return;
  const [provider, base, table, ...suffix] = id.split(':');
  if (provider === 'feishu-table' && suffix.length >= 2 && suffix.every(Boolean)) return feishuSourceFromIds(base, table);
}

export function isFeishuHostname(hostname: string): boolean {
  return /^(?:[a-z0-9-]+\.)*feishu\.cn$/i.test(hostname);
}

export function parseFeishuDocumentAddress(input: string): { source: FeishuMeetingSource; hostname: string } {
  const sources = new Map<string, { source: FeishuMeetingSource; hostname: string }>();
  for (const match of input.matchAll(/https?:\/\/[^\s<>"'\x60()[\]，。；、【】（）]+/gi)) {
    let url: URL;
    try { url = new URL(match[0].replace(/&amp;/g, '&')); } catch { continue; }
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !isFeishuHostname(url.hostname)) continue;
    const base = /^\/base\/([a-zA-Z0-9]+)\/?$/.exec(url.pathname)?.[1];
    const tables = [...new Set(url.searchParams.getAll('table'))];
    if (tables.length > 1) throw new Error(translate('链接包含多个数据表，请只选择一张表。'));
    const source = feishuSourceFromIds(base, tables[0]);
    if (source) sources.set(feishuArchiveOrigin(source), { source, hostname: url.hostname });
  }
  if (sources.size > 1) throw new Error(translate('检测到多个数据表，请每次选择一张表。'));
  const source = sources.values().next().value;
  if (!source) throw new Error(translate('请在飞书多维表格中打开具体数据表，复制地址栏中含 /base/ 和 table= 的链接。'));
  return source;
}

export function parseFeishuDocumentLink(input: string): FeishuMeetingSource {
  return parseFeishuDocumentAddress(input).source;
}

const invitePattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export function parseFeishuInvite(value: string | null | undefined) {
  const invite = value?.trim().toLowerCase() || undefined;
  if (invite && !invitePattern.test(invite)) throw new Error(translate('邀请码格式有误，请复制完整的邀请码或邀请链接。'));
  return invite;
}

export function getFeishuInvite(source: FeishuMeetingSource): string | undefined {
  const key = invitePrefix + feishuArchiveOrigin(source);
  try { return sessionStorage.getItem(key) || temporaryInvites.get(key); } catch { return temporaryInvites.get(key); }
}

export function setFeishuInvite(source: FeishuMeetingSource, invite?: string) {
  const normalized = parseFeishuInvite(invite);
  if (getFeishuInvite(source) === (normalized || undefined)) return;
  const key = invitePrefix + feishuArchiveOrigin(source);
  if (normalized) temporaryInvites.set(key, normalized); else temporaryInvites.delete(key);
  try {
    if (normalized) sessionStorage.setItem(key, normalized); else sessionStorage.removeItem(key);
  } catch { /* In-memory access lasts until the page closes. */ }
  window.dispatchEvent(new CustomEvent(FEISHU_ACCESS_CHANGED, { detail: source }));
}

export function clearFeishuInvites() {
  temporaryInvites.clear();
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(invitePrefix)) sessionStorage.removeItem(key);
  } catch { /* Tab storage is optional. */ }
  window.dispatchEvent(new Event(FEISHU_ACCESS_CHANGED));
}

export function feishuJoinLink(source: FeishuMeetingSource, invite?: string, documentHost?: string): string {
  const url = new URL(window.location.href);
  const search = new URLSearchParams({ base: source.baseToken, table: source.tableId });
  if (documentHost && isFeishuHostname(documentHost)) search.set('host', documentHost);
  const fragment = invite ? '#key=' + encodeURIComponent(invite) : '';
  if (import.meta.env.PROD || url.hash.startsWith('#/')) {
    url.search = '';
    url.hash = '/feishu?' + search + fragment;
  } else {
    url.pathname = '/feishu';
    url.search = search.toString();
    url.hash = fragment;
  }
  return url.href;
}

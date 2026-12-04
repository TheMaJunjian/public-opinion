import { feishuArchiveOrigin, isFeishuHostname, parseFeishuDocumentAddress, type FeishuMeetingSource } from './feishuMeetingSource';

const prefix = 'gonglun:feishu-document-host:';
const hosts = new Map<string, string>();

export function isFeishuDocumentAccessError(cause: unknown): boolean {
  return typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'FEISHU_DOCUMENT_ACCESS_REQUIRED';
}

export function rememberFeishuDocumentLink(input: string, source: FeishuMeetingSource): void {
  const document = parseFeishuDocumentAddress(input);
  if (document.source.baseToken !== source.baseToken || document.source.tableId !== source.tableId) return;
  rememberFeishuDocumentHost(source, document.hostname);
}

export function rememberFeishuDocumentHost(source: FeishuMeetingSource, hostname: unknown): void {
  if (typeof hostname !== 'string' || !isFeishuHostname(hostname)) return;
  const key = prefix + feishuArchiveOrigin(source);
  hosts.set(key, hostname);
  try { sessionStorage.setItem(key, hostname); } catch { /* Retain the host for the current page. */ }
}

export function feishuDocumentHost(source: FeishuMeetingSource): string | undefined {
  const key = prefix + feishuArchiveOrigin(source);
  let hostname = hosts.get(key);
  try { hostname ??= sessionStorage.getItem(key) ?? undefined; } catch { /* Storage can be disabled. */ }
  if (hostname && isFeishuHostname(hostname)) return hostname;
}

export function feishuDocumentAccessUrl(source: FeishuMeetingSource): string {
  const hostname = feishuDocumentHost(source);
  if (!hostname) return 'https://login.feishu.cn/suite/passport/page/login/';
  const url = new URL('https://' + hostname);
  url.pathname = '/base/' + encodeURIComponent(source.baseToken);
  url.searchParams.set('table', source.tableId);
  return url.href;
}

export function clearFeishuDocumentHosts() {
  hosts.clear();
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(prefix)) sessionStorage.removeItem(key);
  } catch { /* Storage can be disabled. */ }
}

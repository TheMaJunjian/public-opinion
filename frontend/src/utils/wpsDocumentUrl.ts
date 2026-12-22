import { translate } from '../i18n/messages';
export function wpsDocumentUrl(input: string): URL {
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw new Error(translate('请粘贴 WPS 多维表格的完整分享链接。')); }
  if (url.protocol !== 'https:' || !['365.kdocs.cn', 'kdocs.cn', 'www.kdocs.cn'].includes(url.hostname) ||
      url.port || url.username || url.password || !/^\/l\/[A-Za-z0-9]+\/?$/.test(url.pathname)) {
    throw new Error(translate('请提供 WPS 多维表格的 HTTPS 分享链接。'));
  }
  const host = url.hostname === 'kdocs.cn' ? 'www.kdocs.cn' : url.hostname;
  const normalized = new URL(url.pathname.replace(/\/$/, ''), 'https://' + host);
  if (url.searchParams.has('sheet')) normalized.searchParams.set('sheet', url.searchParams.get('sheet')!);
  if (url.searchParams.has('readonly')) normalized.searchParams.set('readonly', '');
  return normalized;
}

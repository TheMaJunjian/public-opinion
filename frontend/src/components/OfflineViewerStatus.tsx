import { useTranslation } from '../i18n/useTranslation';
import { useSyncExternalStore } from 'react';
import { getOfflineViewerState, retryOfflineViewer, subscribeOfflineViewer } from '../utils/offlineViewer';

export default function OfflineViewerStatus() {
  const t = useTranslation();
  const state = useSyncExternalStore(subscribeOfflineViewer, getOfflineViewerState);
  const message = {
    preparing: t('正在准备离线阅览，请先保持联网。'),
    ready: t('离线阅览已就绪。断网后仍可打开本站，阅览和保存本机文件。'),
    unavailable: t('当前浏览器无法保存离线界面；请使用支持离线缓存的浏览器访问 HTTPS 网站。'),
    failed: t('离线界面尚未准备完成，请联网后重试。'),
    preview: t('当前开发预览不提供离线缓存；正式版本会自动准备。'),
  }[state];
  if (state === 'preview') return null;
  const label = { preparing: t('正在准备离线阅览…'), ready: t('离线可用'), unavailable: t('离线不可用'), failed: t('离线未就绪') }[state];
  return <span role="status" title={message} style={{ fontSize: 11, color: 'var(--ink-94a3b8)' }}>
    {label}
    {state === 'failed' && <button type="button" onClick={() => { void retryOfflineViewer(); }} style={{ marginLeft: 8 }}>{t('重试准备')}</button>}
  </span>;
}

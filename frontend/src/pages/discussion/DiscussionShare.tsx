import { useTranslation } from '../../i18n/useTranslation';
import { useState } from 'react';
import { useHref } from 'react-router-dom';
import { discussionPath } from '../../utils/discussionRoutes';
import './discussion-share.css';

export function shareAddress(href: string, current: string) {
  const url = new URL(href, current);
  // In a hash build useHref can inherit the outer document's query string.
  // Only the fragment contains the discussion route there.
  if (url.hash) url.search = '';
  url.username = url.password = '';
  return url.href;
}

export function CopyPublicLink({ path, label }: { path: string; label: string }) {
  const url = shareAddress(useHref(path), window.location.href);
  return <Copy key={url} value={url} label={label} />;
}

function Copy({ value, invite, primary, label }: { value: string; invite?: boolean; primary?: boolean; label?: string }) {
  const t = useTranslation();
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [show, setShow] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setState('copied'); }
    catch { setState('manual'); setShow(true); }
  }
  return <div className="reader-share" data-expanded={show}>
    <button className={primary ? 'reader-primary' : 'reader-quiet'} type="button" onClick={() => void copy()}
      title={invite ? t('复制公开标题和链接') : undefined} aria-live="polite">
      {invite ? state === 'copied' ? t('邀请已复制') : t('复制邀请') : state === 'copied' ? t('链接已复制') : label ?? t('复制分享链接')}
    </button>
    {(primary || show) && <button type="button" className="reader-quiet" aria-expanded={show}
      onClick={() => setShow(!show)}>{show ? t('收起') : t('预览邀请')}</button>}
    {show && <label>
      {state === 'manual' ? invite ? t('手动复制邀请') : t('复制此链接') : t('邀请内容')}
      <textarea readOnly rows={invite ? 4 : 2} value={value} onFocus={event => event.target.select()} />
    </label>}
  </div>;
}

export default function DiscussionShare({ id, title, primary }: { id: string; title?: string; primary?: boolean }) {
  const t = useTranslation();
  const url = shareAddress(useHref(discussionPath(id)), window.location.href);
  return <>
    {!primary && <Copy value={url} />}
    {title && <Copy key={title} primary={primary} invite value={t('邀请你一起讨论「{0}」\n{1}', title, url)} />}
  </>;
}

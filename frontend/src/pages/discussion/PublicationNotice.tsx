import { publicationText, type PublicationReceipt } from './participation';
import { useTranslation } from '../../i18n/useTranslation';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { pendingDiscussion, type CommandEnvelope } from '../../api/commandBatch';
import { discussionPath, draftPath } from '../../utils/discussionRoutes';
import { publicationTarget, recoverPublication, reportLateResult, useLateResult, type LateResult } from './draftStorage';

function CheckReceipt({ owner, pending, current, feed, recent }: {
  owner: string; pending: CommandEnvelope; current?: string; feed?: boolean; recent: boolean | 'blocked';
}) {
  const t = useTranslation();
  const { target, invitationId } = publicationTarget(pending);
  const here = !feed && current === target;
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (here && recent || recent === 'blocked') {
      button.current?.focus({ preventScroll: true });
      button.current?.parentElement?.scrollIntoView?.({ block: 'center' });
    }
  }, [here, recent, pending]);
  const [state, setState] = useState<'ready' | 'checking' | 'missing' | 'offline' | 'confirm' | 'stopping' | 'uncertain'>('ready');
  const busy = state === 'checking' || state === 'stopping';
  async function check(stop = false) {
    if (busy) return;
    setState(stop ? 'stopping' : 'checking');
    try {
      const outcome = stop ? await api.stopDiscussion(owner, pending) : await api.verifyDiscussion(owner, pending);
      if (outcome === 'stopped') reportLateResult({ owner, stopped: true });
      else if (outcome === 'confirmed') reportLateResult({ ...recoverPublication(owner, pending), verified: true });
      else setState(stop ? 'uncertain' : 'missing');
    } catch { setState(stop ? 'uncertain' : 'offline'); }
  }
  if (state === 'confirm' || state === 'stopping') return <div className="reader-row reader-correction">
    <span role="status">{t('停止上次发送？尚未发布的请求将被拦下，草稿保留。如果已经发布，只显示回执，无法撤回。')}</span>
    <button type="button" autoFocus disabled={busy} onClick={() => setState('missing')}>{t('继续等待')}</button>
    <button type="button" className="reader-primary" disabled={busy} onClick={() => void check(true)}>
      {busy ? t('正在停止…') : t('确认停止')}
    </button>
  </div>;
  return <div className="reader-row reader-correction">
    <span role="status">{state === 'offline' ? t('未能连接，请稍后再核对。') :
      state === 'uncertain' ? t('停止结果尚未确认。请检查网络和登录状态，再次核对。') :
      state === 'missing' ? t('暂时查不到回执。可按原内容重新预览并确认。想改稿或不再发布，可停止这次发送。') :
      recent === 'blocked' ? t('这次操作未发送。请先核对上次发布，核对不重发、不扣点。') :
        t('上次发布尚未确认。核对只查记录，不重发、不扣点。')}</span>
    {!here && !invitationId && <Link to={draftPath(target)} state={{ fromFeed: !!feed, fromDiscussion: !feed }}>
      {target ? t('回到原讨论') : t('查看原草稿')}</Link>}
    {state === 'missing' && <button type="button" className="reader-quiet" onClick={() => setState('confirm')}>{t('停止这次发送')}</button>}
    <button ref={button} type="button" className="reader-primary" disabled={busy} onClick={() => void check()}>
      {busy ? t('正在核对…') : t('核对上次发布')}
    </button>
  </div>;
}

/** Keep the current reading position when a previous editor finishes. Only
 * the matching discussion should reload its replies and totals. */
export default function PublicationNotice({ owner, current, feed, onSent }: {
  owner: string; current?: string; feed?: boolean; onSent?: (id: string, receipt: PublicationReceipt) => void;
}) {
  const t = useTranslation();
  const [result, setResult] = useState<LateResult>();
  const [pending, setPending] = useState<CommandEnvelope>();
  const [recent, setRecent] = useState<boolean | 'blocked'>(false);
  useLayoutEffect(() => {
    const read = (event?: Event) => {
      const detail = (event as CustomEvent<{ owner: string; blocked: boolean }> | undefined)?.detail;
      if (detail && detail.owner !== owner) return;
      if (event) setResult(undefined);
      setRecent(detail?.blocked ? 'blocked' : !!event);
      setPending(pendingDiscussion(owner));
    };
    read();
    window.addEventListener('gonglun:discussion-batch', read);
    return () => window.removeEventListener('gonglun:discussion-batch', read);
  }, [owner]);
  useLateResult(next => {
    if (next.owner !== owner) return;
    setPending(pendingDiscussion(owner));
    if (next.receipt && next.id === current && onSent) {
      // A manual check lives above the original. Keep its answer there too.
      setResult(next.verified ? next : undefined);
      onSent(next.id, next.verified ? '' : next.receipt);
    } else setResult(next);
  });
  if (pending) return <CheckReceipt key={pending.requestId} owner={owner} pending={pending} current={current}
    feed={feed} recent={recent} />;
  if (!result || result.owner !== owner) return null;
  const dismiss = () => setResult(undefined);
  return <div className={'reader-row ' + (result.receipt || result.stopped ? 'reader-success' : 'reader-correction')}>
    <span role="status">{result.stopped ? t('上次发送已停止，没有发布或扣点。可以继续编辑。') :
      result.receipt ? publicationText(result.receipt) : t('上次发布结果未确认，请先核对是否已发布，避免重复扣点。')}</span>
    {result.invitationId && <Link to={'/invitations/' + encodeURIComponent(result.invitationId)} onClick={dismiss}>{t('查看邀答详情')}</Link>}
    {!result.invitationId && result.id && (!result.receipt || result.id !== current) && <Link to={discussionPath(result.id)} state={{ fromFeed: !!feed, fromDiscussion: !feed }}
      onClick={dismiss}>{result.receipt ? t('查看已发布的讨论') : t('核对原讨论')}</Link>}
    <button type="button" className="reader-quiet" onClick={dismiss} aria-label={t('关闭发布提示')}>{t('关闭')}</button>
  </div>;
}

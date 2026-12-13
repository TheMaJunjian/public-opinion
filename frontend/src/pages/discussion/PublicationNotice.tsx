import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { pendingDiscussion, type CommandEnvelope } from '../../api/commandBatch';
import { discussionPath, draftPath } from '../../utils/discussionRoutes';
import { publicationTarget, recoverPublication, reportLateResult, useLateResult, type LateResult } from './draftStorage';

function CheckReceipt({ owner, pending, current, feed, recent }: {
  owner: string; pending: CommandEnvelope; current?: string; feed?: boolean; recent: boolean;
}) {
  const { target } = publicationTarget(pending);
  const here = !feed && current === target;
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (here && recent) {
      button.current?.focus({ preventScroll: true });
      button.current?.parentElement?.scrollIntoView?.({ block: 'center' });
    }
  }, [here, recent]);
  const [state, setState] = useState<'ready' | 'checking' | 'missing' | 'offline'>('ready');
  async function check() {
    setState('checking');
    try {
      if (!await api.verifyDiscussion(owner, pending)) { setState('missing'); return; }
      reportLateResult({ ...recoverPublication(owner, pending), verified: true });
    } catch { setState('offline'); }
  }
  return <div className="reader-row reader-correction">
    <span role="status">{state === 'offline' ? '未能连接，请稍后再核对。' :
      state === 'missing' ? '暂时查不到回执。可稍后再查，或按原内容重新预览并确认。' :
        '上次发布尚未确认。核对只查记录，不重发、不扣点。'}</span>
    {!here && <Link to={draftPath(target)} state={{ fromFeed: !!feed, fromDiscussion: !feed }}>
      {target ? '回到原讨论' : '查看原草稿'}</Link>}
    <button ref={button} type="button" className="reader-primary" disabled={state === 'checking'} onClick={() => void check()}>
      {state === 'checking' ? '正在核对…' : '核对上次发布'}
    </button>
  </div>;
}

/** Keep the current reading position when a previous editor finishes. Only
 * the matching discussion should reload its replies and totals. */
export default function PublicationNotice({ owner, current, feed, onSent }: {
  owner: string; current?: string; feed?: boolean; onSent?: (id: string, receipt: string) => void;
}) {
  const [result, setResult] = useState<LateResult>();
  const [pending, setPending] = useState<CommandEnvelope>();
  const [recent, setRecent] = useState(false);
  useLayoutEffect(() => {
    const read = (event?: Event) => { setRecent(!!event); setPending(pendingDiscussion(owner)); };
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
  return <div className={'reader-row ' + (result.receipt ? 'reader-success' : 'reader-correction')}>
    <span role="status">{result.receipt ?? '上次发布结果未确认，请先核对是否已发布，避免重复扣点。'}</span>
    {result.id && (!result.receipt || result.id !== current) && <Link to={discussionPath(result.id)} state={{ fromFeed: !!feed, fromDiscussion: !feed }}
      onClick={dismiss}>{result.receipt ? '查看已发布的讨论' : '核对原讨论'}</Link>}
    <button type="button" className="reader-quiet" onClick={dismiss} aria-label="关闭发布提示">关闭</button>
  </div>;
}

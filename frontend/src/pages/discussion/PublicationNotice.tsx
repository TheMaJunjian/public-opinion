import { useState } from 'react';
import { Link } from 'react-router-dom';
import { discussionPath } from '../../utils/discussionRoutes';
import { useLateResult, type LateResult } from './draftStorage';

/** Keep the current reading position when a previous editor finishes. Only
 * the matching discussion should reload its replies and totals. */
export default function PublicationNotice({ owner, current, feed, onSent }: {
  owner: string; current?: string; feed?: boolean; onSent?: (id: string, receipt: string) => void;
}) {
  const [result, setResult] = useState<LateResult>();
  useLateResult(next => {
    if (next.owner !== owner) return;
    if (next.receipt && next.id === current && onSent) {
      setResult(undefined);
      onSent(next.id, next.receipt);
    } else setResult(next);
  });
  if (!result || result.owner !== owner) return null;
  const dismiss = () => setResult(undefined);
  return <div className={'reader-row ' + (result.receipt ? 'reader-success' : 'reader-correction')}>
    <span role="status">{result.receipt ?? '上次发布结果未确认，请先核对是否已发布，避免重复扣点。'}</span>
    {result.id && <Link to={discussionPath(result.id)} state={{ fromFeed: !!feed, fromDiscussion: !feed }}
      onClick={dismiss}>{result.receipt ? '查看已发布的讨论' : '核对原讨论'}</Link>}
    <button type="button" className="reader-quiet" onClick={dismiss} aria-label="关闭发布提示">关闭</button>
  </div>;
}

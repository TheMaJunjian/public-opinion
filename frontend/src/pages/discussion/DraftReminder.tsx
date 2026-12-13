import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useReaderPoints } from '../../components/readerPoints';
import { draftPath } from '../../utils/discussionRoutes';
import { stopReminder, useDraftReminder } from './draftStorage';
import { waitText } from './participation';

export default function DraftReminder({ owner, feed = false }: { owner: string; feed?: boolean }) {
  const reminder = useDraftReminder(owner);
  const snapshot = useReaderPoints(reminder ? owner : undefined);
  const [error, setError] = useState(false);
  if (!reminder) return null;
  const { id, total } = reminder;
  const available = snapshot?.failed ? null : snapshot?.available;
  const missing = available == null ? null : Math.max(0, total - available);
  const eta = missing && waitText(missing, snapshot?.timer ?? null);
  return <aside className="reader-reminder" aria-label="草稿点数提醒" data-ready={missing === 0}>
    <div>
      <strong role="status">{missing === 0 ? `已达到预估的 ${total} 点` : `草稿预计需 ${total} 点`}</strong>
      <p>{missing == null ? snapshot?.failed ? '余额暂未同步' : '正在读取余额' : missing === 0 ?
        '返回核对后再发布' : <>还差 {missing} 点{eta ? ' · ' + eta : ''}</>}</p>
      {available != null && <progress aria-label="已攒到的草稿点数" value={Math.min(total, Math.max(0, available))} max={total} />}
      {error && <p role="alert">无法关闭提醒</p>}
    </div>
    <Link to={draftPath(id)} state={{ fromFeed: feed, fromDiscussion: !feed, resumeDraft: true }}>返回草稿</Link>
    <button type="button" title="关闭提醒，保留草稿" aria-label="关闭点数提醒"
      onClick={() => { if (!stopReminder(owner, id)) setError(true); }}>×</button>
  </aside>;
}

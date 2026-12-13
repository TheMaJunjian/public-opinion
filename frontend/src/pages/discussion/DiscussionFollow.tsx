import { useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { DiscussionFollowState, FeedPreview } from '@gonglun/core';
import { useAuth } from '../../context/AuthContext';
import { discussionSignInPath } from '../../utils/discussionRoutes';
import { changeFollow } from './participation';
import ReaderPrice from './ReaderPrice';
import { useParticipationQuote } from './useParticipationQuote';

interface Props {
  target: FeedPreview;
  state?: DiscussionFollowState;
  refresh: () => void;
  children: ReactNode;
}

export default function DiscussionFollow({ target, state, refresh, children }: Props) {
  const { user } = useAuth();
  const location = useLocation();
  const [offer, setOffer] = useState<DiscussionFollowState>();
  const [sending, setSending] = useState(false);
  const [success, setSuccess] = useState<'follow' | 'unfollow'>();
  const [failure, setFailure] = useState('');
  const locked = useRef(false);
  const current = state ?? 'none';
  const open = offer !== undefined && offer === current;
  const quote = useParticipationQuote(open, user?.id, 'follow');
  const { rules, cost, missing } = quote;
  const following = current !== 'none';
  const label = following ? '取消关注' : '关注';
  function toggle() {
    if (locked.current) return;
    setSuccess(undefined); setFailure(''); setOffer(open ? undefined : current);
  }
  async function confirm() {
    if (!open || locked.current || !user || !state || !rules || missing !== 0) return;
    locked.current = true; setSending(true); setFailure('');
    try {
      await changeFollow(user.id, target, state, rules);
      setSuccess(following ? 'unfollow' : 'follow');
      setOffer(undefined);
      refresh();
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'RULES_CHANGED') quote.reload();
      if (code === 'FOLLOW_CHANGED' || code === 'DISCUSSION_CHANGED') {
        setOffer(undefined);
        refresh();
      }
      setFailure(error instanceof Error ? error.message : '操作未确认，请先刷新讨论核对关注状态。');
    } finally { locked.current = false; setSending(false); }
  }
  return <>
    <div className="reader-row reader-original-links">
      {(!user || state) && <button type="button" className="reader-follow" onClick={toggle}
        aria-expanded={open} disabled={sending} data-following={following}>
        {current === 'inherited' ? '随上级关注' : following ? '已关注' : '关注讨论'}
      </button>}
      {children}
    </div>
    {open && <section className="reader-follow-confirm" aria-label={`确认${label}`}>
      <strong>{label}这条讨论？</strong>
      {current === 'inherited' && <p>你已通过上级关注这条讨论。单独取消后，上级仍会保留关注。</p>}
      <p>{following
        ? '将公开发布取消关注标注，向原文的价值反方投入 1 点。之前的投入不会退回。'
        : '将公开发布关注标注，向原文的价值正方投入 1 点。之后可在首页「关注」查看近期回应。'}</p>
      <p className="reader-note">不计入原文的支持或反对。{!following && '以后取消关注也需要贡献点。'}</p>
      <ReaderPrice quote={quote} label={label} />
      <div className="reader-submit">
        <button type="button" disabled={sending} className="reader-quiet" onClick={toggle}>返回讨论</button>
        {user ? <button type="button" disabled={!rules || missing !== 0 || sending} className="reader-primary"
          onClick={() => void confirm()}>{sending ? '正在提交…' : `确认${label}${cost ? ` · ${cost.total} 点` : ''}`}</button>
          : <Link className="reader-primary" to="/login" state={{ returnTo: discussionSignInPath(location) }}>登录后关注</Link>}
      </div>
    </section>}
    {success && <p role="status" className="reader-success">{success === 'follow' ? '已关注。' : '已取消关注。'}
      <Link to="/?feed=following">查看关注列表</Link></p>}
    {failure && <p role="alert">{failure}</p>}
  </>;
}

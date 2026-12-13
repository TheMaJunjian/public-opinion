import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { participationCost, type DiscussionFollowState, type DiscussionPage, type FeedPreview } from '@gonglun/core';
import { api } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { discussionSignInPath } from '../../utils/discussionRoutes';
import { changeFollow } from './participation';
import { useLateResult } from './draftStorage';
import ReaderPrice from './ReaderPrice';
import { useParticipationQuote } from './useParticipationQuote';
import { useResumePanel } from './useResumePanel';

interface Props {
  target: FeedPreview;
  terms?: DiscussionPage['terms'];
  state?: DiscussionFollowState;
  reduction?: DiscussionPage['feedReduction'];
  refresh: () => void;
  children: ReactNode;
}

function RestoreVisibility({ target, reduction, refresh }: Pick<Props, 'target' | 'reduction' | 'refresh'>) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function restore() {
    if (saving) return;
    setSaving(true); setError('');
    try {
      await api.setFeedHidden(target.id, false);
      window.dispatchEvent(new Event('gonglun:feed-preferences'));
      refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '恢复展示失败，请重试');
    } finally { setSaving(false); }
  }
  return <div className="reader-correction">
    {reduction === 'self' ? <>你曾减少这条讨论的展示。关注后也会沿用这项偏好。
      <button className="reader-quiet" type="button" disabled={saving} onClick={() => void restore()}>免费恢复展示</button>
    </> : <>上文或所属分类已被减少展示，这条讨论也可能不会出现在首页。
      <Link to="/?feed=following&reduced=1">管理已减少的讨论</Link></>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

export default function DiscussionFollow({ target, terms, state, reduction, refresh, children }: Props) {
  const { user } = useAuth();
  const priceId = useId();
  const location = useLocation();
  // A guest's request may open a new quote after sign-in, never a cancellation.
  const [offer, setOffer] = useState<DiscussionFollowState | undefined>(() => {
    const params = new URLSearchParams(location.search);
    return user && state === 'none' && params.get('resume') === '1' && params.get('intent') === 'follow' ? 'none' : undefined;
  });
  const [sending, setSending] = useState(false);
  const [success, setSuccess] = useState<'follow' | 'unfollow'>();
  const [failure, setFailure] = useState('');
  const locked = useRef(false);
  const current = state ?? 'none';
  const open = offer !== undefined && offer === current;
  const panel = useResumePanel(open);
  const quote = useParticipationQuote(open, user?.id, 'follow', terms);
  const { rules, cost, missing, prices } = quote;
  const following = current !== 'none';
  const label = following ? '取消关注' : '关注';
  const title = current === 'inherited' ? '随上级关注' : following ? '已关注' : '关注讨论';
  useLateResult(result => {
    if ((result.stopped || result.verified) && result.owner === user?.id) { setOffer(undefined); setFailure(''); }
  });
  useEffect(() => {
    // Don't reopen an old quote if another tab follows and later unfollows.
    setOffer(previous => previous === current ? previous : undefined);
    setSuccess(previous => previous && (previous === 'follow') === following ? previous : undefined);
  }, [current, following]);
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
      if ((error as { unknownOutcome?: boolean }).unknownOutcome) { setOffer(undefined); return; }
      const code = (error as { code?: string }).code;
      if (code === 'PENDING_DISCUSSION') { setOffer(undefined); return; }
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
      {(!user || state) && <button type="button" className="reader-follow" onClick={toggle} aria-label={title}
        aria-describedby={prices ? priceId : undefined}
        aria-expanded={open} disabled={sending} data-following={following}>
        {title}{prices && <small id={priceId}>{following && '取消需 '}{participationCost('follow', false, 1, prices).total} 点</small>}
      </button>}
      {children}
    </div>
    {user && reduction && <RestoreVisibility target={target} reduction={reduction} refresh={refresh} />}
    {open && <section className="reader-follow-confirm" ref={panel} aria-label={`确认${label}`}>
      <strong>{label}这条讨论？</strong>
      {current === 'inherited' && <p>你已通过上级关注这条讨论。单独取消后，上级仍会保留关注。</p>}
      <p>{following
        ? '将公开发布取消关注标注，向原文的价值反方投入 1 点。之前的投入不会退回。'
        : <>将公开发布关注标注，向原文的价值正方投入 1 点。{reduction
          ? '恢复展示后，可在首页「关注」查看近期回应。' : '之后可在首页「关注」查看近期回应。'}</>}</p>
      <p className="reader-note">不计入原文的支持或反对。{!following && '以后取消关注也需要贡献点。'}</p>
      <ReaderPrice quote={quote} label={label} />
      <div className="reader-submit">
        <button type="button" disabled={sending} className="reader-quiet" onClick={toggle}>返回讨论</button>
        {user ? <button type="button" disabled={!rules || missing !== 0 || sending} className="reader-primary"
          onClick={() => void confirm()}>{sending ? '正在提交…' : `确认${label}${cost ? ` · ${cost.total} 点` : ''}`}</button>
          : <Link className="reader-primary" to="/login" state={{ returnTo: discussionSignInPath(location, 'follow') }}>登录后关注</Link>}
      </div>
    </section>}
    {success && <p role="status" className="reader-success">{success === 'follow' ? '已关注。' : '已取消关注。'}
      <Link to="/?feed=following">查看关注列表</Link></p>}
    {failure && <p role="alert">{failure}</p>}
  </>;
}

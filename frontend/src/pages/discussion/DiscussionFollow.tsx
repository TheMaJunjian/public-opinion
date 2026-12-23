import { useErrorNotice, useTranslation } from '../../i18n/useTranslation';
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
  const t = useTranslation();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useErrorNotice();
  async function restore() {
    if (saving) return;
    setSaving(true); setError('');
    try {
      await api.setFeedHidden(target.id, false);
      window.dispatchEvent(new Event('gonglun:feed-preferences'));
      refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure : '恢复展示失败，请重试');
    } finally { setSaving(false); }
  }
  return <div className="reader-correction">
    {reduction === 'self' ? <>{t('你曾减少这条讨论的展示。关注后也会沿用这项偏好。')}<button className="reader-quiet" type="button" disabled={saving} onClick={() => void restore()}>{t('免费恢复展示')}</button>
    </> : <>{t('上文或所属分类已被减少展示，这条讨论也可能不会出现在首页。')}<Link to="/?feed=following&reduced=1">{t('管理已减少的讨论')}</Link></>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

export default function DiscussionFollow({ target, terms, state, reduction, refresh, children }: Props) {
  const t = useTranslation();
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
  const action = following ? '取消关注' : '关注';
  const label = t(action);
  const title = current === 'inherited' ? t('随上级关注') : following ? t('已关注') : t('关注讨论');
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
      setFailure(error instanceof Error ? error.message : t('操作未确认，请先刷新讨论核对关注状态。'));
    } finally { locked.current = false; setSending(false); }
  }
  return <>
    <div className="reader-row reader-original-links">
      {(!user || state) && <button type="button" className="reader-follow" onClick={toggle} aria-label={title}
        aria-describedby={prices ? priceId : undefined}
        aria-expanded={open} disabled={sending} data-following={following}>
        {title}{prices && <small id={priceId}>{following && t('取消需 ')}{t('{0} 点', participationCost('follow', false, 1, prices).total)}</small>}
      </button>}
      {children}
    </div>
    {user && reduction && <RestoreVisibility target={target} reduction={reduction} refresh={refresh} />}
    {open && <section className="reader-follow-confirm" ref={panel} aria-label={t('确认{0}', label)}>
      <strong>{t('{0}这条讨论？', label)}</strong>
      {current === 'inherited' && <p>{t('你已通过上级关注这条讨论。单独取消后，上级仍会保留关注。')}</p>}
      <p>{following
        ? t('将公开发布取消关注标注，向原文的价值反方投入 1 点。之前的投入不会退回。')
        : <>{t('将公开发布关注标注，向原文的价值正方投入 1 点。{0}', reduction
          ? t('恢复展示后，可在首页「关注」查看近期回应。') : t('之后可在首页「关注」查看近期回应。'))}</>}</p>
      <p className="reader-note">{t('不计入原文的支持或反对。')}{!following && t('以后取消关注也需要贡献点。')}</p>
      <ReaderPrice quote={quote} label={action} />
      <div className="reader-submit">
        <button type="button" disabled={sending} className="reader-quiet" onClick={toggle}>{t('返回讨论')}</button>
        {user ? <button type="button" disabled={!rules || missing !== 0 || sending} className="reader-primary"
          onClick={() => void confirm()}>{sending ? t('正在提交…') : t('确认{0}{1}', label, cost ? t(' · {0} 点', cost.total) : '')}</button>
          : <Link className="reader-primary" to="/login" state={{ returnTo: discussionSignInPath(location, 'follow') }}>{t('登录后关注')}</Link>}
      </div>
    </section>}
    {success && <p role="status" className="reader-success">{success === 'follow' ? t('已关注。') : t('已取消关注。')}
      <Link to="/?feed=following">{t('查看关注列表')}</Link></p>}
    {failure && <p role="alert">{failure}</p>}
  </>;
}

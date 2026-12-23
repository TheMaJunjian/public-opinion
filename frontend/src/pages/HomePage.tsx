import { getLocale } from '../i18n/messages';
import { sourceLocale } from '../i18n/locales';
import { useTranslation } from '../i18n/useTranslation';
import { lazy, Suspense, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { PageLoadingPrompt } from '../components/WorkbenchStartup';
import AboutLink from '../components/AboutLink';
import { ABOUT_HOME_STATE_KEY } from '../utils/aboutNavigation';
import { discussionPath, sharedMessageId } from '../utils/discussionRoutes';
const FeedPage = lazy(() => import('./FeedPage'));
const DiscussionSearchPage = lazy(() => import('./DiscussionSearchPage'));

/** Online participation and the document chooser have independent entry points. */
export default function HomePage() {
  const t = useTranslation();
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const explicitHome = location.state?.[ABOUT_HOME_STATE_KEY] === true;
  const messageLink = location.pathname === '/' && new URLSearchParams(location.search).has('msg');
  const returnTo = messageLink ? `/messages${location.search}` : `${location.pathname}${location.search}`;
  const shared = sharedMessageId(location);
  useEffect(() => {
    if (!loading && !explicitHome && messageLink && (user || shared))
      navigate(user ? `/messages${location.search}` : discussionPath(shared!), { replace: true });
  }, [user, loading, navigate, explicitHome, messageLink, location.search, shared]);
  if (!explicitHome && location.pathname === '/' && window.location.protocol !== 'file:') {
    if (loading || messageLink && (user || shared)) return <PageLoadingPrompt />;
    if (!messageLink && new URLSearchParams(location.search).get('search') === '1')
      return <Suspense fallback={<p role="status">{t('正在打开搜索…')}</p>}><DiscussionSearchPage key={user?.id ?? 'guest'} /></Suspense>;
    if (!messageLink) return <Suspense fallback={<p role="status">{t('正在打开讨论首页…')}</p>}><FeedPage key={user?.id ?? 'guest'} guest={!user} owner={user?.id} /></Suspense>;
  }
  return <section aria-label={t('公论')} className="home-page" style={{ width: '100%', maxWidth: 680, boxSizing: 'border-box', margin: '64px auto', padding: 32, color: 'var(--text-primary)' }}>
    <div className="home-background-motto" aria-hidden="true">
      {[t('大道唯争'), t('百无禁忌')].map(motto => <svg key={motto} viewBox="0 0 100 400" focusable="false">
        {getLocale() !== sourceLocale ? <text transform="translate(34 200) rotate(90)" style={{ fontSize: 44 }} textLength="382" lengthAdjust="spacingAndGlyphs">{motto}</text>
          : [...motto].map((character, index) => <text key={character} x="50" y={88 + index * 100} textLength="96" lengthAdjust="spacingAndGlyphs">{character}</text>)}
      </svg>)}
    </div>
    <h1 style={{ fontSize: 30, fontWeight: 700, marginBottom: 12 }}>{t('公论')}</h1>
    <p style={{ fontSize: 18, lineHeight: 1.8, marginBottom: 12 }}>{t('一切记录在案，是非自有公论')}</p>
    <p style={{ lineHeight: 1.8, color: 'var(--text-secondary)' }}>{t('公论是讨论、投票和线上文字开会的工具。')}</p>
    <p style={{ lineHeight: 1.8, marginTop: 12 }}>{t('围绕一条提议查阅依据、回应分歧，留下可追溯的讨论记录。投票与结算反映参与者的判断。')}</p>
    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 20, marginTop: 24 }}>
      <Link to={user ? returnTo : '/login'} state={{ returnTo }} className="home-primary-action">{user ? t('进入讨论首页') : t('登录公论')}</Link>
      {!user && <Link to="/register" state={{ returnTo }} style={{ fontSize: 14, color: 'var(--ink-94a3b8)' }}>{t('注册账号')}</Link>}
      <button type="button" onClick={() => window.dispatchEvent(new Event('open-export-viewer'))}
        className="home-primary-action">{t('打开讨论或文件')}</button>
      <AboutLink style={{ fontSize: 14, color: 'var(--ink-94a3b8)' }}>{t('了解公论')}</AboutLink>
    </div>
  </section>;
}

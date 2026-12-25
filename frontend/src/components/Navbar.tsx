import LanguageSwitcher from './LanguageSwitcher';
import { useTranslation } from '../i18n/useTranslation';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { Z_INDEX } from '../constants/zIndex';
import ThemeSwitcher from '../theme/ThemeSwitcher';
import PointsBadge from './PointsBadge';
import NotificationBell from './NotificationBell';
import AboutLink from './AboutLink';
import { useInterfaceZoom } from '../context/InterfaceZoomContext';
import { discussionSignInPath } from '../utils/discussionRoutes';
import { readerGraphOrigin } from '../context/ReaderGraphContext';
import { cloudViewerProvider, useCloudViewer, requestCloudMeetingLogout, tabCloudMeetingId } from '../utils/cloudMeetingAccount';
import '../theme/compact-navbar.css';
const ReviewQueueModal = lazy(() => import('./ReviewQueueModal'));

interface NavbarProps {
  embedded?: {left:React.ReactNode;right:React.ReactNode};
  onOpenViewer?: () => void;
  onOpenTutorial?: () => void;
  onOpenWelfare?: () => void;
  onOpenGuide?: () => void;
  guideEnabled?: boolean;
}

/** 顶部导航栏：展示系统名称"公论"与登录/注销入口 */
export default function Navbar({ embedded, onOpenViewer, onOpenTutorial, onOpenWelfare, onOpenGuide, guideEnabled = false }: NavbarProps) {
  const t = useTranslation();
  const interfaceZoom = useInterfaceZoom();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const reading = ['/', '/discussion', '/login', '/register'].includes(location.pathname) ||
    /^\/(users|invitations)(\/|$)/.test(location.pathname) || !!readerGraphOrigin(location, user?.id);
  const cloudSource = useCloudViewer(location.state);
  const cloudViewer = location.pathname === '/viewer' && cloudSource;
  const authState = { returnTo: discussionSignInPath(location) };
  const navRef = useRef<HTMLElement>(null);
  const moreRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event) => {
      const more = moreRef.current;
      if (more?.open && event.target instanceof Node && !more.contains(event.target)) more.open = false;
    };
    if (moreRef.current) moreRef.current.open = false;
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, [location.key]);
  const leftControlsRef = useRef<HTMLDivElement>(null);
  const rightControlsRef = useRef<HTMLDivElement>(null);
  const [rightControlsRightOffset, setRightControlsRightOffset] = useState(16);
  const [reviewsOpen,setReviewsOpen]=useState(false);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;

    const updateLayout = () => {
      const leftControls = leftControlsRef.current;
      const rightControls = rightControlsRef.current;
      if (!leftControls || !rightControls) return;

      const leftRect = leftControls.getBoundingClientRect();
      const rightRect = rightControls.getBoundingClientRect();
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      // Preserve the navbar's outer padding even when the workbench is wider
      // than the viewport. CSS sticky accounts for the native scrollbar.
      const nextRightOffset = Math.min(16, (viewportWidth - leftRect.right - rightRect.width) / interfaceZoom - 16);
      setRightControlsRightOffset(current => current === nextRightOffset ? current : nextRightOffset);
    };

    updateLayout();
    const observer = new ResizeObserver(updateLayout);
    observer.observe(nav);
    if (leftControlsRef.current) observer.observe(leftControlsRef.current);
    if (rightControlsRef.current) observer.observe(rightControlsRef.current);
    observer.observe(document.documentElement);
    window.addEventListener('resize', updateLayout);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateLayout);
    };
  }, [interfaceZoom]);

  async function handleLogout() {
    if (cloudViewer || tabCloudMeetingId()) {
      requestCloudMeetingLogout(true);
      return;
    }
    try {
      await logout();
    } finally {
      navigate('/login', { replace: true });
    }
  }

  return (
    <nav ref={navRef} data-reading={reading || undefined} className="app-navbar relative bg-[color:var(--surface-4338ca)] text-[color:var(--ink-fff-2)] pl-6 pr-4 py-3 flex items-center shadow-md">
      <div ref={leftControlsRef} className="app-navbar-primary relative flex shrink-0 items-center gap-4">
        <Link to="/" className="flex flex-col leading-tight hover:opacity-90 transition-opacity">
          <span className="text-xl font-bold tracking-widest">{t('公论')}</span>
          <span className="text-xs text-[color:var(--ink-a5b4fc-3)] tracking-wide">{t('一切记录在案，是非自有公论')}</span>
        </Link>
        {user && <Link to="/" aria-current={location.pathname === '/' ? 'page' : undefined} className="text-sm font-medium hover:opacity-80">{t('首页')}</Link>}
        {user && reading && <Link to="/invitations" className="text-sm font-medium hover:opacity-80">{t('邀答')}</Link>}
        {embedded ? embedded.left : <><AboutLink className="text-[color:var(--ink-c7d2fe)] hover:text-[color:var(--ink-fff-2)] text-sm font-medium transition-colors">{t('介绍')}</AboutLink>
        {!reading && <><button
          type="button"
          data-guide-button="true"
          onClick={guideEnabled ? onOpenGuide : undefined}
          disabled={!guideEnabled}
          aria-disabled={!guideEnabled}
          className={`ml-8 text-sm font-medium transition-colors ${guideEnabled ? 'text-[color:var(--ink-fde68a-2)] hover:text-[color:var(--ink-fff-2)]' : 'cursor-not-allowed text-[color:color-mix(in_srgb,var(--ink-a5b4fc-3)_50%,transparent)]'}`}
          title={t('开始入门引导')}
        >{t('引导')}</button>
        <button
          onClick={onOpenTutorial}
          className="text-[color:var(--ink-c7d2fe)] hover:text-[color:var(--ink-fff-2)] text-sm font-medium transition-colors"
          title={t('打开教程')}
        >{t('教程')}</button>
        <button
          type="button"
          onClick={onOpenWelfare}
          className="text-[color:var(--ink-c7d2fe)] hover:text-[color:var(--ink-fff-2)] text-sm font-medium transition-colors"
          title={t('打开工具')}
         >{t('工具')}</button></>}</>}
      </div>
      <div aria-hidden="true" className="min-w-0 flex-1" />
      <div ref={rightControlsRef} className="app-navbar-account sticky flex shrink-0 items-center gap-4 bg-[color:var(--surface-4338ca)] pl-2" style={{ right: `${rightControlsRightOffset}px`, zIndex: Z_INDEX.popup }}>
        <LanguageSwitcher />
        <ThemeSwitcher />
        {embedded ? embedded.right : user ? (
          <>
            <button
              data-open-viewer
              onClick={onOpenViewer}
              className="text-[color:var(--ink-c7d2fe)] hover:text-[color:var(--ink-fff-2)] text-sm font-medium transition-colors"
              title={t('打开讨论或文件')}
            >{t('阅览')}</button>
            <PointsBadge />
            {!reading && <button type="button" className="text-sm font-medium hover:opacity-80" onClick={()=>setReviewsOpen(true)}>{t('审核')}</button>}
            <NotificationBell key={user.id} userId={user.id} periodic={cloudViewer && cloudViewerProvider(location.state) === 'git'} />
            {!reading && <><span className="text-[color:var(--ink-c7d2fe)] text-sm">
              {user.username}
            </span>
            <button
              onClick={handleLogout}
              className="navbar-logout bg-[color:var(--surface-6366f1)] hover:bg-[color:var(--surface-818cf8)] px-4 py-1.5 rounded text-sm font-medium transition-colors"
            >{t('退出登录')}</button></>}
          </>
        ) : (
          <>
            <button
              data-open-viewer
              onClick={onOpenViewer}
              className="text-[color:var(--ink-c7d2fe)] hover:text-[color:var(--ink-fff-2)] text-sm font-medium transition-colors"
              title={t('打开讨论或文件')}
            >{t('阅览')}</button>
            <Link to="/login" state={authState} className="hover:text-[color:var(--ink-c7d2fe)] text-sm font-medium transition-colors">{t('登录')}</Link>
            {cloudViewer && <button type="button" onClick={() => requestCloudMeetingLogout()} className="navbar-logout px-2 py-1.5 rounded text-sm font-medium">{t('退出云端讨论')}</button>}
            <Link
              to="/register"
              state={authState}
              className="navbar-register bg-[color:var(--surface-6366f1)] hover:bg-[color:var(--surface-818cf8)] px-4 py-1.5 rounded text-sm font-medium transition-colors"
            >{t('注册')}</Link>
          </>
        )}
        {reading && <details className="reader-menu" ref={moreRef}
          onKeyDown={event => {
            if (event.key === 'Escape' && moreRef.current?.open) {
              moreRef.current.open = false; moreRef.current.querySelector('summary')?.focus();
            }
          }}>
          <summary>{user && <span>{user.username}</span>}{t('更多')}</summary>
          <div onClick={event => {
            if (moreRef.current && (event.target as HTMLElement).closest('button,a')) moreRef.current.open = false;
          }}>
            {user && <>
              <Link to={'/users/' + encodeURIComponent(user.id)}>{t('我的名片 · {0}', user.username)}</Link>
              <Link to="/invitations">{t('我的邀答')}</Link>
            </>}
            {!user && <Link className="reader-menu-register" to="/register" state={authState}>{t('注册')}</Link>}
            <AboutLink>{t('公论介绍')}</AboutLink>
            <button type="button" onClick={onOpenViewer}>{t('打开讨论或文件')}</button>
            <Link to={user ? '/messages' : '/login'} state={user ? undefined : { returnTo: '/messages' }}>{t('消息工作台')}</Link>
            {user && <button type="button" onClick={() => setReviewsOpen(true)}>{t('审核')}</button>}
            {guideEnabled && <button type="button" onClick={onOpenGuide}>{t('入门引导')}</button>}
            <button type="button" onClick={onOpenTutorial}>{t('教程')}</button>
            <button type="button" onClick={onOpenWelfare}>{t('工具')}</button>
            {user && <button type="button" onClick={handleLogout}>{t('退出登录')}</button>}
          </div>
        </details>}
      </div>
      {user&&reviewsOpen&&<Suspense fallback={<span role="status">{t('正在加载审核队列…')}</span>}><ReviewQueueModal onClose={()=>setReviewsOpen(false)}/></Suspense>}
    </nav>
  );
}

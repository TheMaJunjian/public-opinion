import { useTranslation } from './i18n/useTranslation';
import { BrowserRouter, HashRouter, Navigate, Route, useLocation } from 'react-router-dom';
import { discussionPath, sharedMessageId } from './utils/discussionRoutes';
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import AuthEntryGate from './components/AuthEntryGate';
import FeishuViewerAccess from './components/FeishuViewerAccess';
import MailViewerAccess from './components/MailViewerAccess';
import { InterfaceZoomContext } from './context/InterfaceZoomContext';
import Navbar from './components/Navbar';
import LocalFileViewer from './components/LocalFileViewer';
import AboutViewer from './components/AboutViewer';
import RetainedAppRoutes from './components/RetainedAppRoutes';
import AppUpdateNotice from './components/AppUpdateNotice';
import OperationFeedback from './components/OperationFeedback';
import ErrorBoundary from './components/ErrorBoundary';
import WorkbenchStartup, { PageLoadingPrompt } from './components/WorkbenchStartup';
import GestureShortcutManager from './components/GestureShortcutManager';
import { useSkinMotion } from './theme/useSkinMotion';
import { GestureDirection, ShortcutSymbol } from './utils/gestureShortcut';
import { useFullscreenShortcut } from './hooks/useFullscreenShortcut';
import { Z_INDEX } from './constants/zIndex';
import { getPendingWpsDocument } from './utils/wpsAccessReturn';
import CloudMeetingLogout from './components/CloudMeetingLogout';

const LoginPage = lazy(() => import('./pages/LoginPage'));
const RegisterPage = lazy(() => import('./pages/RegisterPage'));
const HomePage = lazy(() => import('./pages/HomePage'));
const DiscussionPage = lazy(() => import('./pages/DiscussionPage'));
const InvitationPage = lazy(() => import('./pages/invitations/InvitationPage'));
const UserPage = lazy(() => import('./pages/UserPage'));
const MessageWorkbenchPage = lazy(() => import('./pages/MessageWorkbenchPage'));
const ExportViewerModal = lazy(() => import('./components/ExportViewerModal'));
const FeishuMeetingPage = lazy(() => import('./pages/FeishuMeetingPage'));
const MailMeetingPage = lazy(() => import('./pages/MailMeetingPage'));
const MailInboxPage = lazy(() => import('./pages/MailInboxPage'));
const TutorialModal = lazy(() => import('./components/TutorialModal'));
const WelfareModal = lazy(() => import('./components/WelfareModal'));
const GuideOverlay = lazy(() => import('./components/GuideOverlay'));
const UnavailableLinkPage = lazy(() => import('./pages/UnavailableLinkPage'));

function OnlineWorkbenchRoute() {
  const { user, loading } = useAuth();
  const shared = sharedMessageId(useLocation());
  if (loading) return <PageLoadingPrompt />;
  if (!user && shared) return <Navigate to={discussionPath(shared)} replace />;
  if (!user) return <HomePage />;
  return <WorkbenchStartup><MessageWorkbenchPage /></WorkbenchStartup>;
}

function AppContent() {
  useSkinMotion();
  const fullscreen = useFullscreenShortcut();
  const [viewerOpen, setViewerOpen] = useState(() => Boolean(getPendingWpsDocument()));
  const [viewerGeneration, setViewerGeneration] = useState(0);
  const closeCloudViewers = useCallback((resetActive: boolean) => {
    setViewerOpen(false);
    if (resetActive) setViewerGeneration(current => current + 1);
  }, []);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [welfareOpen, setWelfareOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideEnabled, setGuideEnabled] = useState(false);
  const [interfaceZoom, setInterfaceZoom] = useState(1);
  const appRootRef = useRef<HTMLDivElement>(null);
  const Router = window.location.protocol === 'file:' || import.meta.env.PROD ? HashRouter : BrowserRouter;

  useEffect(() => {
    const openViewer = () => setViewerOpen(true);
    window.addEventListener('open-export-viewer', openViewer);
    return () => window.removeEventListener('open-export-viewer', openViewer);
  }, []);

  useLayoutEffect(() => {
    const updateVisibleHeight = () => {
      if (!appRootRef.current) return;
      const layoutHeight = document.documentElement.clientHeight || window.innerHeight;
      const visualHeight = window.visualViewport?.height;
      // clientHeight is rounded. A fractional excess can create a vertical
      // scrollbar even when the page fits, especially with a horizontal bar.
      // Keep the layout height as a fallback for pinch zoom and the keyboard.
      const visibleHeight = visualHeight !== undefined && Math.abs(layoutHeight - visualHeight) < 1
        ? visualHeight : Math.max(layoutHeight, visualHeight ?? 0);
      appRootRef.current.style.minHeight = `${visibleHeight / interfaceZoom}px`;
    };
    updateVisibleHeight();
    window.addEventListener('resize', updateVisibleHeight);
    window.visualViewport?.addEventListener('resize', updateVisibleHeight);
    return () => {
      window.removeEventListener('resize', updateVisibleHeight);
      window.visualViewport?.removeEventListener('resize', updateVisibleHeight);
    };
  }, [interfaceZoom]);

  useEffect(() => {
    const handleGuideAvailability = (event: Event) => {
      setGuideEnabled(Boolean((event as CustomEvent<{ enabled?: boolean }>).detail?.enabled));
    };
    window.addEventListener('guide-availability-changed', handleGuideAvailability);
    return () => window.removeEventListener('guide-availability-changed', handleGuideAvailability);
  }, []);

  const handleGestureConfirm = (direction: GestureDirection, target: HTMLElement | null, symbol: ShortcutSymbol) => {
    if (document.querySelector('[data-workbench-progress-active="true"]')) return;
    if (symbol === 'zoom-in' || symbol === 'zoom-out') {
      setInterfaceZoom(currentZoom => {
        const nextZoom = symbol === 'zoom-in'
          ? Math.min(1.5, currentZoom + 0.1)
          : Math.max(0.7, currentZoom - 0.1);
        return Number(nextZoom.toFixed(2));
      });
      return;
    }
    if (symbol === 'confirm') {
      const confirmTarget = document.querySelector<HTMLElement>('[data-shortcut-confirm="true"]');
      if (confirmTarget) confirmTarget.click();
      else document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return;
    }
    if (symbol === 'cancel') {
      const cancelTarget = document.querySelector<HTMLElement>('[data-shortcut-cancel="true"]');
      if (cancelTarget) cancelTarget.click();
      else document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return;
    }
    if (symbol === 'switch-view') {
      document.querySelector<HTMLElement>('[data-shortcut-view-toggle="true"]')?.click();
      return;
    }
    if (!target) return;
    const amount = direction === 'up' || direction === 'down'
      ? target.clientHeight * 0.7
      : target.clientWidth * 0.7;
    const top = direction === 'up' ? -amount : direction === 'down' ? amount : 0;
    const left = direction === 'left' ? -amount : direction === 'right' ? amount : 0;
    if (target === document.documentElement || target === document.body) {
      window.scrollBy({ top, left, behavior: 'smooth' });
    } else {
      target.scrollBy({ top, left, behavior: 'smooth' });
    }
  };
  const routeFallback = <PageLoadingPrompt />;

  return (
    <Router>
      <CloudMeetingLogout closeViewers={closeCloudViewers} />
      <InterfaceZoomContext.Provider value={interfaceZoom}>
        <div
          ref={appRootRef}
          className="app-shell min-h-screen min-w-0 flex flex-col bg-[color:var(--surface-101010)]"
          style={{
            transform: interfaceZoom === 1 ? 'none' : `scale(${interfaceZoom})`,
            transformOrigin: 'top left',
            width: 'max-content',
            minWidth: `${100 / interfaceZoom}%`,
            minHeight: `${100 / interfaceZoom}vh`,
          }}
        >
          <GestureShortcutManager onConfirm={handleGestureConfirm} />
          <Navbar
            onOpenViewer={() => setViewerOpen(true)}
            onOpenTutorial={() => setTutorialOpen(true)}
            onOpenWelfare={() => setWelfareOpen(true)}
            onOpenGuide={() => { if (guideEnabled) setGuideOpen(true); }}
            guideEnabled={guideEnabled}
          />
          <main className="flex-1 flex flex-col min-w-0">
            <AuthEntryGate>
              <Suspense fallback={routeFallback}>
                <RetainedAppRoutes key={viewerGeneration}>
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/register" element={<RegisterPage />} />
                  <Route path="/" element={<HomePage />} />
                  <Route path="/discussion" element={<DiscussionPage />} />
                  <Route path="/users/:userId" element={<UserPage />} />
                  <Route path="/invitations/:invitationId?" element={<InvitationPage />} />
                  <Route path="/messages" element={<OnlineWorkbenchRoute />} />
                  <Route path="/messages/:messageId" element={<OnlineWorkbenchRoute />} />
                  <Route path="/feishu/:legacyId?" element={<FeishuMeetingPage />} />
                  <Route path="/mail/inbox" element={<MailInboxPage />} />
                  <Route path="/mail/:id?" element={<MailMeetingPage />} />
                  <Route path="/viewer" element={<MailViewerAccess><FeishuViewerAccess><LocalFileViewer /></FeishuViewerAccess></MailViewerAccess>} />
                  <Route path="/topics/*" element={<UnavailableLinkPage legacyTopic />} />
                  <Route path="*" element={<UnavailableLinkPage />} />
                </RetainedAppRoutes>
              </Suspense>
            </AuthEntryGate>
          </main>
          {viewerOpen && (
            <Suspense fallback={null}>
              <ExportViewerModal
                key="open"
                open={viewerOpen}
                onClose={() => setViewerOpen(false)}
              />
            </Suspense>
          )}
          {tutorialOpen && (
            <Suspense fallback={null}>
              <TutorialModal
                open={tutorialOpen}
                onClose={() => setTutorialOpen(false)}
              />
            </Suspense>
          )}
          {welfareOpen && (
            <Suspense fallback={null}>
              <WelfareModal
                open={welfareOpen}
                onClose={() => setWelfareOpen(false)}
              />
            </Suspense>
          )}
          {guideOpen && (
            <Suspense fallback={null}>
              <GuideOverlay open={guideOpen} onClose={() => setGuideOpen(false)} />
            </Suspense>
          )}
        </div>
        <AboutViewer appRoot={appRootRef} onDocumentKeyDown={fullscreen.onKeyDown} />
        {fullscreen.notice && createPortal(<div role="alert" className="fullscreen-shortcut-feedback"
          style={{ zIndex: Z_INDEX.shortcutStatus }}>{fullscreen.notice.message}</div>, document.body)}
      </InterfaceZoomContext.Provider>
    </Router>
  );
}

export default function App() {
  const t = useTranslation();
  return (
    <AuthProvider>
      <AppUpdateNotice />
      <OperationFeedback />
      <ErrorBoundary fallback={<div role="alert" style={{ padding: 24, color: 'var(--ink-eee)' }}>
        <p>{t('页面加载失败，请检查网络后刷新页面。')}</p>
        <button onClick={() => window.location.reload()}>{t('刷新页面')}</button>
      </div>}>
        <AppContent />
      </ErrorBoundary>
    </AuthProvider>
  );
}

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Navigate, Routes, useLocation, useNavigationType, type Location, type NavigationType } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ReaderGraphContext, useReaderTrip } from '../context/ReaderGraphContext';
import RecentWorkbenchViews from './RecentWorkbenchViews';
import { isClosedLegacyInlineViewer, useCloudViewer } from '../utils/cloudMeetingAccount';

function PageRoutes({ location, navigationType, children }: {
  location: Location; navigationType: NavigationType; children: ReactNode;
}) {
  const viewerState = useRef(location.state);
  if (navigationType !== 'POP') viewerState.current = location.state;
  // Native Back clones route state. The retained file must keep its live data identity.
  const route = location.pathname === '/viewer' ? { ...location, state: viewerState.current } : location;
  // A fresh link can point to a parent already present in a reply's partial
  // snapshot. Start its own scope and close the old subscription. In-canvas
  // history keeps the router key; query cleanup replaces it in the same session.
  const online = location.pathname === '/messages';
  const query = new URLSearchParams(location.search);
  const scoped = online && !!query.get('msg')?.trim() && query.get('catalog') !== 'full';
  const entry = useRef({ key: location.key, scoped, aliases: new Set([location.key]) });
  // Two ordinary visits to the full workspace share the same catalog, draft
  // and history, including visits from the introduction and its documents.
  const sameEntry = navigationType === 'REPLACE' || entry.current.aliases.has(location.key)
    || !scoped && !entry.current.scoped;
  const session = sameEntry ? entry.current.key : location.key;
  useLayoutEffect(() => {
    if (!online) return;
    if (session !== entry.current.key) entry.current = { key: session, scoped, aliases: new Set() };
    entry.current.aliases.add(location.key);
  }, [online, scoped, session, location.key]);
  return <Routes key={online ? session : undefined} location={route}>{children}</Routes>;
}

/** Keep home history entries and workbenches alive while sharing browser navigation. */
export default function RetainedAppRoutes({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigationType = useNavigationType();
  const { user } = useAuth();
  const { trip, graph } = useReaderTrip(location, user?.id);
  const cloudSource = useCloudViewer(location.state);
  const cloud = location.pathname === '/viewer' && cloudSource;
  const viewKey = location.pathname === '/viewer'
    ? `viewer:${location.state?.viewerInstanceKey ?? location.key}`
    // Replacing just the reading perspective must keep this trip's in-memory editor.
    : graph ? `reader-graph:${JSON.stringify([trip?.key, trip?.id])}`
    : /^\/messages(\/|$)/.test(location.pathname) ? `online:${location.pathname}`
      : location.pathname === '/' ? `home:${location.key}`
        : location.pathname === '/discussion' ? `discussion:${location.key}` : 'page';
  if (location.pathname === '/viewer' && isClosedLegacyInlineViewer(location.state, location.state?.viewerInstanceKey ?? location.key)) {
    return <Navigate to="/" replace />;
  }
  return <>
    <RecentWorkbenchViews viewKey={viewKey} ownerKey={user?.id ?? null}
      exclusiveGroup={location.pathname === '/viewer' ? 'viewer' : undefined}
      retainOnLeave={!graph && !cloud && (location.pathname !== '/viewer' || location.state?.viewerRetain !== false)} deferParking preserveScroll preserveDocumentScroll>
      {viewKey !== 'page' && <ReaderGraphContext.Provider value={trip}>
        <PageRoutes location={location} navigationType={navigationType}>{children}</PageRoutes>
      </ReaderGraphContext.Provider>}
    </RecentWorkbenchViews>
    {viewKey === 'page' && <Routes location={location}>{children}</Routes>}
  </>;
}

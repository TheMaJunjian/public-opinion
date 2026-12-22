import { useTranslation } from '../../i18n/useTranslation';
import { useContext } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { ReaderGraphContext, type ReaderOrigin } from '../../context/ReaderGraphContext';
import { graphPath } from '../../utils/discussionRoutes';

export default function GraphLink({ id, children, primary = false }: { id: string; children: string; primary?: boolean }) {
  const t = useTranslation();
  const { user } = useAuth();
  const { key } = useLocation();
  const trip = useContext(ReaderGraphContext);
  const to = graphPath(id);
  const origin: Omit<ReaderOrigin, 'owner'> = { id, key, visit: performance.timeOrigin };
  return <Link className={primary ? 'reader-primary reader-graph-link' : undefined}
    onClick={event => {
      if (trip && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey)
        trip.trigger = event.currentTarget;
    }}
    to={user ? to : '/login'} state={user ? { readerOrigin: { ...origin, owner: user.id } } : { returnTo: to, graphAfterLogin: origin }}>
    {primary && <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
      <path d="M7.6 10.5 15.4 6m-7.8 7.5 7.8 4.5" />
      <circle cx="5" cy="12" r="3" /><circle cx="18" cy="5" r="3" /><circle cx="18" cy="19" r="3" />
    </svg>}
    {user ? children : primary ? t('登录后打开消息图') : t('登录后查看版本对照')}
  </Link>;
}

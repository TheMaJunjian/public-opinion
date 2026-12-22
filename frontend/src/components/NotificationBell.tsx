import { useTranslation } from '../i18n/useTranslation';
import { lazy, Suspense, useState } from 'react';
import { useNotifications } from '../hooks/useNotifications';
import '../theme/notifications.css';

const NotificationPanel = lazy(() => import('./NotificationPanel'));
export default function NotificationBell({userId,periodic=false}:{userId:string;periodic?:boolean}) {
  const t = useTranslation();
  const [open,setOpen] = useState(false);
  // A Git discussion already has its own delivery channel. Keep the closed badge
  // up to date without dedicating another long-lived socket to every site member.
  const {summary,error,revision} = useNotifications(userId,!periodic || open);
  return <>
    <button type="button" className="notification-bell" aria-label={t('通知，{0} 条未查看', summary.unseenCount)}
      aria-expanded={open} aria-haspopup="dialog" title={error ? t('通知暂未同步：{0}', error) : t('消息通知')} onClick={() => setOpen(value=>!value)}>
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M6 9a6 6 0 0 1 12 0v6l2 3H4l2-3V9Zm4 12h4"/></svg>
      <span>{t('通知')}</span>
      {summary.unseenCount>0&&<span className="notification-count">{summary.unseenCount>99?'99+':summary.unseenCount}</span>}
      {error&&<span aria-hidden="true">!</span>}
    </button>
    {open&&<Suspense fallback={<span role="status">{t('正在打开通知…')}</span>}><NotificationPanel key={userId} owner={userId} revision={revision} onClose={()=>setOpen(false)}/></Suspense>}
  </>;
}

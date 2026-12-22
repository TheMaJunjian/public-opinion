import { useTranslation } from '../../i18n/useTranslation';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { DiscussionPage } from '@gonglun/core';
import { markNotificationsSeen } from '../../api/client';
import { refreshNotifications, type ReplyNotice } from '../../data/notifications';

export default function NotificationArrival({ notice, owner, page, original }: {
  notice: ReplyNotice; owner: string; page?: DiscussionPage; original: RefObject<HTMLElement>;
}) {
  const t = useTranslation();
  const handled = useRef(false);
  const [warning, setWarning] = useState('');
  useLayoutEffect(() => {
    if (!page || handled.current || notice.owner !== owner || notice.visit !== performance.timeOrigin ||
        !Number.isSafeInteger(notice.id) || notice.id <= 0 || notice.reply?.id !== page.message.id) return;
    // A retained or abandoned route must not acknowledge a background fetch.
    const frame = requestAnimationFrame(() => {
      if (!original.current?.isConnected || document.hidden) return;
      handled.current = true;
      const parent = page.inReplyTo;
      if (!parent || notice.relation !== parent.relationId || notice.relationRevision !== parent.relationRevision ||
          notice.reply.revision !== page.message.revision ||
          notice.target !== parent.message.id || notice.reply.targetRevision !== parent.message.revision) {
        setWarning(t('回应或上文已变化，通知仍未标为已查看。可以从通知中打开工作台核对。'));
        return;
      }
      void markNotificationsSeen({ through: notice.id, ids: [notice.id] }).then(refreshNotifications)
        .catch(() => setWarning(t('查看状态未能保存，请在通知中手动标为已查看。')));
    });
    return () => cancelAnimationFrame(frame);
  }, [notice, original, owner, page]);
  return warning ? <p className="reader-correction" role="status">{warning}</p> : null;
}

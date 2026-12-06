import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { MailMeetingIdentity } from '@gonglun/core';
import {
  mailAccessChanged,
  mailSessionKey,
  mailSourceFromArchiveId,
  readMailAccess,
  type MailMeetingSource,
} from '../utils/mailMeeting';
import { PageLoadingPrompt } from './WorkbenchStartup';

const MailIdentity = createContext<MailMeetingIdentity | null>(null);
export const useMailIdentity = () => useContext(MailIdentity);

function Check({ source, children }: { source: MailMeetingSource; children: ReactNode }) {
  const { meetingId, speakerId } = source;
  const [identity, setIdentity] = useState<MailMeetingIdentity | null>();
  useEffect(() => {
    let active: AbortController | undefined;
    function check() {
      active?.abort();
      const { signal } = (active = new AbortController());
      void readMailAccess(meetingId, signal)
        .then((access) => {
          if (!signal.aborted)
            setIdentity(
              access.state === 'member' && access.identity.speakerId === speakerId ? access.identity : null,
            );
        })
        .catch(() => {
          if (!signal.aborted) setIdentity(null);
        });
    }
    function changed() {
      setIdentity(undefined);
      check();
    }
    function storage(event: StorageEvent) {
      if (event.key === mailSessionKey) changed();
    }
    check();
    window.addEventListener(mailAccessChanged, changed);
    window.addEventListener('storage', storage);
    window.addEventListener('focus', check);
    return () => {
      active?.abort();
      window.removeEventListener(mailAccessChanged, changed);
      window.removeEventListener('storage', storage);
      window.removeEventListener('focus', check);
    };
  }, [meetingId, speakerId]);
  if (identity === undefined) return <PageLoadingPrompt />;
  if (!identity) return <Navigate replace to={'/mail/' + meetingId} />;
  return <MailIdentity.Provider value={identity}>{children}</MailIdentity.Provider>;
}
export default function MailViewerAccess({ children }: { children: ReactNode }) {
  const id: string | undefined = useLocation().state?.viewerCacheRef?.archiveId;
  const source = mailSourceFromArchiveId(id);
  if (source)
    return (
      <Check source={source} key={id}>
        {children}
      </Check>
    );
  return id?.startsWith('mail-meeting:') ? <Navigate replace to="/mail" /> : children;
}

import { useTranslation } from '../i18n/useTranslation';
import { createContext, useContext, useEffect, useState, type ReactNode, type SyntheticEvent } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { invitationActions, type InvitationCounts } from '@gonglun/core';
import type { DemoMessage, UnitSelection } from '../utils/modelBridge';
import { selectedInvitation } from '../utils/invitationSelection';
import { invitePath, invitationPath, peoplePath, personPath } from '../utils/discussionRoutes';
import { api } from '../api';

type Counts = Record<string, InvitationCounts>;
const Invitations = createContext<Counts | null>(null);
const empty: Counts = {};

/** The main site and imported discussions share card renderers. Only provide
 * account links inside an authenticated, online site window. The server checks
 * public readability before enabling invitations for any individual card. */
export function WorkbenchInvitations({ rows, owner, children }: {
  rows: readonly DemoMessage[]; owner?: string; children: ReactNode;
}) {
  const online = useInRouterContext() && !!owner;
  // A revision change invalidates the old answer count even for the same IDs.
  const key = online ? JSON.stringify([owner, [...new Map(rows.filter(row =>
    row.authorId && row.authorId !== 'system' && !row.readerPreview && !row.restricted && row.kind !== 'round' &&
    row.kind !== 'round_result' && row.kind !== 'join' && (row.kind !== 'relation' || ['summary','classify','delegation'].includes(row.relationType ?? ''))
  ).map(row => [row.id, row.revision ?? 1] as const))]]) : '';
  const [loaded, setLoaded] = useState<{ key: string; counts: Counts }>();
  useEffect(() => {
    if (!key) return;
    const [, questions] = JSON.parse(key) as [string, [string, number][]];
    const ids = questions.map(([id]) => id);
    if (!ids.length) return;
    let controller: AbortController;
    async function refresh() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      try {
        const counts: Counts = {};
        for (let offset = 0; offset < ids.length; offset += 48) {
          Object.assign(counts, (await api.getInvitationCounts(ids.slice(offset, offset + 48), signal)).counts);
          if (signal.aborted) return;
        }
        setLoaded({ key, counts });
      } catch { if (!signal.aborted) setLoaded(undefined); }
    }
    const timer = setTimeout(() => void refresh(), 160);
    const onReturn = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', onReturn);
    return () => { clearTimeout(timer); controller?.abort(); document.removeEventListener('visibilitychange', onReturn); };
  }, [key]);
  return <Invitations.Provider value={online ? loaded?.key === key ? loaded.counts : empty : null}>{children}</Invitations.Provider>;
}

const stop = (event: SyntheticEvent) => event.stopPropagation();
function CardLink({ path, children, title }: { path: string; children: ReactNode; title: string }) {
  const t = useTranslation();
  return <Link to={path} target="_blank" rel="noopener noreferrer" data-gesture-disabled="true" data-rel-overlay="true"
    onMouseDown={stop} onPointerDown={stop} onMouseUp={stop} onDoubleClick={stop} onClick={stop} onKeyDown={stop}
    title={title + t('（新标签页）')} style={{ fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap',
      color: 'var(--fragment-accent)', textDecoration: 'underline', textUnderlineOffset: 2 }}>{children}</Link>;
}
export function WorkbenchContact({ message }: { message: DemoMessage }) {
  const t = useTranslation();
  const counts = useContext(Invitations);
  if (!counts || !message.authorId || message.authorId === 'system' || message.readerPreview || message.restricted) return null;
  return <>
    <CardLink path={personPath(message.authorId)} title={t('查看与会者名片')}>{t('查看名片')}</CardLink>
    {counts[message.id] && <CardLink path={peoplePath(message.id)} title={t('查看原文的发言、表态与邀答')}>{t('查看参与者')}</CardLink>}
  </>;
}

export function WorkbenchInvitation({ message, selectedUnits }: { message: DemoMessage; selectedUnits?: readonly UnitSelection[] }) {
  const t = useTranslation();
  const counts = useContext(Invitations);
  if (!counts || message.readerPreview || message.restricted) return null;
  const event = message.parts?.find(p => p.type === 'relation' &&
    (Object.hasOwn(invitationActions, p.relation) || p.relation === 'reply' && p.roles.invitation?.length));
  if (event?.type === 'relation') {
    const id = event.relation === 'invite-response' ? message.id :
      (event.roles.invitation ?? event.roles.target)?.[0]?.reference.messageId;
    return id ? <CardLink path={invitationPath(id)} title={t('查看该项邀答')}>{t('邀答详情')}</CardLink> : null;
  }
  const count = counts[message.id];
  if (!count) return null;
  const selected = selectedInvitation(message, selectedUnits);
  if (selected) return <CardLink path={selected.path} title={t('在邀答页核对选段和受邀人')}>{selected.label}</CardLink>;
  return <CardLink path={invitePath(message.id)} title={count.total ? t('邀请 {0} 人，已有 {1} 人回应', count.total, count.answered) : t('请指定的与会者回应')}>
    {count.total ? t('回应 {0}/{1}', count.answered, count.total) : t('请回应')}
  </CardLink>;
}

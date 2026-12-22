import { translate } from '../i18n/messages';
import { discussionReturnPath } from '@gonglun/core';
import type { ReaderOrigin } from '../context/ReaderGraphContext';
import { discussionPath, graphPath } from './discussionRoutes';
import { requestOwner } from './requestLifecycle';

export function authReturnPath(state: unknown): string {
  return discussionReturnPath((state as { returnTo?: unknown } | null)?.returnTo);
}

function graphAfterLogin(state: unknown) {
  const origin = (state as { graphAfterLogin?: Omit<ReaderOrigin, 'owner'> } | null)?.graphAfterLogin;
  if (origin?.visit === performance.timeOrigin && typeof origin.key === 'string' && typeof origin.id === 'string'
    && origin.id && authReturnPath(state) === graphPath(origin.id)) return origin;
}

/** Only a deliberate trip via this tab's login screen can import a guest draft.
 * The account that actually signed in owns the new graph entry. */
export function authReturnOptions(state: unknown) {
  const origin = graphAfterLogin(state);
  return origin ? { replace: true, state: { readerOrigin: { id: origin.id, key: origin.key,
    visit: origin.visit, owner: requestOwner() }, resumeGuest: true } } : { replace: true };
}

/** Cancelling can reopen a public reader, never an authenticated destination
 * or an unconfirmed follow intent. Only successful sign-in carries resume. */
export function readerExit(state: unknown) {
  const origin = graphAfterLogin(state);
  if (origin) return { path: discussionPath(origin.id), label: translate('返回原讨论'), back: true };
  const path = authReturnPath(state);
  if (/^\/users\/[^/?]+\/?(?:\?|$)/.test(path)) return { path, label: translate('返回名片') };
  if (/^\/invitations(?:\/[^/?]+)?\/?(?:\?|$)/.test(path)) return { path, label: translate('返回邀答') };
  if (!path.startsWith('/discussion?')) return;
  const params = new URLSearchParams(path.slice('/discussion?'.length));
  const id = params.get('msg')?.trim();
  if (id) return { path: discussionPath(id), label: translate('返回原讨论') };
  if (params.get('example') === '1') return { path: '/discussion?example=1', label: translate('返回互动示例') };
  if (params.get('new') === '1') return { path: '/discussion?new=1', label: translate('返回草稿') };
}

export function currentDiscussionPath() {
  const {hash, pathname, search} = window.location;
  return discussionReturnPath(hash.startsWith('#/') ? hash.slice(1) : pathname + search);
}

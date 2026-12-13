import { discussionReturnPath } from '@gonglun/core';
import { discussionPath } from './discussionRoutes';

export function authReturnPath(state: unknown): string {
  return discussionReturnPath((state as { returnTo?: unknown } | null)?.returnTo);
}

/** Cancelling can reopen a public reader, never an authenticated destination
 * or an unconfirmed follow intent. Only successful sign-in carries resume. */
export function readerExit(state: unknown) {
  const path = authReturnPath(state);
  if (!path.startsWith('/discussion?')) return;
  const params = new URLSearchParams(path.slice('/discussion?'.length));
  const id = params.get('msg')?.trim();
  if (id) return { path: discussionPath(id), label: '返回原讨论' };
  if (params.get('example') === '1') return { path: '/discussion?example=1', label: '返回互动示例' };
  if (params.get('new') === '1') return { path: '/discussion?new=1', label: '返回草稿' };
}

export function currentDiscussionPath() {
  const {hash, pathname, search} = window.location;
  return discussionReturnPath(hash.startsWith('#/') ? hash.slice(1) : pathname + search);
}

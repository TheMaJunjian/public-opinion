import { discussionReturnPath } from '@gonglun/core';
export function authReturnPath(state: unknown): string {
  return discussionReturnPath((state as { returnTo?: unknown } | null)?.returnTo);
}

export function currentDiscussionPath() {
  const {hash, pathname, search} = window.location;
  return discussionReturnPath(hash.startsWith('#/') ? hash.slice(1) : pathname + search);
}

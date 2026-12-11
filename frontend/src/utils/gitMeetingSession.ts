import type { ExportData } from '../api/client';
import { getExportCacheReference } from './exportViewerCache';
import { gitMeetingCommentSource, type GitMeetingCommentSource } from './gitMeetingComments';
import type { GitHubAccount } from './gitMeetingTransport';

// Credentials belong to this page and repository. Cache keys, route state, and
// downloadable archives contain only the public location of the discussion.
const accounts = new Map<string, { token: string; user?: GitHubAccount }>();
const listeners = new Set<() => void>();
export type GitHubAccess = 'public' | 'private';
type HostedGrant = { token: string; access: GitHubAccess };
let hostedGrant: HostedGrant | null = null;

export function getGitHubGrant() { return hostedGrant; }

export function rememberGitHubGrant(token: string, access: GitHubAccess) {
  // A fresh popup may authorize a different GitHub account. Drop prior bindings.
  accounts.clear();
  hostedGrant = { token, access };
  listeners.forEach(listener => listener());
}

export function gitMeetingToken(repository: string): string {
  return accounts.get(repository)?.token ?? '';
}

export function gitMeetingAccount(repository?: string) {
  return repository ? accounts.get(repository)?.user : undefined;
}

export function setGitMeetingToken(repository: string, token: string, user?: GitHubAccount) {
  if (gitMeetingToken(repository) === token && gitMeetingAccount(repository) === user) return;
  if (token) accounts.set(repository, { token, user });
  else accounts.delete(repository);
  listeners.forEach(listener => listener());
}

export function clearGitMeetingTokens() {
  if (!accounts.size && !hostedGrant) return;
  hostedGrant = null;
  accounts.clear();
  listeners.forEach(listener => listener());
}

export function subscribeGitCredentials(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function gitMeetingBinding(data: ExportData): { key: string; source: GitMeetingCommentSource } | undefined {
  const key = getExportCacheReference(data)?.archiveId;
  if (!key?.startsWith('git-issue:')) return;
  try {
    const issueUrl = decodeURIComponent(key.split(':')[1]);
    return { key, source: gitMeetingCommentSource(issueUrl) };
  } catch { return; }
}

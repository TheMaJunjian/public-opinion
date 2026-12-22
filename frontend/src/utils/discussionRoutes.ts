import { getLocale, translate } from '../i18n/messages';
import type { DiscussionLink } from '@gonglun/core';

export const discussionPath = (id: string) => `/discussion?msg=${encodeURIComponent(id)}`;
export const peoplePath = (id: string) => discussionPath(id) + '&people=all';
/** Public links never include a viewer, a private continuation or the current tab's query. */
export const participantPath = (id: string, revision: number, person: string, people: 'history' | 'replies') =>
  '/discussion?' + new URLSearchParams({ msg: id, people, person, revision: String(revision) });
export const personPath = (id: string) => '/users/' + encodeURIComponent(id);
export const invitationPath = (id: string) => '/invitations/' + encodeURIComponent(id);
export const invitePath = (question?: string, person?: string) => '/invitations/new' +
  (question || person ? '?' + new URLSearchParams({ ...(question && { question }), ...(person && { person }) }) : '');
export const draftPath = (id?: string) => id ? discussionPath(id) : '/discussion?new=1';
export const graphPath = (id: string) => `/messages?msg=${encodeURIComponent(id)}&locate=1`;
export function perspectivePath(person: string, message?: string) {
  const params = new URLSearchParams({ ...(message && { msg: message, locate: '1' }), perspective: person });
  return '/messages?' + params;
}

/** Only an in-tab sign-in carries the visitor draft. Shared links stay canonical. */
export function discussionSignInPath({ pathname, search }: { pathname: string; search: string }, intent?: 'follow') {
  const params = new URLSearchParams(search);
  if (pathname === '/' && params.has('msg')) return '/messages' + search;
  if (pathname !== '/discussion' || !params.has('msg') && params.get('new') !== '1') return pathname + search;
  params.set('resume', '1');
  if (intent) params.set('intent', intent);
  else params.delete('intent');
  return pathname + '?' + params.toString();
}

// Only a plain shared message has a reader equivalent. Settlement, review,
// sender, category and other specialized destinations keep their own entry.
export function sharedMessageId({ pathname, search }: { pathname: string; search: string }) {
  if (pathname !== '/' && pathname !== '/messages') return null;
  const params = new URLSearchParams(search);
  if ([...params.keys()].some(key => !['msg', 'locate'].includes(key))) return null;
  return params.get('msg')?.trim() || null;
}

export const discussionLinks: Record<DiscussionLink, string> = {
  get reply() { return translate('回复'); }, get reference() { return translate('引用'); }, get annotation() { return translate('批注'); }, get agree() { return translate('支持理由'); }, get disagree() { return translate('反对理由'); }, get recap() { return translate('发起人小结'); },
};

export function discussionDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '';
  return date.toLocaleString(getLocale(), { year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function pointChange(amount: number) {
  return translate('{0}{1} 点', amount > 0 ? '+' : amount < 0 ? '−' : '', Math.abs(amount));
}

import { pointUuid, type GitPointsPolicy } from './git-points.js';

export const gitUsageReportMs = 5 * 60_000;
export const gitUsageLeaseMs = gitUsageReportMs + 60_000;
export const gitUsagePointMs = 60_000;
export const centralJournalMarker = '<!-- gonglun-points-service-v4 -->\n';
export interface GitServiceBinding { origin: string; since: string; legacy: boolean }
export type UsageAction = 'start' | 'tick' | 'stop';
export type DurationState = { sessions: Record<string, number>; intervals: [number, number][] };

export function serviceOrigin(value: string) {
  const url = new URL(value);
  if (url.origin !== value.replace(/\/$/, '') || !(url.protocol === 'https:' ||
      url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    throw new Error('贡献点服务需要 HTTPS 站点地址。');
  return url.origin;
}
export function centralJournalBody(repositoryId: number, binding: GitServiceBinding) {
  return centralJournalMarker + JSON.stringify({repositoryId, ...binding, origin: serviceOrigin(binding.origin)});
}
export function centralBinding(body: string, repositoryId: number): GitServiceBinding | undefined {
  if (!body.startsWith(centralJournalMarker)) return;
  try {
    const value = JSON.parse(body.slice(centralJournalMarker.length));
    if (value.repositoryId === repositoryId && typeof value.legacy === 'boolean' &&
        new Date(value.since).toISOString() === value.since)
      return {origin: serviceOrigin(value.origin), since: value.since, legacy: value.legacy};
  } catch { /* Incomplete repository setting. */ }
}

// Only the authority's observation time enters this calculation. Keep the short
// overlap window so late reports from a second tab can fill gaps exactly once.
export function observeGitUsage(state: DurationState, session: string, action: UsageAction, now: number) {
  if (!pointUuid.test(session)) throw new Error('无效的使用会话。');
  now = Math.max(now, state.intervals.at(-1)?.[1] ?? now, ...Object.values(state.sessions));
  const cutoff = now - gitUsageLeaseMs;
  const sessions = Object.fromEntries(Object.entries(state.sessions).filter(([, time]) => time >= cutoff));
  const previous = sessions[session];
  const intervals = state.intervals.filter(([, end]) => end > cutoff);
  if (action === 'stop') delete sessions[session];
  else sessions[session] = action === 'start' && previous !== undefined ? previous : now;
  if (action === 'start' || previous === undefined || previous >= now)
    return {state: {sessions, intervals}, elapsed: 0};
  let start = previous, elapsed = now - previous;
  const earlier: [number, number][] = [];
  for (const [from, to] of intervals) {
    if (to < previous) earlier.push([from, to]);
    else {
      elapsed -= Math.max(0, Math.min(to, now) - Math.max(from, previous));
      start = Math.min(start, from);
    }
  }
  earlier.push([start, now]);
  return {state: {sessions, intervals: earlier}, elapsed};
}

export type CentralGitPolicy = GitPointsPolicy & {service: GitServiceBinding};

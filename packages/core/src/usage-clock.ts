/** Timed contribution rounds use the same Beijing day on every storage carrier. */
export const usageDay = (at: number) => new Date(at + 8 * 3_600_000).toISOString().slice(0, 10);
export const nextUsageRefresh = (at: number) => Date.parse(usageDay(at) + 'T00:00:00+08:00') + 86_400_000;
export interface UsageClock { day: string; earned: number; readyAt: number | null }
export type UsageAward = 'usage-time' | 'usage-daily-refresh';

export function advanceUsageClock(previous: UsageClock, at: number, action: 'start' | 'tick' | 'refresh') {
  const day = usageDay(at);
  let { earned, readyAt } = previous;
  let award: UsageAward | undefined;
  if (day < previous.day) return { clock: previous, award };
  if (day > previous.day) {
    if (readyAt !== null) award = 'usage-daily-refresh';
    earned = 0;
    readyAt = null;
  } else if (action === 'tick' && readyAt !== null && at >= readyAt) {
    award = 'usage-time';
    earned++;
    readyAt = null;
  }
  if (readyAt === null && action !== 'refresh') readyAt = at + (earned + 1) * 1000;
  return { clock: { day, earned, readyAt }, award };
}

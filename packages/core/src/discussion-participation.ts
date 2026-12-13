import type { Rules } from './types.js';
import type { ModerationPolicy } from './moderation.js';

export type Participation = 'start' | 'reply' | 'reference' | 'agree' | 'disagree' | 'recap';
/** Public inputs for comparing actions before opening a draft. A signed
 * submission still checks the quoted version against the live policy. */
export interface DiscussionTerms extends Pick<Rules, 'version' | 'protocolFee' | 'settlementDelayMs'> {
  moderation?: Pick<ModerationPolicy, 'enabled' | 'fee' | 'deposit'>;
}

/** Text and a link are two separate messages. Only the text incurs a review.
 * Plain messages and non-stance links use the minimum value investment. */
export function participationCost(action: Participation | 'follow', hasReason: boolean, points: number, rules: Pick<DiscussionTerms, 'moderation' | 'protocolFee'>) {
  const stance = action === 'agree' || action === 'disagree';
  const text = action !== 'follow' && (!stance || hasReason);
  const reviewed = text && rules.moderation?.enabled ? rules.moderation : null;
  const messages = Number(text) + Number(action !== 'start');
  const value = Number(text) + Number(action !== 'start' && !stance);
  const wager = stance ? points : 0;
  const protocol = messages * rules.protocolFee;
  const review = reviewed?.fee ?? 0;
  const deposit = reviewed?.deposit ?? 0;
  return { messages, value, wager, protocol, review, deposit, total: value + wager + protocol + review + deposit };
}

export interface UsageEstimate { waitSeconds: number; remainingMs: number; refreshInMs: number }
const triangularMs = (rounds: number) => rounds * (rounds + 1) * 500;

/** Active web timer only. At midnight one unfinished round pays out and the
 * next wait starts at one second. Never extrapolate from a user's balance. */
export function estimateUsageMs(missing: number, timer: UsageEstimate) {
  if (missing <= 0) return 0;
  const { waitSeconds, remainingMs, refreshInMs } = timer;
  const elapsed = (count: number) => remainingMs + (count - 1) * (waitSeconds * 2 + count) * 500;
  if (elapsed(missing) <= refreshInMs) return elapsed(missing);
  let before = 0;
  // The longest possible day has 415 complete waits. Limit work regardless of input.
  while (elapsed(before + 1) < refreshInMs) before++;
  const after = missing - before - 1;
  if (after <= 0) return refreshInMs;
  const perDay = Math.floor((Math.sqrt(1 + 8 * 86400) - 1) / 2) + 1;
  const days = Math.floor(after / perDay);
  return refreshInMs + days * 86400000 + triangularMs(after % perDay);
}

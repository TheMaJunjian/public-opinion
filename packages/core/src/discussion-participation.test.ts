import { expect, it } from 'vitest';
import { DEFAULT_RULES, discussionReturnPath, estimateUsageMs, participationCost } from './index.js';

it('quotes independent text, stance, evidence, and review costs from the active policy', () => {
  expect(participationCost('start', true, 1, DEFAULT_RULES)).toEqual({
    messages: 1, total: 18, value: 1, wager: 0, review: 6, deposit: 10, protocol: 1,
  });
  for (const action of ['reply', 'reference', 'recap'] as const) {
    expect(participationCost(action, true, 1, DEFAULT_RULES)).toMatchObject({ messages: 2, total: 20, value: 2, wager: 0 });
  }
  expect(participationCost('agree', false, 1, DEFAULT_RULES)).toMatchObject({ total: 2, value: 0, wager: 1 });
  expect(participationCost('follow', false, 1, DEFAULT_RULES)).toEqual({
    messages: 1, total: 2, value: 1, wager: 0, review: 0, deposit: 0, protocol: 1,
  });
  expect(participationCost('disagree', true, 5, DEFAULT_RULES)).toMatchObject({ total: 24, value: 1, wager: 5 });
  const cheaper = { protocolFee: 2, moderation: { ...DEFAULT_RULES.moderation!, enabled: false } };
  expect(participationCost('reply', true, 1, cheaper)).toMatchObject({ total: 6, deposit: 0, review: 0 });
});

it('estimates from the server clock rather than the spendable balance, including a Beijing midnight rollover', () => {
  const start = { waitSeconds: 1, remainingMs: 1000, refreshInMs: 86400000 };
  expect(estimateUsageMs(0, start)).toBe(0);
  expect(estimateUsageMs(2, start)).toBe(3000);
  expect(estimateUsageMs(20, start)).toBe(210000);
  expect(estimateUsageMs(20, { ...start, waitSeconds: 3, remainingMs: 2800 })).toBe(249800);
  const midnight = { waitSeconds: 23, remainingMs: 3000, refreshInMs: 500 };
  expect(estimateUsageMs(1, midnight)).toBe(500);
  expect(estimateUsageMs(3, midnight)).toBe(3500);
  expect(estimateUsageMs(2, { ...midnight, refreshInMs: 3000 })).toBe(4000);
  expect(estimateUsageMs(3, { ...midnight, refreshInMs: 5000 })).toBe(6000);
  expect(estimateUsageMs(417, start)).toBe(86401000);
});

it('allows only a local reader route to be resumed after authentication', () => {
  expect(discussionReturnPath('/discussion?msg=a%2Fb&resume=1')).toBe('/discussion?msg=a%2Fb&resume=1');
  for (const path of ['//elsewhere', '/discussion/../profile', '/discussion#//elsewhere', '/discussion/extra'])
    expect(discussionReturnPath(path)).toBe('/');
});

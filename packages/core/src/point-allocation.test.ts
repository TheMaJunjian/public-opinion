import { expect, it } from 'vitest';
import { allocateByWeight } from './point-allocation.js';

const weights = (...amounts: number[]) => amounts.map((weight, i) => ({
  userId: 'member-' + i, messageId: 'message-' + i, weight,
}));

it.each([
  [31, [4, 3, 3, 6], [8, 6, 6, 11]],
  [31, [15, 6], [22, 9]],
  [30, [4, 3, 3, 5, 15], [4, 3, 3, 5, 15]],
  [Number.MAX_SAFE_INTEGER, [3, 3], [4503599627370496, 4503599627370495]],
] as const)('distributes all %d points by exact integer remainders', (total, stakes, amounts) => {
  const inputs = weights(...stakes);
  const payouts = allocateByWeight(total, inputs, 'test');
  expect(payouts).toEqual(inputs.map(({ userId, messageId }, i) =>
    ({ userId, messageIds: [messageId], amount: amounts[i], reason: 'test' })));
  expect(payouts.reduce((sum, row) => sum + row.amount, 0)).toBe(total);
  expect(inputs).toEqual(weights(...stakes));
});

it('uses the message identity to break ties, preserves repeated users and skips empty allocations', () => {
  const bids = weights(1, 1, 1).reverse().map(row => ({ ...row, userId: 'same' }));
  expect(allocateByWeight(2, bids, 'test').map(row => row.messageIds)).toEqual([['message-1'], ['message-0']]);
  for (const empty of [weights(), weights(0, 0)]) expect(allocateByWeight(1, empty, '')).toEqual([]);
  expect(allocateByWeight(0, bids, '')).toEqual([]);
});

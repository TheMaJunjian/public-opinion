import type { Allocation } from './types.js';

interface Weight {
  userId: string;
  messageId: string;
  weight: number;
}

/** Allocate whole points by largest remainder, using message identity for
 * equal remainders. Keep per-message weights separate even for the same user. */
export function allocateByWeight(total: number, weights: readonly Weight[], reason: string): Allocation[] {
  if (total <= 0 || !weights.length) return [];
  const weightSum = weights.reduce((sum, w) => sum + BigInt(w.weight), 0n);
  if (weightSum === 0n) return [];
  const allocations = weights.map(w => ({
    userId: w.userId, amount: Number(BigInt(total) * BigInt(w.weight) / weightSum), reason, messageIds: [w.messageId],
  }));
  let remaining = total - allocations.reduce((sum, a) => sum + a.amount, 0);
  const order = weights.map((w, i) => ({
    i, remainder: BigInt(total) * BigInt(w.weight) % weightSum, id: w.messageId,
  })).sort((a, b) => a.remainder === b.remainder ? a.id.localeCompare(b.id) : a.remainder > b.remainder ? -1 : 1);
  for (const item of order) {
    if (!remaining) break;
    allocations[item.i]!.amount++;
    remaining--;
  }
  return allocations.filter(a => a.amount > 0);
}

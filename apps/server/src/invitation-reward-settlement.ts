import type { InvitationOutcome, InvitationVote } from '@gonglun/core';
import { DomainError, type Mutation } from './db.js';
import { paysReward, postInvitationClosing, reviewOutcome } from './invitation-ledger.js';
import { reviewTallies, rewardKey, type InvitationRecord } from './invitation-model.js';
import { loadRewards, refreshRewards, restrictedRewards, type RewardRecord } from './invitation-rewards.js';

type Request = InvitationOutcome | 'review';
type Receipt = { outcome: InvitationOutcome; items: RewardRecord[]; votes?: Record<InvitationVote, number> };

async function postReceipt(tx: Mutation, row: InvitationRecord, { items, outcome, votes }: Receipt) {
  const numbers = items.map(i => i.number);
  const shares = await tx.store.db.prepare(`SELECT number,"userId",amount FROM invitation_reward_shares
    WHERE "invitationId"=$1 AND number=ANY($2::smallint[]) ORDER BY "userId",number`)
    .all<{ number: number; userId: string; amount: number }>(row.id, numbers);
  const totals = new Map<number, number>(), members = new Map<string, number>();
  for (const share of shares) {
    totals.set(share.number, (totals.get(share.number) ?? 0) + share.amount);
    members.set(share.userId, (members.get(share.userId) ?? 0) + share.amount);
  }
  if (items.some(i => i.amount !== (totals.get(i.number) ?? 0)))
    throw new DomainError('分项出资与锁定金额不一致', 409);
  const amount = items.reduce((sum, item) => sum + item.amount, 0);
  const closeId = await postInvitationClosing(tx, row, outcome, amount,
    Array.from(members, ([userId, amount]) => ({ userId, amount })), votes, numbers);
  const closed = await tx.store.db.prepare(`UPDATE invitation_reward_items SET settlement=$3,outcome=$4,
    "closeId"=$5,"dueAt"=NULL WHERE "invitationId"=$1 AND number=ANY($2::smallint[])
    AND "closeId" IS NULL RETURNING number`).all(row.id, numbers, paysReward(outcome) ? 'paid' : 'refunded', outcome, closeId);
  if (closed.length !== items.length) throw new DomainError('所选问题已经结算', 409);
}

/** Batch simultaneous confirmations into a single financial receipt. Disputes
 * each have their own cutoff, eligible votes, quorum, and permanent count. */
async function settle(tx: Mutation, row: InvitationRecord, requests: { item: RewardRecord; requested: Request }[]) {
  if (!requests.length) throw new DomainError('当前没有需要结算的问题', 409);
  const voting = requests.some(({ item }) => item.reviewStartsAt);
  const tallies = voting ? await reviewTallies(tx.store, [row.id], undefined, true) : undefined;
  const candidates = requests.filter(r => r.requested === 'review' || paysReward(r.requested));
  const restricted = candidates.length && await restrictedRewards(tx.store, row, candidates.map(r => r.item));
  const receipts = new Map<string, Receipt>();
  for (const { item, requested } of requests) {
    const tally = tallies?.get(rewardKey(row.id, item.number));
    const votes = item.reviewStartsAt ? { pay: tally?.pay ?? 0, refund: tally?.refund ?? 0 } : undefined;
    if (tally) {
      await tx.store.db.prepare(`UPDATE invitation_reward_votes SET counted=NOT ("eventId"=ANY($3::text[]))
        WHERE "invitationId"=$1 AND number=$2 AND counted IS NULL`).run(row.id, item.number, [...tally.excluded]);
    }
    let outcome = requested === 'review' ? reviewOutcome(votes!) : requested;
    if (paysReward(outcome) && restricted && restricted.has(item.number)) outcome = 'restricted';
    const key = votes ? String(item.number) : outcome;
    const receipt = receipts.get(key) ?? { outcome, items: [], votes };
    receipt.items.push(item);
    receipts.set(key, receipt);
  }
  for (const receipt of receipts.values()) await postReceipt(tx, row, receipt);
  await refreshRewards(tx.store, row);
}

export async function closeRewards(tx: Mutation, row: InvitationRecord, requested: InvitationOutcome, numbers?: number[]) {
  if (!numbers && row.state === 'answered') throw new DomainError('请选择需要结算的问题', 409);
  const items = (await loadRewards(tx.store, row)).filter(i => !numbers || numbers.includes(i.number));
  if (items.some(i => i.closeId) || numbers && items.length !== numbers.length)
    throw new DomainError('所选问题已结算或不存在', 409);
  await settle(tx, row, items.map(item => ({ item, requested })));
}

export async function settleDueRewards(tx: Mutation, row: InvitationRecord, at: string) {
  const items = await loadRewards(tx.store, row);
  const due = items.filter(i => !i.closeId && i.dueAt && i.dueAt <= at);
  await settle(tx, row, due.map(item => ({ item, requested: item.settlement === 'disputed' ? 'review' :
    item.settlement === 'pending' ? 'unopposed' : 'unanswered' })));
}

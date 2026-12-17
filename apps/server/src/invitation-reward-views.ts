import type { InvitationMessage, InvitationReward } from '@gonglun/core';
import { now, type Store } from './db.js';
import { independentReviewer, reviewTallies, rewardKey, type Address, type InvitationRecord } from './invitation-model.js';
import type { RewardRecord } from './invitation-rewards.js';

type Detail = RewardRecord & { contributors: number; confirmations: number; mine: number | null; confirmed: boolean | null };
export type ItemTallies = Awaited<ReturnType<typeof reviewTallies>>;

/** Bounded to 12 rows per invitation. Personal columns are computed only for
 * the authenticated reader. No other member's share or decision is returned. */
export async function rewardPage(store: Store, rows: InvitationRecord[], viewer?: string) {
  const ids = rows.filter(row => row.rewardCount).map(row => row.id);
  const byId = new Map<string, Detail[]>(), addresses: Address[] = [];
  if (ids.length) {
    const rewards = await store.db.prepare(`SELECT i.*,COALESCE(s.contributors,0) AS contributors,
        COALESCE(s.confirmations,0) AS confirmations,s.mine,s.confirmed FROM invitation_reward_items i
      LEFT JOIN (
        SELECT "invitationId",number,count(*) AS contributors,count(*) FILTER (WHERE confirmed) AS confirmations,
          MAX(amount) FILTER(WHERE "userId"=$2) AS mine,BOOL_OR(confirmed) FILTER(WHERE "userId"=$2) AS confirmed
        FROM invitation_reward_shares WHERE "invitationId"=ANY($1::text[]) GROUP BY "invitationId",number
      ) s USING ("invitationId",number)
      WHERE i."invitationId"=ANY($1::text[]) ORDER BY i."invitationId",i.number`).all<Detail>(ids, viewer ?? null);
    for (const item of rewards) {
      const list = byId.get(item.invitationId) ?? [];
      list.push(item);
      byId.set(item.invitationId, list);
      if (item.answer) addresses.push(item.answer);
      if (item.supplement) addresses.push(item.supplement);
    }
  }
  return { byId, addresses };
}

const key = (ref: Address) => JSON.stringify([ref.messageId, ref.revision]);
export async function rewardView(store: Store, row: InvitationRecord, items: Detail[], viewer: string | undefined,
  publication: (ref: Address) => InvitationMessage, tallies: ItemTallies, full: boolean) {
  const at = now();
  const independent = full && !!viewer && row.settlement === 'disputed' && await independentReviewer(store, row, viewer);
  const deliveries = new Map<string, InvitationMessage>();
  const rewards: InvitationReward[] = items.map(item => {
    const votes = tallies.get(rewardKey(row.id, item.number));
    const refs = [item.answer, item.supplement].filter((ref): ref is Address => !!ref);
    const unavailable = !publication(row.target).text || refs.some(ref => !publication(ref).text);
    if (full) for (const ref of refs) {
      if (!row.answer || key(ref) !== key(row.answer)) deliveries.set(key(ref), publication(ref));
    }
    const canReview = !!(independent && !unavailable && !votes?.mine && item.settlement === 'disputed' &&
      item.reviewStartsAt && item.reviewStartsAt <= at && item.dueAt && item.dueAt > at);
    return {
      number: item.number, amount: item.amount, settlement: item.settlement, outcome: item.outcome ?? undefined,
      dueAt: item.dueAt ?? (item.closeId ? null : row.dueAt), reviewStartsAt: item.reviewStartsAt ?? undefined,
      supplemented: !!item.supplement, contributors: item.contributors, confirmations: item.confirmations,
      myShare: item.mine ?? undefined, confirmed: item.confirmed ?? undefined, canReview,
      votes: { pay: votes?.pay ?? 0, refund: votes?.refund ?? 0 }, myVote: votes?.mine, myVoteCounted: votes?.mineCounted,
      ...(unavailable && { unavailable: true }),
    };
  });
  return { rewards, ...(deliveries.size && { deliveries: [...deliveries.values()] }) };
}

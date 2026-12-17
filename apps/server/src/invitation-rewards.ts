import { rewardShares, type InvitationOutcome, type InvitationReward } from '@gonglun/core';
import { DomainError, type Store } from './db.js';
import { inaccessibleReferences } from './moderation-visibility.js';
import type { Address, InvitationRecord } from './invitation-model.js';

export interface RewardRecord {
  invitationId: string;
  number: number;
  amount: number;
  settlement: InvitationReward['settlement'];
  answer: Address | null;
  supplement: Address | null;
  objectionId: string | null;
  dueAt: string | null;
  reviewStartsAt: string | null;
  outcome: InvitationOutcome | null;
  closeId: string | null;
}

export async function allocateRewards(store: Store, row: InvitationRecord, userId: string, amount: number) {
  if (!row.rewardCount || !amount) return;
  const shares = rewardShares(amount, row.rewardCount, row.amount);
  await store.db.prepare(`WITH funding AS (
    INSERT INTO invitation_reward_shares("invitationId",number,"userId",amount)
      SELECT $1,n,$2,share FROM unnest($3::integer[]) WITH ORDINALITY AS part(share,n) WHERE share>0
      RETURNING number,amount
    ) UPDATE invitation_reward_items i SET amount=i.amount+f.amount FROM funding f
      WHERE i."invitationId"=$1 AND i.number=f.number`).run(row.id, userId, shares);
}

export async function loadRewards(store: Store, row: InvitationRecord) {
  const items = await store.db.prepare(`SELECT * FROM invitation_reward_items
    WHERE "invitationId"=$1 ORDER BY number`).all<RewardRecord>(row.id);
  if (items.length !== row.rewardCount || items.reduce((sum, item) => sum + item.amount, 0) !== row.amount)
    throw new DomainError('逐项报酬与总出资不一致', 409);
  return items;
}

/** The header deadline is a scheduler cursor. Each command and decision uses
 * its own question's deadline, including unanswered siblings of closed items. */
export async function refreshRewards(store: Store, row: InvitationRecord) {
  const items = await loadRewards(store, row);
  const active = items.filter(i => !i.closeId);
  if (active.length) {
    if (active.some(i => !i.dueAt)) throw new DomainError('分项期限缺失', 409);
    row.dueAt = active.map(i => i.dueAt!).sort()[0]!;
    row.settlement = active.some(i => i.settlement === 'disputed') ? 'disputed' :
      active.some(i => i.settlement === 'pending') ? 'pending' : 'locked';
    return;
  }
  row.dueAt = null;
  const paid = items.filter(i => i.settlement === 'paid').length;
  row.settlement = !row.amount ? 'none' : paid === items.length ? 'paid' : paid ? 'mixed' : 'refunded';
  row.outcome = items.every(i => i.outcome === items[0]!.outcome) ? items[0]!.outcome : 'itemized';
}

/** An unavailable answer affects only questions that actually depended on
 * it. All questions share the same pinned original publication. */
export async function restrictedRewards(store: Store, row: InvitationRecord, items: RewardRecord[]) {
  const references = (item: RewardRecord) => [row.target, item.answer, item.supplement]
    .filter((ref): ref is Address => !!ref);
  const keys = await inaccessibleReferences(store, items.flatMap(references)
    .map(ref => ({ id: ref.messageId, revision: ref.revision })), undefined);
  return new Set(items.filter(item => references(item).some(ref => keys.has(JSON.stringify([ref.messageId, ref.revision]))))
    .map(item => item.number));
}

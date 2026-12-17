import type { InvitationOutcome } from '@gonglun/core';
import { DomainError, now, type Mutation, type Store } from './db.js';
import { inaccessibleReferences } from './moderation-visibility.js';
import { paysReward, postInvitationClosing, reviewOutcome } from './invitation-ledger.js';
import { closeRewards, settleDueRewards } from './invitation-reward-settlement.js';
import { reviewTallies, type InvitationRecord } from './invitation-model.js';

export async function saveInvitation(store: Store, row: InvitationRecord) {
  await store.db.prepare(`UPDATE response_invitations SET state=$2, settlement=$3, outcome=$4,
    amount=$5, answer=$6, supplement=$7, "dueAt"=$8, "reviewStartsAt"=$9 WHERE id=$1`)
    .run(row.id, row.state, row.settlement, row.outcome, row.amount, row.answer, row.supplement, row.dueAt, row.reviewStartsAt);
}
export async function restrictedDelivery(store: Store, row: InvitationRecord) {
  const refs = [row.target, row.answer, row.supplement].flatMap(ref =>
    ref ? [{ id: ref.messageId, revision: ref.revision }] : []);
  return (await inaccessibleReferences(store, refs, undefined)).size > 0;
}

/** This always runs under the journal lock. A terminal result clears the only
 * deadline, and every transfer is attributed to the immutable closing message. */
export async function finishInvitation(tx: Mutation, row: InvitationRecord, requested: InvitationOutcome | 'review') {
  if (row.outcome || !row.dueAt) throw new DomainError('这项邀请已经结算', 409);
  if (row.rewardCount) {
    if (row.state === 'answered' || requested === 'review') throw new DomainError('请按问题分别结算', 409);
    return closeRewards(tx, row, requested);
  }
  const store = tx.store;
  const tally = row.reviewStartsAt ? (await reviewTallies(store, [row.id])).get(row.id) : undefined;
  const payCount = tally?.pay ?? 0, refundCount = tally?.refund ?? 0;
  if (tally) {
    await store.db.prepare(`UPDATE invitation_events SET counted=NOT (id=ANY($2::text[]))
      WHERE "invitationId"=$1 AND vote IS NOT NULL`).run(row.id, [...tally.excluded]);
  }
  const votes = row.reviewStartsAt ? { pay: payCount, refund: refundCount } : undefined;
  let outcome = requested === 'review' ? reviewOutcome(votes!) : requested;
  if (paysReward(outcome) && await restrictedDelivery(store, row)) outcome = 'restricted';
  const contributions = await store.db.prepare(`SELECT "userId",amount FROM invitation_contributions
    WHERE "invitationId"=$1 AND amount>0 ORDER BY "userId"`).all<{userId: string; amount: number}>(row.id);
  await postInvitationClosing(tx, row, outcome, row.amount, contributions, votes);
  row.settlement = row.amount ? (paysReward(outcome) ? 'paid' : 'refunded') : 'none';
  row.outcome = outcome;
  row.dueAt = null;
}

export async function settleInvitations(tx: Mutation, at = now()) {
  // Bound tick work even after an outage. Multiple application instances
  // serialize with signed commands before re-reading these rows.
  const rows = await tx.store.db.prepare(`SELECT * FROM response_invitations
    WHERE "dueAt"<=$1 ORDER BY "dueAt",id LIMIT 50`).all<InvitationRecord>(at);
  for (const row of rows) {
    if (row.rewardCount && row.state === 'answered') {
      await settleDueRewards(tx, row, at);
    } else if (row.settlement === 'disputed') {
      await finishInvitation(tx, row, 'review');
    } else if (row.settlement === 'pending') {
      await finishInvitation(tx, row, 'unopposed');
    } else {
      row.state = row.state === 'promised' ? 'overdue' : row.state === 'funding' ? 'unfunded' : 'expired';
      await finishInvitation(tx, row, row.state);
    }
    await saveInvitation(tx.store, row);
  }
  return rows.length;
}

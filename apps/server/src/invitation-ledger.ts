import { bindRoles, invitationLimits, type InvitationOutcome, type InvitationVote } from '@gonglun/core';
import { DomainError, type Mutation } from './db.js';
import type { InvitationRecord } from './invitation-model.js';

type Votes = Record<InvitationVote, number>;
export function reviewOutcome({ pay, refund }: Votes): InvitationOutcome {
  if (pay + refund < invitationLimits.minimumReviews || pay === refund) return 'no-majority';
  return pay > refund ? 'review-pay' : 'review-refund';
}

export function paysReward(outcome: InvitationOutcome) {
  return outcome === 'confirmed' || outcome === 'unopposed' || outcome === 'review-pay';
}

/** Post one immutable receipt for the exact shares being released. The caller
 * has checked public evidence and owns the serialized journal transaction. */
export async function postInvitationClosing(tx: Mutation, row: InvitationRecord, outcome: InvitationOutcome,
  amount: number, contributions: { userId: string; amount: number }[], votes?: Votes, itemNumbers?: number[]) {
  if (contributions.reduce((sum, c) => sum + c.amount, 0) !== amount)
    throw new DomainError('邀请出资记录与锁定金额不一致', 409);
  const pay = paysReward(outcome);
  const closing = await tx.create('system', [
    { id: 'relation', type: 'relation', relation: 'invite-close', roles: bindRoles({ target: [{ messageId: row.id, revision: 1 }] }) },
    { id: 'data', type: 'data', value: { outcome, amount, recipient: pay ? row.inviteeId : null,
      ...(itemNumbers && { itemNumbers }), ...(votes && { votes }) } },
  ]);
  const label = row.policy.pricing === 'deposit' ? '联系押金' : '邀答报酬';
  for (const c of contributions) {
    await tx.store.ledger(c.userId, closing.id, pay ? 0 : c.amount, -c.amount, label + (pay ? '支付' : '退回'), true);
  }
  if (pay && amount) await tx.store.ledger(row.inviteeId, closing.id, amount, 0, label + '收入', true);
  await tx.store.db.prepare(`INSERT INTO invitation_events(id,"invitationId","actorId",action,"createdAt",amount,"perItem")
    VALUES($1,$2,'system','invite-close',$3,$4,$5)`).run(closing.id, row.id, closing.createdAt,
      itemNumbers ? amount : null, !!itemNumbers);
  return closing.id;
}

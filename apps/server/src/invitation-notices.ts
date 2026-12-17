import type { InvitationAction, Message } from '@gonglun/core';
import type { Store } from './db.js';
import { dataOf } from './economy.js';
import { eventItemNumbers } from './invitation-items.js';
import { invitationById, isInvitation } from './invitation-model.js';

/** Use validated events, never a user-supplied recipient or notification receipt.
 * Ordinary reply notifications can coexist with the invitation in the same row. */
export async function invitationNotice(store: Store, message: Message) {
  if (!isInvitation(message.parts)) return;
  const event = await store.db.prepare(`SELECT "invitationId",action,delivered FROM invitation_events WHERE id=$1`)
    .get<{invitationId: string; action: InvitationAction; delivered: boolean}>(message.id);
  if (!event) return;
  const { action, invitationId, delivered } = event;
  const row = await invitationById(store, invitationId);
  const numbers = row.rewardCount ? eventItemNumbers(message) : undefined;
  const notice = (label: string, recipients: string[], financial = false) =>
    ({ invitationId, inviteeId: row.inviteeId, question: row.target, label, recipients, financial,
      invitationItemNumber: numbers?.length === 1 ? numbers[0] : undefined });
  if (delivered) return notice(action === 'invite-support' ? '凑齐了报酬，请你回应' : '请你回应', [row.inviteeId]);
  // A supporter does not produce another ping. Financial outcomes are sent
  // once, by the closing record, even when it was a manual refund.
  if (action === 'invite-response' || action === 'invite-support' || action === 'invite-review' ||
      action === 'invite-return' || action === 'invite-confirm' ||
      action === 'invite-decline' && row.amount > 0) return notice('', []);
  if (action === 'invite-close' && (row.outcome === 'declined' && !row.amount || row.outcome === 'returned' && !row.amount))
    return notice('', []);
  const label = numbers ? '第 ' + numbers.join('、') + ' 问' : '';
  if (action === 'invite-close' && numbers && row.amount) {
    // A later refund in the same tick cannot relabel this payment or notify
    // somebody whose share was only in another question.
    const receipt = dataOf(message);
    const paid = receipt.recipient === row.inviteeId;
    const members = await store.db.prepare(`SELECT DISTINCT "userId" FROM invitation_reward_shares
      WHERE "invitationId"=$1 AND number=ANY($2::smallint[])`).all<{userId: string}>(row.id, numbers);
    const recipients = members.map(m => m.userId);
    if (row.state !== 'answered' && !recipients.includes(row.inviterId)) recipients.push(row.inviterId);
    if (row.state === 'answered' || row.state === 'overdue') recipients.push(row.inviteeId);
    return notice(label + '报酬已' + (paid ? '支付' : '退回') + ' ' + receipt.amount + ' 点', recipients, true);
  }
  const members = await store.db.prepare('SELECT "userId",amount FROM invitation_contributions WHERE "invitationId"=$1')
    .all<{userId: string; amount: number}>(invitationId);
  const all = members.map(m => m.userId);
  if (action === 'invite-close') {
    const paid = row.settlement === 'paid';
    const what = row.policy.pricing === 'deposit' ? '联系押金' : '邀答报酬';
    const label = row.amount ? (row.state === 'declined' ? '邀请已婉拒，' : '') + what + (paid ? '已支付' : '已退回') :
      row.state === 'overdue' ? '回应承诺已逾期' : row.state === 'unfunded' ? '邀答报酬未凑齐' : '邀请已到期';
    const recipients = members.filter(m => m.amount || m.userId === row.inviterId).map(m => m.userId);
    if (row.state === 'answered' || row.state === 'overdue') recipients.push(row.inviteeId);
    return notice(label, recipients, row.amount > 0);
  }
  if (action === 'invite-dispute') return notice(label ? '对' + label + '提出了异议' : '提出了履约异议', [...all, row.inviteeId]);
  if (action === 'invite-accept') return notice('已承诺回应', all);
  if (action === 'invite-decline') return notice('婉拒了邀请', all);
  if (label) return notice((action === 'supplement' ? '补答了' : '回应了') + label, all);
  return notice(action === 'supplement' ? '提交了补答' : '回应了邀请', all);
}

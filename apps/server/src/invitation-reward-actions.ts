import { z } from 'zod';
import { invitationLimits as limits, type Message } from '@gonglun/core';
import { DomainError, type Mutation, type Store } from './db.js';
import {
  addHours, independentReviewer, recordInvitation, type Address, type InvitationRecord,
} from './invitation-model.js';
import { itemNumbersSchema } from './invitation-items.js';
import { loadRewards, refreshRewards, restrictedRewards, type RewardRecord } from './invitation-rewards.js';
import { closeRewards } from './invitation-reward-settlement.js';

const selection = z.object({ itemNumbers: itemNumbersSchema.unwrap() }).strict();
const reason = z.string().trim().min(1).max(3000);

function selected(items: RewardRecord[], numbers: number[], at: string) {
  const chosen = items.filter(i => numbers.includes(i.number));
  if (chosen.length !== numbers.length) throw new DomainError('请选择本次邀请中存在且不重复的问题编号');
  if (chosen.some(i => i.closeId || i.dueAt && i.dueAt <= at))
    throw new DomainError('所选问题已结算或期限已过，请刷新后重选', 409);
  return chosen;
}

export async function submitRewardAnswer(store: Store, row: InvitationRecord, at: string,
  source: Address, numbers?: number[]) {
  if (!numbers?.length) throw new DomainError('请为本次回答至少对应一个问题');
  if (!['open','promised','answered'].includes(row.state)) throw new DomainError('这项邀请现在不能提交回答', 409);
  const chosen = selected(await loadRewards(store, row), numbers, at);
  if (chosen.every(i => i.settlement === 'disputed')) {
    if (chosen.some(i => !i.reviewStartsAt || at >= i.reviewStartsAt || i.supplement || i.answer?.messageId === source.messageId))
      throw new DomainError('请选择仍在补答期且尚未补答的问题，另发一条补充说明', 409);
    await store.db.prepare(`UPDATE invitation_reward_items SET supplement=$3
      WHERE "invitationId"=$1 AND number=ANY($2::smallint[])`).run(row.id, numbers, source);
    return 'supplement';
  }
  if (chosen.some(i => i.settlement !== 'locked' || i.answer))
    throw new DomainError('只能继续回答未答的问题，有异议的问题请单独补答', 409);
  if (!row.answer) {
    // Preserve the agreed invitation/promise deadline for every missing answer.
    await store.db.prepare('UPDATE invitation_reward_items SET "dueAt"=$2 WHERE "invitationId"=$1').run(row.id, row.dueAt);
    row.answer = source;
    row.state = 'answered';
  }
  await store.db.prepare(`UPDATE invitation_reward_items SET answer=$3,settlement='pending',"dueAt"=$4
    WHERE "invitationId"=$1 AND number=ANY($2::smallint[])`).run(row.id, numbers, source, addHours(at, limits.objectionHours));
  await refreshRewards(store, row);
  return 'answer';
}

type Decision = 'invite-dispute' | 'invite-confirm' | 'invite-return' | 'invite-review';
export function isRewardDecision(action: string): action is Decision {
  return ['invite-dispute','invite-confirm','invite-return','invite-review'].includes(action);
}

export async function applyRewardDecision(tx: Mutation, row: InvitationRecord, message: Message, action: Decision,
  payload: unknown, text?: string) {
  const { store } = tx, { createdAt, authorId } = message;
  if (row.state !== 'answered') throw new DomainError('尚未提交回答', 409);
  const review = action === 'invite-review' ?
    selection.extend({ content: reason, vote: z.enum(['pay', 'refund']) }).parse(payload) : undefined;
  const dispute = action === 'invite-dispute' ? selection.extend({ content: reason }).parse(payload) : undefined;
  const numbers = (review ?? dispute ?? selection.parse(payload)).itemNumbers;
  const chosen = selected(await loadRewards(store, row), numbers, createdAt);
  if ((review || dispute) && (review ?? dispute)!.content !== text?.trim()) throw new DomainError('请公开说明具体理由');
  if (action === 'invite-return') {
    if (row.inviteeId !== authorId) throw new DomainError('只有受邀人本人可以操作', 403);
    await recordInvitation(store, row, message, action);
    await closeRewards(tx, row, 'returned', numbers);
    return;
  }
  if (review) {
    if (chosen.some(i => i.settlement !== 'disputed' || !i.reviewStartsAt || createdAt < i.reviewStartsAt) ||
        !await independentReviewer(store, row, authorId) ||
        await store.db.prepare(`SELECT 1 FROM invitation_reward_votes WHERE "invitationId"=$1
          AND number=ANY($2::smallint[]) AND "actorId"=$3`).get(row.id, numbers, authorId))
      throw new DomainError('尚未进入裁决期、已表决或你不具备独立裁决资格', 403);
    if ((await restrictedRewards(store, row, chosen)).size) throw new DomainError('所选问题的相关内容暂时无法公开查阅', 409);
    await recordInvitation(store, row, message, action, review.vote);
    await store.db.prepare(`INSERT INTO invitation_reward_votes("invitationId",number,"actorId","eventId")
      SELECT $1,n,$3,$4 FROM unnest($2::smallint[]) n`).run(row.id, numbers, authorId, message.id);
    return;
  }
  if (chosen.some(i => i.settlement !== 'pending')) throw new DomainError('请选择已有回答且仍在确认期的问题', 409);
  const mine = await store.db.prepare(`SELECT confirmed FROM invitation_reward_shares
    WHERE "invitationId"=$1 AND number=ANY($2::smallint[]) AND "userId"=$3`)
    .all<{confirmed: boolean}>(row.id, numbers, authorId);
  if (mine.length !== numbers.length) throw new DomainError('只能确认或质疑自己实际出资的问题', 403);
  if (mine.some(s => s.confirmed)) throw new DomainError('你已确认过所选问题，请刷新后重选', 409);
  await recordInvitation(store, row, message, action);
  if (action === 'invite-dispute') {
    const starts = addHours(createdAt, limits.supplementHours);
    await store.db.prepare(`UPDATE invitation_reward_items SET settlement='disputed',"objectionId"=$3,
      "reviewStartsAt"=$4,"dueAt"=$5 WHERE "invitationId"=$1 AND number=ANY($2::smallint[])`)
      .run(row.id, numbers, message.id, starts, addHours(starts, limits.reviewHours));
    await refreshRewards(store, row);
    return;
  }
  if ((await restrictedRewards(store, row, chosen)).size) throw new DomainError('暂时无法核对所选问题的回答', 409);
  await store.db.prepare(`UPDATE invitation_reward_shares SET confirmed=TRUE WHERE "invitationId"=$1
    AND number=ANY($2::smallint[]) AND "userId"=$3`).run(row.id, numbers, authorId);
  const ready = await store.db.prepare(`SELECT number FROM invitation_reward_shares WHERE "invitationId"=$1
    AND number=ANY($2::smallint[]) GROUP BY number HAVING bool_and(confirmed)`).all<{number: number}>(row.id, numbers);
  if (ready.length) await closeRewards(tx, row, 'confirmed', ready.map(i => i.number));
}

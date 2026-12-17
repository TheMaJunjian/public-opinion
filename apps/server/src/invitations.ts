import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  depositRetentionLabel, invitationLimits as limits, relations, rewardMinimum, type InvitationAction, type InvitationVote, type Message,
} from '@gonglun/core';
import { DomainError, type Mutation } from './db.js';
import {
  addHours, contributionSchema, invitationById, invitationText, isInvitation, mayReview, policySchema, recordInvitation, requireContact,
  requirePublication, whole, type Address, type InvitationRecord,
} from './invitation-model.js';
import { checkItemFragments, checkItemNumbers, itemNumbersSchema } from './invitation-items.js';
import { allocateRewards } from './invitation-rewards.js';
import { applyRewardDecision, isRewardDecision, submitRewardAnswer } from './invitation-reward-actions.js';
import { finishInvitation, restrictedDelivery, saveInvitation } from './invitation-settlement.js';

const input = z.object({
  inviteeId: z.string().min(1).max(100), policy: policySchema, amount: contributionSchema,
  requirement: z.enum(['answer', 'evidence']), termsVersion: z.union([z.literal(limits.version), z.literal(limits.itemVersion)]),
}).strict();
const reason = z.string().trim().min(1).max(3000);
const empty = z.object({}).strict();

async function start(tx: Mutation, message: Message, target: Address, payload: unknown) {
  const store = tx.store, { authorId, createdAt, id } = message;
  const { inviteeId, policy, amount, requirement, termsVersion } = input.parse(payload);
  const rewardCount = termsVersion === limits.itemVersion ? relations(message)[0]!.roles.questions?.length ?? 0 : null;
  if (rewardCount !== null && (rewardCount < 2 || policy.pricing !== 'reward'))
    throw new DomainError('逐项结算仅适用于至少两问的报酬邀请');
  const current = await requireContact(store, inviteeId, authorId, target.messageId);
  if (!isDeepStrictEqual(current, policy)) throw new DomainError('对方已修改联系条件，请重新确认', 409, 'CONTACT_CHANGED');
  if (policy.pricing === 'deposit' && (amount !== policy.minimum || requirement !== 'answer'))
    throw new DomainError('联系押金须按公示金额锁定，不能附加委托或报酬');
  const duplicate = await store.db.prepare(`SELECT id FROM response_invitations
    WHERE "questionId"=$1 AND revision=$2 AND "inviteeId"=$3`).get(target.messageId, target.revision, inviteeId);
  if (duplicate) throw new DomainError('这位与会者已收到同一版本的邀请，请查看进度或加入已有邀请', 409, 'INVITATION_EXISTS');
  const rate = await store.db.prepare(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE "inviteeId"=$2) AS direct
    FROM response_invitations WHERE "inviterId"=$1 AND "createdAt">$3`)
    .get<{total: number; direct: number}>(authorId, inviteeId, addHours(createdAt, -24));
  if (rate!.total >= limits.perDay || rate!.direct >= limits.perPersonPerDay)
    throw new DomainError('最近 24 小时发出的邀请已达上限，请稍后再试', 429);
  const reference = await requirePublication(store, target, authorId);
  await checkItemFragments(store, relations(message)[0]!, reference);
  // Account creation and invitation publication share the serialized journal
  // transaction. Never compare the database clock with the application clock.
  const row = (await store.db.prepare(`INSERT INTO response_invitations
    (id,"inviterId","inviteeId","questionId",revision,target,policy,requirement,state,settlement,"createdAt","dueAt","reviewerCutoff","rewardCount")
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'funding','none',$9,$10,(SELECT max(position) FROM users),$11) RETURNING *`)
    .get<InvitationRecord>(id, authorId, inviteeId, reference.messageId, reference.revision, reference,
      policy, requirement, createdAt, addHours(createdAt, limits.requestHours), rewardCount))!;
  if (rewardCount) await store.db.prepare(`INSERT INTO invitation_reward_items("invitationId",number)
    SELECT $1,n FROM generate_series(1,$2::integer) n`).run(id, rewardCount);
  return row;
}

async function contribute(tx: Mutation, row: InvitationRecord, message: Message, amount: number) {
  const { authorId } = message, store = tx.store;
  if (!['open','funding','promised'].includes(row.state)) throw new DomainError('这项邀请已停止接受支持', 409);
  const first = message.id === row.id;
  if (!first) {
    await requireContact(store, row.inviteeId, authorId, row.questionId, row.inviterId);
    if (row.policy.pricing === 'deposit' && amount) throw new DomainError('联系押金不能追加出资');
    if (await store.db.prepare('SELECT 1 FROM invitation_contributions WHERE "invitationId"=$1 AND "userId"=$2').get(row.id, authorId))
      throw new DomainError('你已经参与了这项邀请', 409);
  }
  if (row.amount + amount > limits.maxAmount) throw new DomainError('出资总额超过本次邀请上限');
  await store.db.prepare('INSERT INTO invitation_contributions("invitationId","userId",amount) VALUES($1,$2,$3)')
    .run(row.id, authorId, amount);
  if (amount > 0) {
    await store.ledger(authorId, message.id, -amount, amount, row.policy.pricing === 'deposit' ? '联系押金锁定' : '邀答报酬锁定');
    await allocateRewards(store, row, authorId, amount);
    row.amount += amount;
    row.settlement = 'locked';
  }
  if (row.state !== 'funding' || row.amount < rewardMinimum(row.policy, row.rewardCount ?? 0)) return false;
  // Only crossing this threshold delivers an invitation. Further support is silent.
  row.state = 'open';
  row.dueAt = addHours(message.createdAt, limits.requestHours);
  return true;
}

function requireInvitee(row: InvitationRecord, message: Message) {
  if (row.inviteeId !== message.authorId) throw new DomainError('只有受邀人本人可以操作', 403);
}
function check(condition: boolean, error: string): asserts condition {
  if (!condition) throw new DomainError(error, 409);
}

/** All entry points (including raw /messages) pass through here. Metadata
 * alone, an ordinary reply or a notification can never advance an invitation. */
export async function applyInvitation(tx: Mutation, message: Message) {
  if (!isInvitation(message.parts)) return;
  const { authorId, createdAt } = message, store = tx.store;
  const parts = relations(message), part = parts[0]!;
  const data = message.parts.filter(p => p.type === 'data');
  const text = message.parts.filter(p => p.type === 'text');
  const hasReason = part.relation === 'invite-dispute' || part.relation === 'invite-review';
  const answering = part.relation === 'reply';
  const allowedRoles = answering ? ['source', 'target', 'invitation', 'answers'] :
    part.relation === 'invite-response' ? ['target', 'questions'] : ['target'];
  if (parts.length !== 1 || part.reason || data.length !== 1 || text.length !== Number(hasReason) ||
      message.parts.length !== 2 + text.length || part.roles.target?.length !== 1 ||
      Object.keys(part.roles).some(role => !allowedRoles.includes(role)) ||
      answering && (part.roles.source?.length !== 1 || part.roles.invitation?.length !== 1))
    throw new DomainError('邀请必须是独立的关系消息，并指向一个明确目标');
  const { uiType, ...payload } = z.object({ uiType: z.string().optional() }).passthrough().parse(data[0]!.value);
  if (uiType !== undefined && uiType !== part.relation.toUpperCase().replace('-', '_'))
    throw new DomainError('邀请操作类型不一致');
  const ref = part.roles.target[0]!.reference as Address;
  const invite = answering ? part.roles.invitation![0]!.reference : ref;
  if (part.relation === 'invite-close') throw new DomainError('邀请结算由系统执行', 403);
  if (part.relation !== 'invite-response' && (!whole(invite) || invite.revision !== 1))
    throw new DomainError('请选择完整的邀请记录');
  const row = part.relation === 'invite-response'
    ? await start(tx, message, ref, payload)
    : await invitationById(store, invite.messageId);
  // After a partial answer only the selected questions' deadlines govern the command.
  check(!!row.dueAt && (createdAt < row.dueAt || !!row.rewardCount && row.state === 'answered'),
    '操作期限已过或邀请已经结束，请刷新进度');
  if (row.rewardCount && isRewardDecision(part.relation)) {
    await applyRewardDecision(tx, row, message, part.relation, payload, text[0]?.text);
    await saveInvitation(store, row);
    return;
  }
  let action = part.relation as InvitationAction;
  let amount: number | null = null, vote: InvitationVote | null = null, delivered = false;
  let close: 'declined' | 'returned' | 'confirmed' | undefined;

  switch (part.relation) {
    case 'invite-response':
    case 'invite-support':
      if (part.relation === 'invite-response') amount = input.parse(payload).amount;
      else if (row.rewardCount) {
        const support = z.object({ amount: contributionSchema, expectedAmount: contributionSchema.optional() }).strict().parse(payload);
        if (support.amount && support.expectedAmount !== row.amount)
          throw new DomainError('出资总额已变化，请刷新并重新核对每问的份额', 409);
        amount = support.amount;
      } else amount = z.object({ amount: contributionSchema }).strict().parse(payload).amount;
      delivered = await contribute(tx, row, message, amount);
      break;
    case 'invite-accept':
    case 'invite-decline':
      requireInvitee(row, message);
      empty.parse(payload);
      check(row.state === 'open', '只有待回应的邀请可以承诺或婉拒');
      if (part.relation === 'invite-accept') {
        row.state = 'promised';
        row.dueAt = addHours(createdAt, limits.promiseHours);
      } else {
        row.state = 'declined';
        close = 'declined';
      }
      break;
    case 'reply': {
      requireInvitee(row, message);
      const { retain, itemNumbers } = z.object({ retain: z.boolean().optional(), itemNumbers: itemNumbersSchema }).strict().parse(payload);
      if (itemNumbers?.length !== part.roles.answers?.length)
        throw new DomainError('每个问题编号都需要对应一段回答');
      await checkItemNumbers(store, row.id, itemNumbers);
      check(isDeepStrictEqual(row.target, ref), '回应必须对应受邀时的问题和版本');
      const source = await requirePublication(store, part.roles.source![0]!.reference, authorId, true);
      check(source.messageId !== row.questionId, '不能把问题本身作为回答');
      await checkItemFragments(store, part, source, retain);
      if (row.rewardCount) {
        check(retain === undefined, '逐项报酬不适用联系押金');
        action = await submitRewardAnswer(store, row, createdAt, source, itemNumbers);
      } else if (row.settlement === 'disputed') {
        check(!!row.reviewStartsAt && createdAt < row.reviewStartsAt && !row.supplement, '补答期限已过或已经补答');
        check(source.messageId !== row.answer?.messageId && !retain, '请另发一条补充说明');
        row.supplement = source;
        action = 'supplement';
      } else {
        check(row.state === 'open' || row.state === 'promised', '这项邀请现在不能提交回答');
        check(!retain || row.policy.pricing === 'deposit', '只有联系押金可以说明扣留原因');
        if (retain) {
          // Keep the reason in reviewed public text, never in unmoderated metadata.
          const body = invitationText(await store.message(source.messageId, source.revision), source);
          const [response, explanation, ...rest] = body?.split(depositRetentionLabel) ?? [];
          check(!!response?.trim() && !!explanation?.trim() && !rest.length, '请在公开回应中说明申请保留押金的理由');
        }
        row.answer = source;
        row.state = 'answered';
        action = 'answer';
        if (!row.amount) row.dueAt = null;
        else if (row.policy.pricing === 'deposit' && !retain) close = 'returned';
        else {
          row.settlement = 'pending';
          row.dueAt = addHours(createdAt, limits.objectionHours);
        }
      }
      break;
    }
    case 'invite-return':
      requireInvitee(row, message);
      empty.parse(payload);
      check(['pending','disputed'].includes(row.settlement), '当前没有可以退回的出资');
      close = 'returned';
      break;
    case 'invite-confirm':
    case 'invite-dispute': {
      check(row.settlement === 'pending', '当前不在履约确认期');
      const contribution = await store.db.prepare(`SELECT confirmed FROM invitation_contributions
        WHERE "invitationId"=$1 AND "userId"=$2 AND amount>0`).get(row.id, authorId);
      if (!contribution) throw new DomainError('只有实际出资人可以确认或提出异议', 403);
      check(!contribution.confirmed, '你已确认履约');
      if (part.relation === 'invite-confirm') {
        empty.parse(payload);
        check(!await restrictedDelivery(store, row), '暂时无法核对这项邀请的回答');
        await store.db.prepare('UPDATE invitation_contributions SET confirmed=TRUE WHERE "invitationId"=$1 AND "userId"=$2').run(row.id, authorId);
        if (!await store.db.prepare('SELECT 1 FROM invitation_contributions WHERE "invitationId"=$1 AND amount>0 AND NOT confirmed').get(row.id))
          close = 'confirmed';
      } else {
        const { content, itemNumbers } = z.object({ content: reason, itemNumbers: itemNumbersSchema }).strict().parse(payload);
        await checkItemNumbers(store, row.id, itemNumbers);
        check(text[0]!.text.trim() === content, '请公开说明具体异议');
        row.settlement = 'disputed';
        row.reviewStartsAt = addHours(createdAt, limits.supplementHours);
        row.dueAt = addHours(row.reviewStartsAt, limits.reviewHours);
      }
      break;
    }
    case 'invite-review': {
      const decision = z.object({ content: reason, vote: z.enum(['pay','refund']), itemNumbers: itemNumbersSchema }).strict().parse(payload);
      await checkItemNumbers(store, row.id, decision.itemNumbers);
      check(text[0]!.text.trim() === decision.content, '请公开说明裁决理由');
      if (!await mayReview(store, row, authorId, createdAt))
        throw new DomainError('尚未进入裁决期、已表决或你不具备独立裁决资格', 403);
      check(!await restrictedDelivery(store, row), '相关内容暂时无法公开查阅');
      vote = decision.vote;
      break;
    }
    default: throw new DomainError('未知的邀请操作');
  }
  await recordInvitation(store, row, message, action, vote, amount, delivered);
  if (close) await finishInvitation(tx, row, close);
  await saveInvitation(store, row);
}

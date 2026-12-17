import { z } from 'zod';
import {
  defaultContactPolicy, invitationActions, invitationLimits, type InvitationAction, type ContactPolicy, type InvitationMessage,
  type InvitationOutcome, type InvitationRequirement, type InvitationSettlement, type InvitationState,
  type Message, type Part, type Reference, type InvitationVote,
} from '@gonglun/core';
import { DomainError, type Store } from './db.js';
import { feedContent } from './feed-index.js';
import { visiblePreviews } from './feed.js';
import { inaccessibleReferences } from './moderation-visibility.js';

export type Address = InvitationMessage['reference'];
export interface InvitationRecord {
  id: string;
  inviterId: string;
  inviteeId: string;
  questionId: string;
  revision: number;
  target: Address;
  policy: ContactPolicy;
  requirement: InvitationRequirement;
  state: InvitationState;
  settlement: InvitationSettlement;
  outcome: InvitationOutcome | null;
  amount: number;
  answer: Address | null;
  supplement: Address | null;
  reviewStartsAt: string | null;
  createdAt: string;
  dueAt: string | null;
  position: number;
  reviewerCutoff: number | null;
  rewardCount: number | null;
}
export const contributionSchema = z.number().int().min(0).max(invitationLimits.maxAmount);
export const policySchema = z.object({
  accepting: z.boolean(), pricing: z.enum(['reward', 'deposit']), minimum: contributionSchema,
  waiver: z.enum(['legitimate', 'interview', 'correction']), version: z.number().int().nonnegative(),
}).strict().refine(p => p.pricing !== 'deposit' || p.minimum > 0, '联系押金须大于 0');
export async function contactPolicy(store: Store, userId: string): Promise<ContactPolicy> {
  return (await store.db.prepare('SELECT policy FROM contact_policies WHERE "userId"=$1')
    .get<{policy: ContactPolicy}>(userId))?.policy ?? defaultContactPolicy;
}
export async function requireContact(store: Store, invitee: string, sender: string, target: string, originalSender = sender) {
  if (sender === invitee) throw new DomainError('不能邀请自己或支持发给自己的邀请');
  const policy = await contactPolicy(store, invitee);
  // Same error for unavailable accounts, private blocks and disabled invitations.
  const allowed = policy.accepting && await store.db.prepare(`SELECT 1 FROM users u
    WHERE u.id=$1 AND u.id<>'system' AND NOT EXISTS(SELECT 1 FROM disabled_accounts WHERE "userId"=u.id)
      AND NOT EXISTS(SELECT 1 FROM contact_blocks WHERE "userId"=u.id
        AND ("blockedId" IN ($2,$4) OR "blockedId"=(SELECT "authorId" FROM messages WHERE id=$3)))
      AND NOT EXISTS(SELECT 1 FROM personal_marks WHERE "authorId"=u.id AND "targetId"=$3 AND family='block' AND action='block')`)
    .get(invitee, sender, target, originalSender);
  if (!allowed) throw new DomainError('对方当前无法接收这项邀请', 403);
  return policy;
}
export function isInvitation(parts: Part[]) {
  return parts.some(p => p.type === 'relation' && (Object.hasOwn(invitationActions, p.relation) ||
    p.relation === 'reply' && Object.hasOwn(p.roles, 'invitation')));
}
export function whole(ref: Reference) {
  return !ref.memberId && !ref.partId && !ref.path && !ref.range;
}
export function invitationPassage(message: Message, ref: Reference) {
  const content = feedContent(message)?.content;
  if (!content || ref.context && (ref.context.kind !== 'MESSAGE' || ref.context.version?.corrections.length)) return null;
  if (whole(ref)) return { text: content, start: 0 };
  const part = message.parts.find(p => p.id === ref.partId);
  if (part?.type !== 'text' || ref.memberId || ref.path && (ref.path.length !== 1 || ref.path[0] !== 'text')) return null;
  const raw = ref.range ? part.text.slice(ref.range.start, ref.range.end) : part.text;
  const text = raw.trim();
  return text ? { text, start: (ref.range?.start ?? 0) + raw.length - raw.trimStart().length } : null;
}
export function invitationText(message: Message, ref: Reference) {
  return invitationPassage(message, ref)?.text ?? null;
}
export async function requirePublication(store: Store, ref: Reference, userId: string, own = false): Promise<Address> {
  const message = await store.message(ref.messageId);
  if (message.revision !== ref.revision)
    throw new DomainError('原文已更新，请查看新版本后再操作', 409);
  if (own && (message.authorId !== userId || !whole(ref)))
    throw new DomainError('只能提交本人发布的完整回答', 403);
  const { previews } = await visiblePreviews(store, userId, [message.id], [], 'direct');
  if (!previews.has(message.id) || !invitationText(message, ref))
    throw new DomainError('请选择可公开阅读的发言或原文片段');
  return { ...ref, revision: message.revision };
}
export const addHours = (time: string, hours: number) => new Date(Date.parse(time) + hours * 3_600_000).toISOString();

export async function invitationById(store: Store, id: string) {
  const row = await store.db.prepare('SELECT * FROM response_invitations WHERE id=$1').get<InvitationRecord>(id);
  if (!row) throw new DomainError('邀请不存在', 404);
  return row;
}
export async function recordInvitation(store: Store, row: InvitationRecord, message: Message, action: InvitationAction,
  vote: InvitationVote | null = null, amount: number | null = null, delivered = false) {
  await store.db.prepare(`INSERT INTO invitation_events(id,"invitationId","actorId",action,"createdAt",vote,amount,delivered,"perItem")
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`).run(message.id, row.id, message.authorId, action, message.createdAt,
      vote, amount, delivered, !!row.rewardCount);
}

export const rewardKey = (id: string, number: number) => JSON.stringify([id, number]);

/** While voting is open, a reason has to be publicly readable to count.
 * At settlement the journal transaction freezes eligibility for each vote. */
export async function reviewTallies(store: Store, ids: string[], viewer?: string, byQuestion = false) {
  type Tally = { pay: number; refund: number; mine?: InvitationVote; mineCounted?: boolean; excluded: Set<string> };
  type Review = { id: string; invitationId: string; number?: number; actorId: string; vote: InvitationVote; counted: boolean | null };
  const totals = new Map<string, Tally>();
  if (!ids.length) return totals;
  const votes = await store.db.prepare(byQuestion
    ? `SELECT e.id,v."invitationId",v.number,v."actorId",e.vote,v.counted
      FROM invitation_reward_votes v JOIN invitation_events e ON v."eventId"=e.id
      WHERE v."invitationId"=ANY($1::text[])`
    : `SELECT id,"invitationId","actorId",vote,counted FROM invitation_events
      WHERE "invitationId"=ANY($1::text[]) AND vote IS NOT NULL AND NOT "perItem"`).all<Review>(ids);
  const restricted = await inaccessibleReferences(store, votes.filter(v => v.counted === null)
    .map(v => ({ id: v.id, revision: 1 })), undefined);
  for (const vote of votes) {
    const key = vote.number ? rewardKey(vote.invitationId, vote.number) : vote.invitationId;
    const tally: Tally = totals.get(key) ?? { pay: 0, refund: 0, excluded: new Set() };
    const counted = vote.counted ?? !restricted.has(JSON.stringify([vote.id, 1]));
    if (vote.actorId === viewer) {
      tally.mine = vote.vote;
      tally.mineCounted = counted;
    }
    if (counted) tally[vote.vote]++;
    else tally.excluded.add(vote.id);
    totals.set(key, tally);
  }
  return totals;
}
// Independent of stake size. No interested party or account created after
// the invitation can take a seat, and only one reasoned vote per account counts.
export async function mayReview(store: Store, row: InvitationRecord, userId: string, now: string) {
  if (row.rewardCount || row.settlement !== 'disputed' || !row.reviewStartsAt || now < row.reviewStartsAt ||
      !row.dueAt || now >= row.dueAt) return false;
  return independentReviewer(store, row, userId);
}

export async function independentReviewer(store: Store, row: InvitationRecord, userId: string) {
  if (userId === row.inviteeId || userId === row.inviterId || userId === 'system') return false;
  return !!await store.db.prepare(`SELECT 1 FROM users u WHERE u.id=$1
    AND CASE WHEN $5::bigint IS NULL THEN u."createdAt"::timestamptz < $2::timestamptz ELSE u.position<=$5 END
    AND NOT EXISTS(SELECT 1 FROM messages WHERE id=$3 AND "authorId"=u.id)
    AND NOT EXISTS(SELECT 1 FROM invitation_contributions WHERE "invitationId"=$4 AND "userId"=u.id)
    AND NOT EXISTS(SELECT 1 FROM invitation_events WHERE "invitationId"=$4 AND "actorId"=u.id AND vote IS NOT NULL AND NOT "perItem")`)
    .get(userId, row.createdAt, row.questionId, row.id, row.reviewerCutoff);
}

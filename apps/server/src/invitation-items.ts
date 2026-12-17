import { z } from 'zod';
import {
  depositRetentionLabel, invitationLimits, relations, resolveReference, targets,
  type InvitationFragment, type InvitationItem, type Message, type RelationPart,
} from '@gonglun/core';
import { DomainError, type Store } from './db.js';
import { dataOf } from './economy.js';
import { invitationPassage, type Address } from './invitation-model.js';

export const itemNumbersSchema = z.array(z.number().int().min(1).max(invitationLimits.items))
  .min(1).max(invitationLimits.items).optional();

/** A number names a question in the original invitation, never a position
 * in a subsequently edited publication or the paginated event list. */
export async function checkItemNumbers(store: Store, invitationId: string, numbers?: number[]) {
  if (!numbers) return;
  const invitation = await store.message(invitationId, 1);
  const count = relations(invitation)[0]?.roles.questions?.length ?? 0;
  if (new Set(numbers).size !== numbers.length || numbers.some(n => n > count))
    throw new DomainError('请选择本次邀请中存在且不重复的问题编号');
}

/** Validate the canonical bindings for both UI commands and raw messages.
 * Other parts, alternate correction contexts and the deposit reason are
 * outside the text the two parties can compare on this invitation. */
export async function checkItemFragments(store: Store, relation: RelationPart, publication: Address, retain = false) {
  const questions = relation.relation === 'invite-response';
  const role = questions ? 'questions' : 'answers';
  if (!Object.hasOwn(relation.roles, role)) return;
  const refs = targets(relation, role);
  if (!refs.length || refs.length > invitationLimits.items) throw new DomainError('问题项数量超出范围');
  const message = await store.message(publication.messageId, publication.revision);
  const passage = invitationPassage(message, publication);
  if (!passage) throw new DomainError('原文暂不可见');
  const partId = publication.partId ?? message.parts.find(p => p.type === 'text' && p.text === passage.text)?.id;
  const end = passage.start + (retain ? passage.text.split(depositRetentionLabel)[0]! : passage.text).length;
  let previousEnd = passage.start;
  for (const ref of refs) {
    const range = ref.range;
    if (!range || !partId || ref.messageId !== publication.messageId || ref.revision !== publication.revision ||
        ref.partId !== partId || ref.memberId || ref.path && (ref.path.length !== 1 || ref.path[0] !== 'text') ||
        ref.context?.kind !== 'MESSAGE' || ref.context.version?.corrections.length ||
        range.start < passage.start || range.end > end)
      throw new DomainError('片段必须在本次邀答所用版本的正文范围内');
    const value = resolveReference(ref, () => message);
    if (typeof value !== 'string' || !value.trim() || value !== value.trim() ||
        /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(value))
      throw new DomainError('请选取完整的文字片段，去掉首尾空白');
    if (questions && range.start < previousEnd) throw new DomainError('请按原文顺序列出问题，片段不能重叠');
    previousEnd = range.end;
  }
}

/** Only called on immutable invitation events accepted by applyInvitation. */
export function eventItemNumbers(message: Message) {
  return dataOf(message).itemNumbers as number[] | undefined;
}

/** One bounded query for an entire inbox page, independent of event pagination.
 * The original messages already hold the signed, versioned fragment references.
 * No separate, potentially stale copy of questions or answers is stored. */
export async function invitationItems(store: Store, ids: string[]) {
  type Source = { invitationId: string; action: 'invite-response' | 'answer' | 'supplement'; body: string };
  const rows = await store.db.prepare(`SELECT e."invitationId",e.action,m.body
    FROM invitation_events e JOIN messages m ON m.id=e.id
    WHERE e."invitationId"=ANY($1::text[]) AND e.action IN ('invite-response','answer','supplement')
    ORDER BY e.position`).all<Source>(ids);
  const result = new Map<string, InvitationItem[]>();
  for (const { invitationId, action, body } of rows) {
    if (action !== 'invite-response' && !result.has(invitationId)) continue;
    const message = JSON.parse(body) as Message;
    const relation = relations(message)[0]!;
    if (action === 'invite-response') {
      const questions = targets(relation, 'questions') as InvitationFragment[];
      if (questions.length) result.set(invitationId, questions.map((question, index) => ({ question, number: index + 1 })));
    } else {
      const items = result.get(invitationId)!;
      const answers = targets(relation, 'answers') as InvitationFragment[];
      eventItemNumbers(message)?.forEach((number, index) => { items[number - 1]![action] = answers[index]; });
    }
  }
  return result;
}

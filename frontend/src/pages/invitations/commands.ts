import { translate } from '../../i18n/messages';
import { invitationLimits, type ContactCard, type InvitationRequirement, type InvitationVote, type Reference } from '@gonglun/core';
import { api } from '../../api';
import { messageTarget } from '../discussion/responsePlan';
import { textPartReference, type TextRange } from '../../utils/partSelection';
import type { Mark, PublishedDraft } from './fragmentDraft';

const target = (reference: Reference) => ({ kind: 'message' as const, messageId: reference.messageId, reference });
export function sendInvitation(owner: string, expectedRuleVersion: number, person: ContactCard, amount: number,
  requirement: InvitationRequirement, original: Reference | undefined, question: string,
  items?: { partId: string; ranges: TextRange[]; perItem?: boolean }) {
  return api.withDiscussionBatch(owner, async () => {
    const values = { recommendation: 1, expectedRuleVersion };
    const text = question.trim() ? await api.createMessage('root', { content: question.trim(), ...values }) : undefined;
    if (text && original) await api.createRelation('root', {
      ...values, relationType: 'REPLY', sourceMessageId: text.id, targetRefs: [target(original)],
    });
    if (!text && !original) throw new Error(translate('请先填写问题'));
    const publication = text ? { messageId: text.id, revision: 1 } : original!;
    const sent = await api.createRelation('root', {
      ...values, relationType: 'INVITE_RESPONSE', targetRefs: [text ? messageTarget({ id: text.id, revision: 1 }) : target(original!)],
      ...(items && { questionRefs: items.ranges.map(range =>
        textPartReference(publication.messageId, publication.revision!, items.partId, range)) }),
      payload: { inviteeId: person.id, amount, policy: person.policy, requirement,
        termsVersion: items?.perItem ? invitationLimits.itemVersion : invitationLimits.version },
    });
    return sent.id;
  });
}

export type InvitationIntent =
  | { type: 'ACCEPT' | 'DECLINE' }
  | { type: 'CONFIRM' | 'RETURN'; itemNumbers?: number[] }
  | { type: 'SUPPORT'; amount: number; expectedAmount?: number }
  | { type: 'ANSWER'; content: string; retain?: boolean; marks?: Mark[]; published?: PublishedDraft['source'] }
  | { type: 'DISPUTE'; content: string; itemNumbers?: number[] }
  | { type: 'REVIEW'; content: string; vote: InvitationVote; itemNumbers?: number[] };

export function sendAction(owner: string, id: string, expectedRuleVersion: number, intent: InvitationIntent) {
  return api.withDiscussionBatch(owner, async () => {
    const values = { recommendation: 1, expectedRuleVersion };
    const published = intent.type === 'ANSWER' ? intent.published : undefined;
    const source = intent.type === 'ANSWER' && !published
      ? await api.createMessage('root', { ...values, content: intent.content.trim() }) : undefined;
    const address = published ?? (source && { messageId: source.id, revision: 1, partId: 'body' });
    const marks = intent.type === 'ANSWER' ? intent.marks : undefined;
    const numbers = marks ? marks.map(m => m.number) : 'itemNumbers' in intent ? intent.itemNumbers : undefined;
    const related = numbers?.length ? { itemNumbers: numbers } : {};
    const payload = intent.type === 'ANSWER' ? { ...(intent.retain && { retain: true }), ...related }
      : intent.type === 'SUPPORT' ? { amount: intent.amount,
        ...(intent.expectedAmount !== undefined && { expectedAmount: intent.expectedAmount }) }
      : intent.type === 'REVIEW' ? { content: intent.content.trim(), vote: intent.vote, ...related }
      : intent.type === 'DISPUTE' ? { content: intent.content.trim(), ...related } : related;
    await api.createRelation('root', { ...values, relationType: 'INVITE_' + intent.type,
      ...(address && marks?.length && { answerRefs: marks.map(mark =>
        textPartReference(address.messageId, address.revision, address.partId, mark.range)) }),
      ...(published ? { sourceRefs: [{ messageId: published.messageId, revision: published.revision }] } : { sourceMessageId: source?.id }),
      targetRefs: [messageTarget({ id, revision: 1 })], payload });
  });
}

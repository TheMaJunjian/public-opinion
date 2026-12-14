import type { FeedPreview, Participation } from '@gonglun/core';

export function messageTarget(target: Pick<FeedPreview, 'id' | 'revision'>) {
  const reference = { messageId: target.id, revision: target.revision, context: { kind: 'MESSAGE' as const } };
  return { kind: 'message' as const, messageId: target.id, reference };
}

// The graph rehearsal and the paid batch must reference the same revision,
// including when a vote has no public reason or a reply is an author's recap.
export function responsePlan(action: Exclude<Participation, 'start'>, target: Pick<FeedPreview, 'id' | 'revision'>,
  sourceMessageId: string | undefined, points: number) {
  const type = { reply: 'REPLY', recap: 'REPLY', reference: 'REFERENCE', agree: 'AGREE', disagree: 'DISAGREE' } as const;
  return {
    relationType: type[action],
    ...(sourceMessageId && { sourceMessageId }),
    targetRefs: [messageTarget(target)],
    ...(action === 'recap' && { payload: { discussionNote: 'recap' as const } }),
    ...(action === 'agree' || action === 'disagree' ? { wager: points } : { recommendation: 1 }),
  };
}

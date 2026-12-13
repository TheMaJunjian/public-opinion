import { estimateUsageMs, participationCost, type DiscussionFollowState, type DiscussionTerms, type FeedPreview, type Participation, type Rules, type UsageEstimate } from '@gonglun/core';
import { api } from '../../api';
import type { CurrentRule } from '../../types';

export interface Draft { action: Participation; content: string; points: string; omitReason?: boolean; revision?: number }
export type PriceRules = Pick<DiscussionTerms, 'version' | 'protocolFee' | 'moderation'> & Partial<Pick<Rules, 'initialGrant'>>;
export const actionNames: Record<Participation, string> = {
  start: '发起讨论', reply: '回复', reference: '补充依据', agree: '支持', disagree: '反对', recap: '写小结',
};
export const isVote = (action: Participation) => action === 'agree' || action === 'disagree';
/** Quote, preview and submission must use exactly the same public text. */
export const publicText = (draft: Draft) => isVote(draft.action) && draft.omitReason ? '' : draft.content.trim();
export const reasonCost = (prices: PriceRules) =>
  participationCost('agree', true, 1, prices).total - participationCost('agree', false, 1, prices).total;

export function priceRules(rule: CurrentRule): PriceRules {
  const { protocolFee, moderation, initialGrant } = rule.parameters as Partial<Rules>;
  const amount = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (!amount(rule.version) || !amount(protocolFee) || !moderation || typeof moderation.enabled !== 'boolean'
    || moderation.enabled && (!amount(moderation.deposit) || !amount(moderation.fee))) throw new Error('收费规则不完整，暂时无法发布');
  return { version: rule.version, protocolFee: protocolFee!, moderation,
    initialGrant: amount(initialGrant) ? initialGrant : undefined };
}

export function waitText(missing: number, timer: UsageEstimate | null) {
  if (missing <= 0 || !timer) return '';
  const seconds = Math.ceil(estimateUsageMs(missing, timer) / 1000);
  if (seconds <= 0) return '正在同步余额';
  if (seconds >= 86400) return '预计需要一天以上';
  if (seconds >= 3600) return `约 ${Math.floor(seconds / 3600)} 小时 ${Math.floor(seconds % 3600 / 60)} 分钟`;
  return `约 ${seconds >= 60 ? `${Math.floor(seconds / 60)} 分 ` : ''}${seconds % 60 ? `${seconds % 60} 秒` : ''}`;
}

function messageTarget(target: FeedPreview) {
  const reference = { messageId: target.id, revision: target.revision, context: { kind: 'MESSAGE' as const } };
  return { kind: 'message' as const, messageId: target.id, reference };
}

export function changeFollow(owner: string, target: FeedPreview, expectedFollowState: DiscussionFollowState, rules: PriceRules) {
  return api.withDiscussionBatch(owner, () => api.createRelation('root', {
    expectedRuleVersion: rules.version, expectedFollowState, relationType: 'ATTENTION', recommendation: 1,
    payload: { subType: expectedFollowState === 'none' ? 'YES' : 'NO' }, targetRefs: [messageTarget(target)],
  }));
}

export function publishDraft(owner: string, draft: Draft, rules: PriceRules, target?: FeedPreview) {
  const { action } = draft, content = publicText(draft);
  const vote = isVote(action);
  if (action === 'start' ? !!target : !target) throw new Error('请选择发言对象');
  if (action === 'recap' && target?.author.id !== owner) throw new Error('只有发起人可发布这篇讨论的小结');
  if (!content && !vote) throw new Error('请填写正文');
  const points = Number(draft.points);
  if (vote && (!Number.isSafeInteger(points) || points < 1)) throw new Error('投入须为正整数');
  const expectedRuleVersion = rules.version;
  return api.withDiscussionBatch(owner, async () => {
    const text = content ? await api.createMessage('root', { content, recommendation: 1, expectedRuleVersion }) : null;
    if (!target) return text!.id;
    await api.createRelation('root', {
      expectedRuleVersion, relationType: action === 'recap' ? 'REPLY' : action.toUpperCase(),
      ...(text && { sourceMessageId: text.id }),
      targetRefs: [messageTarget(target)],
      ...(action === 'recap' && { payload: { discussionNote: 'recap' as const } }),
      ...(vote ? { wager: points } : { recommendation: 1 }),
    });
    return target.id;
  });
}

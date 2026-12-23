import { getLocale, systemLabel, translate } from '../../i18n/messages';
import { estimateUsageMs, participationCost, type DiscussionFollowState, type DiscussionTerms, type FeedPreview, type Participation, type Rules, type UsageEstimate } from '@gonglun/core';
import { api } from '../../api';
import type { CurrentRule } from '../../types';
import { messageTarget, responsePlan } from './responsePlan';

export interface Draft { action: Participation; content: string; points: string; omitReason?: boolean; revision?: number }
export type PriceRules = Pick<DiscussionTerms, 'version' | 'protocolFee' | 'moderation'> & Partial<Pick<Rules, 'initialGrant'>>;
export const actionNames: Record<Participation, string> = {
  get start() { return translate('发起讨论'); }, get reply() { return translate('回复'); }, get reference() { return translate('补充依据'); }, get agree() { return translate('支持'); }, get disagree() { return translate('反对'); }, get recap() { return translate('写小结'); },
};
export const isVote = (action: Participation) => action === 'agree' || action === 'disagree';

// Keep only the confirmed amounts and outcome, never draft text or the command.
// Recovered submissions have a fixed source-language notice instead.
export type PublicationReceipt = string | {
  action: Participation; total: number; wager: number; keepReason: boolean; stored: boolean;
};

export function publicationText(receipt: PublicationReceipt) {
  if (typeof receipt === 'string') return systemLabel(receipt);
  const { action, total, wager, keepReason, stored } = receipt;
  const notice = action === 'recap' ? translate('发起人小结已发布。') : action === 'start'
    ? translate('讨论已发布，本次共占用 {0} 点。', total)
    : translate('已公开发布。本次{0}{1}，共占用 {2} 点。', actionNames[action], isVote(action) ? translate(' {0} 点', wager) : '', total);
  return [notice, keepReason && translate('理由未发布。'),
    !stored ? translate('草稿未能更新，请勿重复发布。') : keepReason && translate('可在「回复」中继续编辑，另行发布时计费。')]
    .filter(Boolean).join(getLocale() === 'zh-CN' ? '' : ' ');
}

/** Quote, preview and submission must use exactly the same public text. */
export const publicText = (draft: Draft) => isVote(draft.action) && draft.omitReason ? '' : draft.content.trim();
export const reasonCost = (prices: PriceRules) =>
  participationCost('agree', true, 1, prices).total - participationCost('agree', false, 1, prices).total;

export function priceRules(rule: CurrentRule): PriceRules {
  const { protocolFee, moderation, initialGrant } = rule.parameters as Partial<Rules>;
  const amount = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (!amount(rule.version) || !amount(protocolFee) || !moderation || typeof moderation.enabled !== 'boolean'
    || moderation.enabled && (!amount(moderation.deposit) || !amount(moderation.fee))) throw new Error(translate('收费规则不完整，暂时无法发布'));
  return { version: rule.version, protocolFee: protocolFee!, moderation,
    initialGrant: amount(initialGrant) ? initialGrant : undefined };
}

export function waitText(missing: number, timer: UsageEstimate | null) {
  if (missing <= 0 || !timer) return '';
  const seconds = Math.ceil(estimateUsageMs(missing, timer) / 1000);
  if (seconds <= 0) return translate('正在同步余额');
  if (seconds >= 86400) return translate('预计需要一天以上');
  if (seconds >= 3600) return translate('约 {0} 小时 {1} 分钟', Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60));
  return translate('约 {0}{1}', seconds >= 60 ? translate('{0} 分 ', Math.floor(seconds / 60)) : '', seconds % 60 ? translate('{0} 秒', seconds % 60) : '');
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
  if (action === 'start' ? !!target : !target) throw new Error(translate('请选择发言对象'));
  if (action === 'recap' && target?.author.id !== owner) throw new Error(translate('只有发起人可发布这篇讨论的小结'));
  if (!content && !vote) throw new Error(translate('请填写正文'));
  const points = Number(draft.points);
  if (vote && (!Number.isSafeInteger(points) || points < 1)) throw new Error(translate('投入须为正整数'));
  const expectedRuleVersion = rules.version;
  return api.withDiscussionBatch(owner, async () => {
    const text = content ? await api.createMessage('root', { content, recommendation: 1, expectedRuleVersion }) : null;
    if (!target || action === 'start') return text!.id;
    await api.createRelation('root', { expectedRuleVersion, ...responsePlan(action, target, text?.id, points) });
    return target.id;
  });
}

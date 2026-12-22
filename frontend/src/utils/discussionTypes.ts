import { translate } from '../i18n/messages';
import type { DemoMessage } from './modelBridge';
import { relationLabelPart } from '@gonglun/core';

/** Independent relation regions share folding and summary interactions. */
export type DiscussionType = 'agree' | 'disagree' | 'recommend' | 'archive' | 'reply' | 'review-pass' | 'review-reject';
export const discussionTypes: readonly DiscussionType[] = ['agree', 'disagree', 'recommend', 'archive', 'reply', 'review-pass', 'review-reject'];
export const discussionLabels: Record<DiscussionType, string> = {
  get agree() { return translate('支持'); }, get disagree() { return translate('反驳'); }, get recommend() { return translate('推荐'); }, get archive() { return translate('冷藏'); }, get reply() { return translate('回复'); },
  get 'review-pass'() { return translate('审核通过'); }, get 'review-reject'() { return translate('审核不通过'); },
};
export const isDiscussionType = (value: string): value is DiscussionType => discussionTypes.includes(value as DiscussionType);
export const isReviewDiscussionType = (value: string | undefined) => value === 'review-pass' || value === 'review-reject';

/** An expanded classification is trace context, so discussion lanes arrange
 * its contents. Explicit arrangements still retain their member order. */
export function hasManualDiscussionOrder(message: DemoMessage | undefined, traceMode = false): boolean {
  return !(traceMode && ['classify', 'summary'].includes(message?.relationType ?? ''))
    && !!message?.parts?.some(part => part.type === 'display');
}

/** Generated relation previews are not authored text. Explicit parts are authoritative. */
export function hasDiscussionText(message: DemoMessage | undefined): boolean {
  if (!message) return false;
  if (Array.isArray(message.parts) && message.parts.some(part => part.type === 'display' && part.layout === 'relation')) return false;
  if (message.parts !== undefined) {
    if (!Array.isArray(message.parts)) return false;
    const labelPart = relationLabelPart(message.parts);
    return message.parts.some(part => part.type === 'text' && part.id !== labelPart && part.text.trim().length > 0);
  }
  return (message.kind === 'normal' || message.kind === 'code') && message.content.trim().length > 0;
}

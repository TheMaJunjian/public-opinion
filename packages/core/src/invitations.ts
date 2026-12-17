import type { Reference } from './types.js';
import type { DiscussionTerms } from './discussion-participation.js';
import type { DiscussionParent, FeedItem, FeedPreview } from './feed.js';

// V1 uses public messages and site contribution points. Terms are copied into
// the invitation itself so later changes to a contact card cannot change them.
export const invitationLimits = {
  version: 1, itemVersion: 2, requestHours: 168, promiseHours: 72, objectionHours: 48,
  supplementHours: 24, reviewHours: 48, minimumReviews: 3, maxAmount: 1_000_000,
  perDay: 20, perPersonPerDay: 3, items: 12,
} as const;
export const contactWaivers = {
  legitimate: '与本人有关的正当联系',
  interview: '真实的面试邀请',
  correction: '指出本人公开发言中的具体错误',
} as const;
export const depositRetentionLabel = '\n\n申请保留押金的理由\n';
export interface ContactPolicy {
  accepting: boolean;
  pricing: 'reward' | 'deposit';
  minimum: number;
  waiver: keyof typeof contactWaivers;
  version: number;
}
export const defaultContactPolicy: ContactPolicy = {
  accepting: true, pricing: 'reward', minimum: 0, waiver: 'legitimate', version: 0,
};
export interface Participant { id: string; username: string }
export interface ContactCard extends Participant {
  policy: ContactPolicy;
  /** The viewer's own private preference, never the other person's block list. */
  blocked: boolean;
}
export interface ContactPage {
  person: ContactCard;
  messages: (FeedPreview & Partial<Pick<FeedItem, 'inReplyTo' | 'updates'>>)[];
  nextCursor?: string;
}
/** Relationships are always relative to the authenticated reader. */
export const contactSections = ['stances', 'asked', 'responses', 'dialogue', 'comparison', 'between', 'pending'] as const;
export type ContactSection = typeof contactSections[number];
export interface PublicStance {
  sourceId: string;
  createdAt: string;
  side: 'pro' | 'con';
}
export interface ContactPosition {
  message: FeedPreview;
  person: PublicStance;
  mine?: PublicStance;
}
export type ContactActivity = { nextCursor?: string } & (
  | { kind: 'positions'; items: ContactPosition[] }
  | { kind: 'dialogue'; items: { message: FeedPreview; inReplyTo: DiscussionParent }[] }
  | { kind: 'invitations'; items: InvitationView[] }
);
export type InvitationState = 'funding' | 'open' | 'promised' | 'declined' | 'expired' | 'unfunded' | 'overdue' | 'answered';
export type InvitationSettlement = 'none' | 'locked' | 'pending' | 'disputed' | 'paid' | 'refunded' | 'mixed';
export type InvitationOutcome = 'declined' | 'expired' | 'overdue' | 'unfunded' | 'returned' | 'confirmed' | 'unopposed'
  | 'review-pay' | 'review-refund' | 'no-majority' | 'restricted' | 'unanswered' | 'itemized';
export type InvitationRequirement = 'answer' | 'evidence';
export type InvitationVote = 'pay' | 'refund';
export const invitationLabels: Record<InvitationState, string> = {
  funding: '共同出资中', open: '待回应', promised: '已承诺', declined: '已婉拒',
  expired: '到期未答', unfunded: '未凑齐', overdue: '承诺逾期', answered: '已回应',
};
export const invitationActions = {
  'invite-response': '请回应', 'invite-support': '我也想知道', 'invite-accept': '承诺回应',
  'invite-decline': '婉拒邀请', 'invite-return': '主动退回', 'invite-confirm': '确认履约',
  'invite-dispute': '提出履约异议', 'invite-review': '履约裁决', 'invite-close': '邀请结算',
} as const;
export type InvitationAction = keyof typeof invitationActions | 'answer' | 'supplement';
export interface InvitationMessage {
  reference: Reference & { revision: number };
  currentRevision: number;
  author: Participant;
  /** Only when the pinned version and all of its dependencies are readable. */
  text: string | null;
  /** Absolute offset of text[0] when only a trimmed fragment is displayed. */
  textStart?: number;
}

export type InvitationFragment = Required<Pick<Reference, 'messageId' | 'revision' | 'partId' | 'range'>> & Reference;
export interface InvitationItem {
  /** One-based number in the immutable invitation, in reading order. */
  number: number;
  question: InvitationFragment;
  answer?: InvitationFragment;
  supplement?: InvitationFragment;
}

/** Resolve the correct publication even after separate follow-up answers. */
export function invitationItemMessage(row: InvitationView, item: InvitationItem, side: 'question' | 'answer' | 'supplement') {
  const fragment = item[side];
  if (!fragment) return;
  const matches = (message: InvitationMessage) => message.reference.messageId === fragment.messageId &&
    message.reference.revision === fragment.revision;
  const initial = row[side];
  if (initial && matches(initial)) return initial;
  if (row.answer && matches(row.answer)) return row.answer;
  return row.deliveries?.find(matches);
}

/** Use the invitation's pinned public text, never a new version or a string search. */
export function invitationItemSlice(message: InvitationMessage, fragment: InvitationFragment) {
  const { reference, text } = message;
  if (!text || fragment.messageId !== reference.messageId || fragment.revision !== reference.revision ||
      reference.partId && fragment.partId !== reference.partId) return;
  const offset = message.textStart ?? reference.range?.start ?? 0;
  const start = fragment.range.start - offset, end = fragment.range.end - offset;
  if (start < 0 || end > text.length || start >= end) return;
  return { start, end, text: text.slice(start, end) };
}

/** The display text has already been limited to the invited part or range by the server. */
export function invitationFragment(message: InvitationMessage) {
  return message.reference.partId || message.reference.range ? message.text ?? undefined : undefined;
}
export interface InvitationEvent {
  id: string;
  /** The HTTP moderation boundary can reduce this event to its timestamp and ID. */
  restricted?: boolean;
  actor: Participant;
  action: InvitationAction;
  createdAt: string;
  amount?: number;
  reason?: string | null;
  vote?: InvitationVote;
  counted?: boolean;
  outcome?: InvitationOutcome;
  /** A shared review can close at different times for different questions. */
  excludedItems?: number[];
  /** Original question numbers in this public action. */
  itemNumbers?: number[];
}
/** Amounts stay in integer contribution points. New funding starts on the
 * next question, so a supporter never moves somebody else's earlier share. */
export function rewardShares(amount: number, count: number, previous = 0): number[] {
  const base = Math.floor(amount / count), start = previous % count;
  return Array.from({ length: count }, (_, index) => base + Number((index + count - start) % count < amount % count));
}

export function rewardMinimum(policy: ContactPolicy, count = 0) {
  return Math.max(policy.minimum, count);
}

export interface InvitationReward {
  number: number;
  amount: number;
  settlement: Exclude<InvitationSettlement, 'none' | 'mixed'>;
  dueAt: string | null;
  outcome?: InvitationOutcome;
  reviewStartsAt?: string;
  supplemented: boolean;
  /** Only this item's contributors count towards early payment. */
  contributors: number;
  confirmations: number;
  myShare?: number;
  confirmed?: boolean;
  canReview: boolean;
  myVote?: InvitationVote;
  myVoteCounted?: boolean;
  votes: Record<InvitationVote, number>;
  objection?: InvitationEvent;
  /** A restricted passage cannot be confirmed or adjudicated as readable. */
  unavailable?: boolean;
}

export function rewardTotals(rewards: InvitationReward[], personal = false) {
  const amounts = { paid: 0, refunded: 0, locked: 0 };
  for (const item of rewards) {
    const key = item.settlement === 'paid' || item.settlement === 'refunded' ? item.settlement : 'locked';
    amounts[key] += personal ? item.myShare ?? 0 : item.amount;
  }
  return amounts;
}

export interface InvitationView {
  id: string;
  /** Restricted question dependencies leave only a placeholder in public lists. */
  restricted?: boolean;
  inviter: Participant;
  invitee: Participant;
  question: InvitationMessage;
  answer?: InvitationMessage;
  supplement?: InvitationMessage;
  /** Explicit links only. No assessment of the substance of an answer. */
  itemProgress?: { total: number; matched: number };
  /** Detail only. Text is resolved from question, answer and supplement above. */
  items?: InvitationItem[];
  /** Present only for invitations explicitly signed under the per-question terms. */
  rewards?: InvitationReward[];
  /** Subsequent answers and supplements, pinned and deduplicated on the detail page. */
  deliveries?: InvitationMessage[];
  policy: ContactPolicy;
  requirement: InvitationRequirement;
  state: InvitationState;
  settlement: InvitationSettlement;
  outcome?: InvitationOutcome;
  createdAt: string;
  dueAt: string | null;
  reviewStartsAt?: string;
  amount: number;
  supporters: number;
  myContribution?: number;
  confirmed?: boolean;
  canReview: boolean;
  myVote?: InvitationVote;
  votes: Record<InvitationVote, number>;
  /** Detailed timeline is only fetched on an individual invitation page. */
  events?: InvitationEvent[];
  eventCursor?: number;
  /** Always available for the decision even if there are many later votes. */
  objection?: InvitationEvent;
}
export type InvitationTask = 'decide' | 'respond' | 'check' | 'supplement' | 'complete';
export const invitationTaskLabels: Record<InvitationTask, string> = {
  decide: '处理邀请', respond: '去履行承诺', check: '核对回应', supplement: '去补答', complete: '继续回答',
};
export interface InvitationTasksPage {
  items: InvitationView[];
  nextCursor?: string;
}

/** Only decisions the member can still make. Neither receipt nor silence
 * creates a promise. Each contributor confirms their own share independently. */
export function invitationTask(row: InvitationView, viewer: string, at = Date.now()):
  { action: InvitationTask; deadline: string } | undefined {
  if (row.restricted || !row.question.text || !row.dueAt) return;
  if (row.rewards && row.state === 'answered') {
    const tasks: { action: InvitationTask; deadline: string }[] = [];
    for (const item of row.rewards) {
      if (!item.dueAt || Date.parse(item.dueAt) <= at) continue;
      if (viewer === row.invitee.id) {
        if (item.settlement === 'locked') tasks.push({ action: 'complete', deadline: item.dueAt });
        if (item.settlement === 'disputed' && !item.supplemented && item.reviewStartsAt && Date.parse(item.reviewStartsAt) > at)
          tasks.push({ action: 'supplement', deadline: item.reviewStartsAt });
      } else if (item.settlement === 'pending' && item.myShare && !item.confirmed) {
        tasks.push({ action: 'check', deadline: item.dueAt });
      }
    }
    return tasks.sort((a, b) => a.deadline.localeCompare(b.deadline))[0];
  }
  if (!(Date.parse(row.dueAt) > at)) return;
  if (viewer === row.invitee.id) {
    if (row.state === 'open') return { action: 'decide', deadline: row.dueAt };
    if (row.state === 'promised') return { action: 'respond', deadline: row.dueAt };
    if (row.settlement === 'disputed' && !row.supplement && row.reviewStartsAt && Date.parse(row.reviewStartsAt) > at)
      return { action: 'supplement', deadline: row.reviewStartsAt };
  } else if (row.settlement === 'pending' && (row.myContribution ?? 0) > 0 && !row.confirmed) {
    return { action: 'check', deadline: row.dueAt };
  }
}

export type InvitationBox = 'received' | 'sent' | 'promised' | 'supported' | 'disputes' | 'question';
export interface InvitationPage {
  invitations: InvitationView[];
  nextCursor?: number;
  terms: DiscussionTerms;
}
export interface InvitationCounts { total: number; answered: number }

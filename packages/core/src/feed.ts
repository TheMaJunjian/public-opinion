import type { DiscussionTerms } from './discussion-participation.js';

/** Lightweight discovery views; reading a preview never confirms a message as read. */
export type FeedMode = 'recommended' | 'following' | 'latest' | 'mine';
export interface ClassificationPathEntry { id: string; title: string }
export interface FeedPreview {
  id: string;
  revision: number;
  excerpt: string;
  kind: string;
  author: { id: string; username: string };
  createdAt: string;
  updatedAt: string;
  hasCorrections: boolean;
  /** Whole-message participation only. Value and fragments have separate contracts. */
  stance?: Pick<DiscussionBalance, 'status' | 'result'> & {
    pro: Pick<DiscussionSide, 'people' | 'points'>;
    con: Pick<DiscussionSide, 'people' | 'points'>;
  };
}
export interface FeedItem extends FeedPreview {
  version?: string;
  reasons: string[];
  updates: (FeedPreview & { relation?: DiscussionLink })[];
  /** A visible, author-linked parent. Classification alone never implies a reply. */
  inReplyTo?: DiscussionParent;
}
export type DiscussionLink = 'reply' | 'reference' | 'annotation' | 'agree' | 'disagree' | 'recap';
export const discussionFilters = ['all', 'agree', 'disagree', 'evidence', 'recap'] as const;
export type DiscussionFilter = typeof discussionFilters[number];
export const discussionFollowStates = ['none', 'direct', 'inherited'] as const;
export type DiscussionFollowState = typeof discussionFollowStates[number];
export interface DiscussionParent {
  relation: DiscussionLink;
  message: FeedPreview;
}
export interface DiscussionResponse extends FeedPreview {
  relationId: string;
  relation: DiscussionLink;
}
export interface DiscussionSide {
  people: number;
  points: number;
  contributors: { username: string; points: number }[];
}
/** Amounts for the signed-in participant in this exact contract.
 * Payout includes returned principal. It is absent until distributed and
 * may be zero for a participant who received no allocation. */
export interface DiscussionPosition {
  pro: number;
  con: number;
  currentStake: number;
  payout?: number;
  priorPayout?: number;
}
/** One whole-message contract, cumulative across rounds for this revision only. */
export interface DiscussionBalance {
  hasPreviousRound?: boolean;
  mine?: DiscussionPosition;
  pro: DiscussionSide;
  con: DiscussionSide;
  people: number;
  status: 'open' | 'waiting' | 'settled' | 'frozen';
  result: 'pro' | 'con' | 'tie' | null;
  endsAt: string | null;
}
export interface DiscussionPage {
  message: FeedPreview & { content: string };
  terms?: DiscussionTerms;
  /** Author only. Reading one's own text does not imply it is safe to invite guests. */
  publiclyReadable?: boolean;
  /** Only sent to the current member. A closer decision overrides an inherited follow. */
  followState?: DiscussionFollowState;
  /** Personal discovery preference. No other item's ID is disclosed here. */
  feedReduction?: 'self' | 'context';
  inReplyTo?: DiscussionParent;
  /** Newest visible, author-written recap, independent of the active response window. */
  latestRecap?: DiscussionResponse;
  responses: DiscussionResponse[];
  nextCursor: string | null;
  stance: DiscussionBalance | null;
  value: DiscussionBalance | null;
}
export interface ReducedFeedPage {
  items: FeedPreview[];
  nextCursor: string | null;
}
export interface FeedPage {
  items: FeedItem[];
  nextCursor: string | null;
  mode: FeedMode;
  /** Only refreshes which supplied corresponding item versions can receive a delta. */
  order?: string[];
  unchanged?: boolean;
}

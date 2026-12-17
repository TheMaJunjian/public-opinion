import type { Reference } from './types.js';

export type NotificationCategory = 'direct' | 'following' | 'financial' | 'review';
export type NotificationFilter = 'all' | NotificationCategory;
export interface NotificationContent {
  actorName: string;
  action: string;
  excerpt: string;
  targetExcerpt: string;
  targetMessageType?: string;
  excerptReference?: Reference;
  targetExcerptReference?: Reference;
  sourceRevision: number;
  references: Reference[];
  reasons: string[];
  watchedIds: string[];
  navigationId?: string;
  invitationId?: string;
  /** A single affected question can be opened directly. Multi-question receipts open the full invitation. */
  invitationItemNumber?: number;
  reviewTarget?: {messageId:string;revision:number};
  reviewRound?: number;
  membershipActive?: boolean;
  roundId?: string;
  settlementType?: 'TRUTH' | 'VALUE';
  settlementTargetId?: string;
  availableDelta?: number;
  lockedDelta?: number;
}
export interface NotificationItem extends NotificationContent {
  /** Read-time destination for an unambiguous, visible whole-message reply. Never stored. */
  discussionReply?: { id: string; revision: number; targetRevision: number };
  id: number;
  sourceId: string;
  targetId: string;
  actorId: string;
  category: NotificationCategory;
  kind: string;
  groupKey: string;
  createdAt: string;
  seenAt: string | null;
  muted: boolean;
}
export interface NotificationSummary {
  unseenCount: number;
  unseenByCategory?: Partial<Record<NotificationCategory,number>>;
  through: number;
  sequence: number;
}
export interface NotificationPage extends NotificationSummary {
  items: NotificationItem[];
  nextCursor: number | null;
}
export interface NotificationQuery {
  category?: NotificationFilter;
  unread?: boolean;
  cursor?: number;
  through?: number;
  limit?: number;
}
export interface NotificationSeenInput {
  through: number;
  ids?: number[];
  category?: NotificationFilter;
}
export interface NotificationDeleteInput extends NotificationSeenInput {
  seenOnly?: boolean;
}

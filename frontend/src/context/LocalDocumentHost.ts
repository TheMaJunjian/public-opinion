import { createContext } from 'react';
import type { ExportData } from '../api/client';
import type { CommentLine } from '../utils/localCommentFeed';

export type LocalDocumentChange = (transform: (current: ExportData) => ExportData | Promise<ExportData>) => Promise<void>;
/** A polling reader may retry the current batch. Persistence errors and
 * version conflicts must instead stop the reader and notify the user. */
export class LocalInputBusy extends Error {}
export type OfferComments = (items:CommentLine[]) => {added:number;overflow:number};

/** Optional storage and source navigation for a locally embedded viewer.
 * A plain file cannot enable this bridge. Only the embedding application can. */
export interface LocalDocumentHost {
  /** Trusted host-supplied identity for the small layout record, never derived from the file itself. */
  discussionLayoutId?: string;
  save: (next: ExportData, previous: ExportData) => Promise<void>;
  /** Use the same write lock, active view and persistence as live comments. */
  bindInput?: (change: LocalDocumentChange) => () => void;
  /** A separate, non-persistent route that exists only while hosting. */
  bindReview?: (offer:OfferComments) => () => void;
  locatePost?: (anchor: string) => void;
  excerpt?: (anchor: string) => string | undefined;
  bindNavigation?: (locate: (messageId: string, onComplete: (found: boolean) => void) => void) => () => void;
}
export const LocalDocumentHostContext = createContext<LocalDocumentHost | null>(null);

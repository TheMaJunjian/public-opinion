/** Lightweight discovery views; reading a preview never confirms a message as read. */
export type FeedMode = 'recommended' | 'following' | 'latest';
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
}
export interface FeedItem extends FeedPreview {
  version?: string;
  reasons: string[];
  updates: FeedPreview[];
}
export interface FeedPage {
  items: FeedItem[];
  nextCursor: string | null;
  mode: FeedMode;
  /** Only refreshes which supplied corresponding item versions can receive a delta. */
  order?: string[];
  unchanged?: boolean;
}

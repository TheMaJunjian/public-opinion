import type { DiscussionResponse } from './feed.js';
import type { ContactPolicy, InvitationView, Participant, PublicStance } from './invitations.js';

/** A public action is evidence for one account on one edition. Being named in
 * someone else's invitation is deliberately separate from speaking or voting. */
export const discussionPeopleSections = ['all', 'responded', 'pro', 'con', 'invitations', 'mine', 'replies', 'history'] as const;
export type DiscussionPeopleSection = typeof discussionPeopleSections[number];
export interface DiscussionPerson {
  person: Participant;
  author: boolean;
  response?: DiscussionResponse;
  stance?: PublicStance;
  /** A new request uses the current public terms. An existing one keeps its own terms. */
  policy: ContactPolicy;
  invitation?: Pick<InvitationView, 'id' | 'state' | 'settlement' | 'amount' | 'policy' | 'requirement' | 'itemProgress' | 'rewards'> & { fragment?: string };
}
export interface DiscussionPeopleRequest {
  id: string;
  revision: number;
  section: DiscussionPeopleSection;
  /** Used only to narrow public replies and statements. Personal information always uses the session. */
  person?: string;
  cursor?: string;
}
export interface DiscussionStatement extends PublicStance {
  current: boolean;
  points?: number;
  reason?: DiscussionResponse;
}
/** The viewer's old decision stays with the text they actually judged. */
export interface EarlierStance extends PublicStance {
  revision: number;
  content: string;
}
export type DiscussionPeoplePage = { nextCursor?: string } & (
  | { kind: 'people'; items: DiscussionPerson[] }
  | { kind: 'replies'; person: Participant; items: DiscussionResponse[] }
  | { kind: 'history'; person: Participant; items: DiscussionStatement[] }
  | { kind: 'invitations'; items: InvitationView[] }
  | { kind: 'mine'; items: InvitationView[]; muted: boolean; stance?: PublicStance; earlier?: EarlierStance }
);

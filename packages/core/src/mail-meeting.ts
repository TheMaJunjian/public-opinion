import type { MeetingDelta, MeetingIdentity } from './meeting-exchange.js';

export interface MailMeetingIdentity extends MeetingIdentity {
  title: string;
  owner: boolean;
  viaEmail?: boolean;
}
export type MailMeetingAccess =
  | { state: 'verify' }
  | {
      state: 'invited';
      email: string;
      title: string;
      suggestedName?: string;
      viaEmail?: boolean;
      error?: string;
    }
  | { state: 'waiting'; title: string; status: MailDeliveryStatus }
  | { state: 'member'; identity: MailMeetingIdentity };

export interface MailMeetingPage {
  mirrorRevision?: string;
  mailbox?: MailMailboxState;
  reset?: boolean;
  deltas: MeetingDelta[];
  cursor: string;
  more: boolean;
  delivery?: MailDeliveryStatus;
}
export interface MailMailboxState { validity: string; next: number; count: number }

export interface MailDeliveryStatus {
  queued: number;
  sent: number;
  syncPending: boolean;
  joinSent?: boolean;
  lastSync: number;
  error?: string;
  posts?: { id: string; text: string; state: 'queued' | 'sent' | 'failed'; error?: string }[];
}
export interface MailInboxItem {
  id: string;
  title: string;
  owner: string;
  state: 'invited' | 'waiting' | 'member';
}

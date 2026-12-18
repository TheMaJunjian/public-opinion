/** Append-only records shared by the Git, cloud document and email transports. */
import type { Part } from './types.js';
export interface MeetingIdentity {
  meetingId: string;
  baseHash: string;
  speakerId: string;
  speaker: string;
}
/** Optional display text on a single unmetered post, never part of the speaker's identity. */
export function isSpeakerTitle(value: unknown): value is string {
  return typeof value === 'string' && /^[\p{L}\p{N}][\p{L}\p{N}·]{0,7}$/u.test(value);
}

export type MeetingEntry = { id: string; speakerId: string; speaker: string; at: string; speakerTitle?: string } & (
  { type: 'text'; text: string } | { type: 'reply'; source: string; targets: string[] }
  | { type: 'native'; relationType: string | null; parts: Part[] }
);
export interface MeetingDelta {
  format: string;
  version: number;
  meetingId: string;
  baseHash: string;
  entries: MeetingEntry[];
  receipts?: MeetingReceipt[];
  modified?: ModifiedMeetingEntry[];
}

export type MeetingHeader = Pick<MeetingEntry, 'id' | 'speakerId' | 'speaker' | 'at' | 'type'>;
export type ModifiedMeetingEntry = MeetingHeader & { currentText?: string };
export type MeetingReceipt = MeetingHeader & {
  digest: string;
  signature: string;
  device?: string;
  nonce?: string;
  githubUserId?: number;
};

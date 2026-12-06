/** Append-only records shared by the Git, cloud document and email transports. */
export interface MeetingIdentity {
  meetingId: string;
  baseHash: string;
  speakerId: string;
  speaker: string;
}
export type MeetingEntry = { id: string; speakerId: string; speaker: string; at: string } & (
  { type: 'text'; text: string } | { type: 'reply'; source: string; targets: string[] }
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
};

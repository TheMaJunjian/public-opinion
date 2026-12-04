/** A specific data table, shared by its organizer as a meeting. */
export interface FeishuMeetingSource {
  baseToken: string;
  tableId: string;
  invite?: string;
}

export interface FeishuMeetingIdentity {
  meetingId: string;
  baseHash: string;
  speakerId: string;
  speaker: string;
}

export type FeishuMeetingEntry = { id: string; speakerId: string; speaker: string; at: string } & (
  { type: 'text'; text: string } | { type: 'reply'; source: string; targets: string[] }
);

/** Uses the same exchange format as Git and WPS meeting archives. */
export interface FeishuMeetingDelta {
  format: string;
  version: number;
  meetingId: string;
  baseHash: string;
  entries: FeishuMeetingEntry[];
}

export interface FeishuMeetingPage {
  deltas: FeishuMeetingDelta[];
  nextCursor: string | null;
}

export const FEISHU_MEETING_CELL_LIMIT = 20_000;
export const FEISHU_MEETING_PUBLIC_GRANT = '允许持链接的公论用户读写';

import type { MeetingDelta } from './meeting-exchange.js';
export type { MeetingIdentity as FeishuMeetingIdentity, MeetingEntry as FeishuMeetingEntry, MeetingDelta as FeishuMeetingDelta } from './meeting-exchange.js';

/** A specific data table, shared by its organizer as a meeting. */
export interface FeishuMeetingSource {
  baseToken: string;
  tableId: string;
  invite?: string;
}

export interface FeishuMeetingPage {
  deltas: MeetingDelta[];
  nextCursor: string | null;
}

export const FEISHU_MEETING_CELL_LIMIT = 20_000;
export const FEISHU_MEETING_PUBLIC_GRANT = '允许持链接的公论用户读写';

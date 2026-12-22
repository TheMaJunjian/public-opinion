import { translate } from '../i18n/messages';
import type { MeetingEntry } from '@gonglun/core';
import type { ExportData } from '../api/client';

export const MAX_MEETING_BYTES = 32 * 1024 * 1024;
export const meetingUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function hashBase(id: string, entries: MeetingEntry[]) {
  const bytes = new TextEncoder().encode(JSON.stringify([id, entries]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function emptyMeetingIdentity(id: string): Promise<NonNullable<ExportData['meeting']>> {
  if (!meetingUuid.test(id)) throw new Error(translate('云表中的会议编号无效。'));
  return { version: 1, id, baseIds: [], baseHash: await hashBase(id, []) };
}

import type { ModifiedMeetingEntry, Part } from '@gonglun/core';

export type MeetingNotice = { state: 'modified'; record: ModifiedMeetingEntry } | { state: 'missing' };
export function meetingNotice(row: { parts?: Part[] }): MeetingNotice | undefined {
  const part = row.parts?.find((p) => p.type === 'data' && p.id === 'meeting-integrity');
  if (part?.type !== 'data' || !part.value || typeof part.value !== 'object' || Array.isArray(part.value))
    return;
  if (part.value.state === 'missing') return { state: 'missing' };
  const r = part.value.record;
  if (
    part.value.state === 'modified' &&
    r &&
    typeof r === 'object' &&
    !Array.isArray(r) &&
    typeof r.id === 'string' &&
    typeof r.speaker === 'string' &&
    typeof r.speakerId === 'string' &&
    typeof r.at === 'string' &&
    (r.type === 'text' || r.type === 'reply') &&
    (r.currentText === undefined || typeof r.currentText === 'string')
  )
    return { state: 'modified', record: r as ModifiedMeetingEntry };
}

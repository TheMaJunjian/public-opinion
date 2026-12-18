import { isSpeakerTitle, type MeetingEntry, type ModifiedMeetingEntry, type Part } from '@gonglun/core';

/** Metadata read from GitHub, kept in the display-only local-origin part. */
export type GitCommentOrigin = { url: string; edited?: true; redacted?: true; localProof?: true };
export type GitCommentObservation = { origin: GitCommentOrigin; entries: MeetingEntry[]; modified: ModifiedMeetingEntry[] };

function localOrigin(row: { parts?: Part[] }) {
  const part = row.parts?.find(p => p.id === 'local-origin');
  if (part?.type !== 'data' || !part.value || typeof part.value !== 'object' || Array.isArray(part.value)
      || part.value.format !== 'gonglun-local-message') return;
  return part.value;
}

/** A local post has a signature even when its speaker has chosen no title. */
export function speakerSignatureOf(row: { parts?: Part[] }) {
  const origin = localOrigin(row);
  if (!origin) return;
  return { title: isSpeakerTitle(origin.speakerTitle) ? origin.speakerTitle : undefined };
}

export function gitCommentOrigin(row: { parts?: Part[] }): GitCommentOrigin | undefined {
  const origin = localOrigin(row)?.gitComment;
  if (!origin || typeof origin !== 'object' || Array.isArray(origin) || typeof origin.url !== 'string' ||
      !/^https:\/\/github\.com\/[\w-]+\/(?!\.{1,2}\/)[\w.-]+\/issues\/[1-9]\d*#issuecomment-[1-9]\d*$/.test(origin.url)) return;
  return { url: origin.url, ...(origin.localProof === true && { localProof: true }),
    ...(origin.edited === true && { edited: true, ...(origin.redacted === true && { redacted: true }) }) };
}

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
    (r.type === 'text' || r.type === 'reply' || r.type === 'native') &&
    (r.currentText === undefined || typeof r.currentText === 'string')
  )
    return { state: 'modified', record: r as ModifiedMeetingEntry };
}

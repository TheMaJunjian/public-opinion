import type {
  MeetingDelta,
  MeetingEntry,
  MeetingHeader,
  MeetingReceipt,
  ModifiedMeetingEntry,
} from './meeting-exchange.js';
import { isMeetingParts } from './meeting-parts.js';
import { isSpeakerTitle } from './meeting-exchange.js';
export { mapMeetingPartReferences } from './meeting-parts.js';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const entryId = new RegExp('^local:' + uuid + '$', 'i');
const speakerId = new RegExp('^local:user:' + uuid + '$', 'i');
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const encode = (s: string) => new TextEncoder().encode(s);
export const hexBytes = (b: ArrayBuffer) =>
  Array.from(new Uint8Array(b), (n) => n.toString(16).padStart(2, '0')).join('');
export const fromHex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (n) => parseInt(n, 16));
export const meetingHash = async (s: string) => hexBytes(await crypto.subtle.digest('SHA-256', encode(s)));
export function entryDigest(e: MeetingEntry) {
  // Bind a self-chosen title to this post without changing existing untitled signatures.
  return meetingHash(
    JSON.stringify([e.speaker, e.at, e.type, ...(e.type === 'text' ? [e.text] : e.type === 'native' ? [e.relationType, e.parts] : [e.source, e.targets]),
      ...(e.speakerTitle === undefined ? [] : [e.speakerTitle])]),
  );
}
export type MeetingScope = Pick<MeetingDelta, 'meetingId' | 'baseHash'>;
export const meetingHeader = ({ id, speakerId, speaker, at, type }: MeetingHeader): MeetingHeader => ({
  id,
  speakerId,
  speaker,
  at,
  type,
});

function validHeader(v: Record<string, unknown>) {
  return (
    typeof v.id === 'string' &&
    entryId.test(v.id) &&
    typeof v.speakerId === 'string' &&
    speakerId.test(v.speakerId) &&
    typeof v.speaker === 'string' &&
    !!v.speaker.trim() &&
    v.speaker.length <= 200 &&
    typeof v.at === 'string' &&
    Number.isFinite(Date.parse(v.at)) &&
    new Date(v.at).toISOString() === v.at &&
    (v.type === 'text' || v.type === 'reply' || v.type === 'native')
  );
}
export function entryValue(v: unknown, native = false): MeetingEntry | undefined {
  if (!object(v) || !validHeader(v)) return;
  const { speakerTitle } = v;
  if (speakerTitle !== undefined && !isSpeakerTitle(speakerTitle)) return;
  const h = { ...meetingHeader(v as MeetingHeader), ...(speakerTitle && { speakerTitle }) };
  const fields = Object.keys(v).length - (speakerTitle ? 1 : 0);
  if (native && v.type === 'native' && fields === 7
    && (v.relationType === null || typeof v.relationType === 'string' && /^[A-Z][A-Z_]{0,40}$/.test(v.relationType))
    && isMeetingParts(v.parts) && (v.relationType === null || v.parts.some(p => p.type === 'relation' && p.id === 'relation')))
    return { ...h, type: 'native', relationType: v.relationType, parts: v.parts };
  if (v.type === 'text' && fields === 6 && typeof v.text === 'string' && v.text.trim())
    return { ...h, type: 'text', text: v.text };
  if (
    v.type === 'reply' &&
    fields === 7 &&
    typeof v.source === 'string' &&
    entryId.test(v.source) &&
    Array.isArray(v.targets) &&
    v.targets.length &&
    v.targets.every((id) => typeof id === 'string' && entryId.test(id)) &&
    new Set(v.targets).size === v.targets.length &&
    !v.targets.includes(v.source)
  )
    return { ...h, type: 'reply', source: v.source, targets: v.targets };
}

export function receiptPayload(carrier: string, m: MeetingScope, r: Omit<MeetingReceipt, 'signature'>) {
  return JSON.stringify([
    'gonglun-speech-v1',
    carrier,
    m.meetingId,
    m.baseHash,
    r.id,
    r.speakerId,
    r.speaker,
    r.at,
    r.type,
    r.digest,
    r.device ?? null,
    r.nonce ?? null,
    ...(r.githubUserId !== undefined ? [r.githubUserId] : []),
  ]);
}
export async function fingerprintId(parts: string[]) {
  const h = await meetingHash(JSON.stringify(parts));
  return (
    h.slice(0, 8) +
    '-' +
    h.slice(8, 12) +
    '-4' +
    h.slice(13, 16) +
    '-a' +
    h.slice(17, 20) +
    '-' +
    h.slice(20, 32)
  );
}
export const githubSpeakerId = async (id: number) => 'local:user:' + await fingerprintId(['github-user', String(id)]);

export async function deviceIds(
  carrier: string,
  m: MeetingScope,
  device: string,
  speaker: string,
  nonce: string,
  digest: string,
  githubUserId?: number,
) {
  const scope = [carrier, m.meetingId, m.baseHash, device];
  if (githubUserId !== undefined) scope.push(String(githubUserId));
  return {
    id: 'local:' + (await fingerprintId(['entry', ...scope, nonce, digest])),
    speakerId: githubUserId !== undefined ? await githubSpeakerId(githubUserId) : 'local:user:' + (await fingerprintId(['speaker', ...scope, speaker])),
  };
}
export const deviceSignatureAlgorithm = { name: 'ECDSA', hash: 'SHA-256' };
export async function verifyDeviceReceipt(carrier: string, m: MeetingScope, r: MeetingReceipt, githubUserId?: number) {
  if (
    (r.type === 'native' && r.githubUserId === undefined) ||
    r.githubUserId !== githubUserId ||
    (r.githubUserId !== undefined && (!Number.isSafeInteger(r.githubUserId) || r.githubUserId <= 0)) ||
    !r.device ||
    !/^04[0-9a-f]{128}$/.test(r.device) ||
    !r.nonce ||
    !entryId.test(r.nonce) ||
    !/^[0-9a-f]{128}$/.test(r.signature)
  )
    return false;
  const ids = await deviceIds(carrier, m, r.device, r.speaker, r.nonce, r.digest, r.githubUserId);
  if (ids.id !== r.id || ids.speakerId !== r.speakerId) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    fromHex(r.device),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  return crypto.subtle.verify(
    deviceSignatureAlgorithm,
    key,
    fromHex(r.signature),
    encode(receiptPayload(carrier, m, r)),
  );
}

export function emptyMeetingDelta(m: MeetingScope): MeetingDelta {
  return {
    format: 'gonglun-meeting-delta',
    version: 1,
    meetingId: m.meetingId,
    baseHash: m.baseHash,
    entries: [],
  };
}
export function readDeviceBatch(raw: unknown, scope: MeetingScope, carrier: string, githubUserId?: number) {
  return inspectMeetingBatch(raw, scope, receipt => verifyDeviceReceipt(carrier, scope, receipt, githubUserId), githubUserId !== undefined);
}

export async function inspectMeetingBatch(
  raw: unknown,
  m: MeetingScope,
  verify: (r: MeetingReceipt) => Promise<boolean> | boolean,
  native = false,
) {
  const result = emptyMeetingDelta(m);
  if (
    !object(raw) ||
    raw.format !== result.format ||
    raw.version !== 1 ||
    raw.meetingId !== m.meetingId ||
    raw.baseHash !== m.baseHash ||
    !Array.isArray(raw.receipts) ||
    !Array.isArray(raw.entries)
  )
    return result;
  const entries = raw.entries;
  const byId = new Map<unknown, Record<string, unknown>[]>();
  for (const e of entries.filter(object)) {
    const group = byId.get(e.id);
    if (group) group.push(e);
    else byId.set(e.id, [e]);
  }
  const ids = new Set(raw.receipts.filter(object).map((r) => r.id));
  for (const [index, candidate] of raw.receipts.entries()) {
    if (
      !object(candidate) ||
      !validHeader(candidate) ||
      (!native && candidate.type === 'native') ||
      typeof candidate.digest !== 'string' ||
      !/^[0-9a-f]{64}$/.test(candidate.digest) ||
      typeof candidate.signature !== 'string'
    )
      continue;
    const r = candidate as MeetingReceipt;
    // Each receipt authenticates its own identity and digest independently of the editable body.
    if (
      !(await Promise.resolve()
        .then(() => verify(r))
        .catch(() => false))
    )
      continue;
    const atIndex = entries[index];
    const matches = byId.get(r.id) ?? [];
    let accepted = false;
    for (const candidate of matches) {
      const entry = entryValue(candidate, native);
      if (
        entry &&
        JSON.stringify(meetingHeader(entry)) === JSON.stringify(meetingHeader(r)) &&
        (await entryDigest(entry)) === r.digest
      ) {
        result.entries.push(entry);
        accepted = true;
        break;
      }
    }
    if (!accepted) {
      const current =
        matches.length === 1
          ? matches[0]
          : object(atIndex) && (!ids.has(atIndex.id) || atIndex.id === r.id)
            ? atIndex
            : undefined;
      const changed: ModifiedMeetingEntry = meetingHeader(r);
      if (r.type === 'text' && typeof current?.text === 'string') changed.currentText = current.text;
      (result.modified ??= []).push(changed);
    }
  }
  return result;
}

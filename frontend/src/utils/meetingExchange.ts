import { translate } from '../i18n/messages';
import { bindRoles, entryValue, meetingHeader, textOf, type MeetingDelta, type MeetingEntry, type ModifiedMeetingEntry, type Message, type Part } from '@gonglun/core';
import type { ExportData } from '../api/client';
import { isNativeLocalMessage } from './nativeZhihuView';
import { gitCommentOrigin, meetingNotice, speakerSignatureOf, type GitCommentObservation, type GitCommentOrigin, type MeetingNotice } from './meetingNotice';
import { indexLocalRelation } from './localDiscussion';
import { markMeetingAppend } from './meetingAppend';
import { hashBase, meetingUuid as uuid } from './meetingIdentity';
export { emptyMeetingIdentity, MAX_MEETING_BYTES } from './meetingIdentity';

type Entry = MeetingEntry;
type Row = ExportData['messages'][number];
export type MeetingRecords = Pick<MeetingDelta, 'entries' | 'modified'> & { gitComments?: GitCommentObservation[] };
const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const keysAre = (row: Record<string, unknown>, keys: string[]) => Object.keys(row).every(key => keys.includes(key));
const notShared = '会议文件只支持本地文字和针对整条发言的回复。请用新建的本地消息文件准备会议。';
const invalid = '会议增量格式或发言记录无效，未导入。';

export function parseEntry(input: unknown): Entry {
  const entry = entryValue(input, true);
  if (!entry) throw new Error(translate(invalid));
  return entry;
}

function publicRow(row: object) {
  const value = row as Record<string, unknown>;
  if (value.restricted || value.moderation || value.supersededBy || (isObject(value.state) && value.state.suppressed)) {
    throw new Error(translate('文件含受限、受审核或已隐藏的消息，不能作为会议文件交换。'));
  }
}

function extractEntries(data: ExportData): Entry[] {
  if (data.format !== 'gonglun-view-3' || data.formatVersion !== 5 || 'source' in data || 'changes' in data) throw new Error(translate(notShared));
  const relations = new Map(data.relations.map(row => [row.id, row]));
  if (relations.size !== data.relations.length) throw new Error(translate(invalid));
  for (const row of data.relations) publicRow(row);
  const entries = data.messages.filter(row => !(data.meetingIntegrity && meetingNotice(row))).map(row => {
    publicRow(row);
    if (!isNativeLocalMessage(row) || row.revision !== 1) throw new Error(translate(notShared));
    const speakerTitle = speakerSignatureOf(row)?.title;
    const common = { id: row.id, speakerId: row.authorId, speaker: row.author, at: row.createdAt, ...(speakerTitle && { speakerTitle }) };
    const parts = row.parts!.filter(p => p.id !== 'local-origin');
    if (row.kind === 'TEXT' && !row.relationType && !relations.has(row.id) && parts.length === 1
      && parts[0].type === 'text' && parts[0].id === 'body' && parts[0].text === row.content) {
      return parseEntry({ ...common, type: 'text', text: parts[0].text });
    }
    const relation = relations.get(row.id);
    const link = parts.find(p => p.type === 'relation');
    const origin = row.parts!.find(p => p.id === 'local-origin');
    if (data.meeting?.nativeRelations && !(origin?.type === 'data' && isObject(origin.value) && origin.value.entryType === 'reply')) {
      if ((row.relationType ?? null) !== (relation?.relationType ?? null)) throw new Error(translate(invalid));
      relations.delete(row.id);
      // The JOIN ID is assigned by the signature. It is implicit in its own history record.
      const nativeParts = parts.map(p => {
        if (p.type !== 'data' || p.id !== 'membership-history' || !isObject(p.value) || !isObject(p.value.membershipHistory)) return p;
        const { id, ...history } = p.value.membershipHistory;
        if (id !== row.id) throw new Error(translate(invalid));
        return { ...p, value: { ...p.value, membershipHistory: history } };
      });
      return parseEntry({ ...common, type: 'native', relationType: row.relationType ?? null, parts: JSON.parse(JSON.stringify(nativeParts)) });
    }
    if (row.relationType !== 'REPLY' || relation?.relationType !== 'REPLY' || row.kind !== 'RELATION'
      || !link || link.relation !== 'reply' || !keysAre(link.roles, ['target', 'source'])
      || parts.some(p => p !== link && !(p.type === 'data' && p.id === 'data' && isObject(p.value) && keysAre(p.value, ['uiType'])))
      || link.roles.source?.length !== 1 || !Array.isArray(link.roles.target)) throw new Error(translate(notShared));
    const whole = (b: { reference: unknown }) => {
      const r = b.reference;
      if (!isObject(r) || !keysAre(r, ['messageId', 'revision', 'context']) || (r.revision !== undefined && r.revision !== 1)) throw new Error(translate(notShared));
      if (r.context !== undefined) {
        const c = r.context;
        if (!isObject(c) || !['BODY', 'MESSAGE'].includes(String(c.kind)) || !keysAre(c, ['kind', 'version'])) throw new Error(translate(notShared));
        const version = c.version;
        if (version !== undefined && (!isObject(version) || version.format !== 2 || version.messageId !== r.messageId
          || version.revision !== 1 || !Array.isArray(version.corrections) || version.corrections.length)) throw new Error(translate(notShared));
      }
      return r.messageId;
    };
    relations.delete(row.id);
    return parseEntry({ ...common, type: 'reply', source: whole(link.roles.source[0]), targets: link.roles.target.map(whole) });
  });
  if (relations.size) throw new Error(translate(invalid));
  validateCollection(entries, !!data.meetingIntegrity);
  return entries;
}

function validateCollection(entries: Entry[], allowMissing = false) {
  const rows = new Map(entries.map(e => [e.id, e]));
  if (rows.size !== entries.length) throw new Error(translate('会议发言编号重复。'));
  const authors = new Map<string, string>();
  for (const e of entries) {
    if (!allowMissing && authors.has(e.speakerId) && authors.get(e.speakerId) !== e.speaker) throw new Error(translate('同一发言人编号对应不同署名。'));
    authors.set(e.speakerId, e.speaker);
    if (e.type === 'reply' && [e.source, ...e.targets].some(id => !(allowMissing && !rows.has(id)) && rows.get(id)?.type !== 'text')) {
      throw new Error(translate('缺少回复引用的文字发言。请先导入含原发言的增量，再重新导入此文件。'));
    }
  }
}

async function checkMeeting(data: ExportData) {
  const m = data.meeting;
  if (!m || m.version !== 1 || !uuid.test(m.id) || !Array.isArray(m.baseIds) || new Set(m.baseIds).size !== m.baseIds.length
    || !/^[0-9a-f]{64}$/.test(m.baseHash)) throw new Error(translate('请先打开组织者分发的会议起始文件。'));
  const entries = extractEntries(data);
  const rows = new Map(entries.map(e => [e.id, e]));
  const base = m.baseIds.map(id => {
    const e = rows.get(id);
    if (!e) throw new Error(translate('会议起始文件缺少原始发言。'));
    return e;
  });
  validateCollection(base);
  if (await hashBase(m.id, base) !== m.baseHash) throw new Error(translate('会议起始内容与指纹不一致。'));
  return { m, entries, base };
}

export async function validateMeetingDocument(data: ExportData, draftFrom?: ExportData) {
  if (draftFrom && await appendedMeetingDelta(data,draftFrom)) return;
  await checkMeeting(data);
}

function records(entries: Entry[], nativeRelations = false, origins?: ReadonlyMap<string, GitCommentOrigin>, offset = 0) {
  const messages: Row[] = [], relations: ExportData['relations'] = [];
  const users = new Map<string, NonNullable<ExportData['users']>[number]>();
  for (const e of entries) {
    const user = users.get(e.speakerId);
    if (user?.username !== e.speaker) users.set(e.speakerId, { id: e.speakerId, username: e.speaker, createdAt: user?.createdAt ?? e.at });
    const parts: Part[] = e.type === 'native' ? e.parts.map(p => {
      if (p.type !== 'data' || p.id !== 'membership-history' || !isObject(p.value) || !isObject(p.value.membershipHistory)) return p;
      return { ...p, value: { ...p.value, membershipHistory: { ...p.value.membershipHistory, id: e.id } } };
    }) : e.type === 'text' ? [{ type: 'text', id: 'body', text: e.text }] : [
      { type: 'relation', id: 'relation', relation: 'reply', roles: bindRoles({ source: [{ messageId: e.source }], target: e.targets.map(messageId => ({ messageId })) }) },
      { type: 'data', id: 'data', value: { uiType: 'REPLY' } },
    ];
    const gitComment = origins?.get(e.id);
    parts.push({ type: 'data', id: 'local-origin', value: { format: 'gonglun-local-message', version: 1,
      ...(e.speakerTitle && { speakerTitle: e.speakerTitle }),
      ...(nativeRelations && e.type === 'reply' && { entryType: 'reply' }), ...(gitComment && { gitComment }) } });
    const row: Row = { id: e.id, author: e.speaker, authorId: e.speakerId, createdAt: e.at, sequence: offset + messages.length + 1,
      revision: 1, kind: 'TEXT', contentType: 'TEXT', content: textOf({ parts } as Message), parts,
      spending: { protocol: 0, wager: 0, recommendation: 0 } };
    if (e.type === 'reply') {
      const targetRefs = e.targets.map(messageId => ({ kind: 'message', messageId, reference: { messageId } }));
      const info = { relationType: 'REPLY', sourceMessageId: e.source, targetRefs, payload: { uiType: 'REPLY' }, supersededBy: null };
      Object.assign(row, info, { kind: 'RELATION', relationPayload: info.payload });
      relations.push({ ...row, ...info });
    } else if (e.type === 'native' && e.relationType) {
      const primary = parts.find(p => p.type === 'relation' && p.id === 'relation');
      if (primary?.type !== 'relation') throw new Error(translate(invalid));
      const roles = primary.roles;
      const targets = roles.target ?? roles.members ?? roles.member ?? [];
      const sourceRefs = (roles.source ?? roles.parent ?? []).map(b => b.reference);
      const targetRefs = targets.map(({ reference }) => ({ kind: 'message', messageId: reference.messageId, reference }));
      const dataPart = parts.find(p => p.type === 'data' && (p.id === 'data' || p.id === 'membership-history'));
      const payload = dataPart?.type === 'data' ? dataPart.value : {};
      const kind = ({ PROPOSAL: 'GOVERNANCE', CODE_CHANGE: 'CODE', OPERATIONS: 'OPERATIONS' } as Record<string, string>)[e.relationType] ?? 'RELATION';
      const info = { relationType: e.relationType, sourceMessageId: sourceRefs[0]?.messageId ?? null, sourceRefs, targetRefs, payload, supersededBy: null };
      Object.assign(row, info, { kind, relationPayload: payload });
      relations.push({ ...row, ...info });
    }
    messages.push(row);
  }
  const tagCounts: NonNullable<ExportData['tagCounts']> = {}, attentionUsers: NonNullable<ExportData['attentionUsers']> = {};
  if (nativeRelations) for (const relation of relations) indexLocalRelation(relation, tagCounts, attentionUsers);
  return { messages, relations, users: [...users.values()], ...(nativeRelations && { tagCounts, attentionUsers }) };
}

export async function createMeetingStart(source: ExportData): Promise<ExportData> {
  if (source.meeting) throw new Error(translate('已打开会议文件。'));
  const base = extractEntries(source), id = crypto.randomUUID();
  return { format: 'gonglun-view-3', formatVersion: 5, exportedAt: new Date().toISOString(),
    scope: { messageId: null, title: '离线会议' }, ...records(base),
    meeting: { version: 1, id, baseIds: base.map(e => e.id), baseHash: await hashBase(id, base) } };
}

/** The viewer and the exchange must use the same replies, including when a manual file contains stale display fields. */
export async function restoreMeetingDocument(data: ExportData, options: { startOnly?: boolean } = {}): Promise<ExportData> {
  const { m, base, entries } = await checkMeeting(data);
  if (data.meetingIntegrity && !options.startOnly) {
    const empty = { ...data, ...records(base, m.nativeRelations), users: data.users };
    return reconcileMeetingRecords(empty, { entries, modified: modifiedNotices(data) }, undefined, data.messages).data;
  }
  if (options.startOnly && entries.length !== base.length) throw new Error(translate('所选文件含会后记录，请使用最初生成的会议起始文件。'));
  const baseIds = new Set(m.baseIds);
  const ordered = entries.length === base.length ? base : [...base, ...entries.filter(entry => !baseIds.has(entry.id))];
  return { format: 'gonglun-view-3', formatVersion: 5, exportedAt: data.exportedAt,
    scope: { messageId: null, title: data.scope.title }, ...records(ordered, m.nativeRelations),
    ...(!options.startOnly && data.view ? { view: data.view } : {}),
    ...(!options.startOnly && data.viewerUsername !== undefined ? { viewerUsername: data.viewerUsername } : {}),
    meeting: { version: 1, id: m.id, baseHash: m.baseHash, baseIds: base.map(entry => entry.id), ...(m.nativeRelations && { nativeRelations: true }) } };
}

export async function exportMeetingDelta(data: ExportData): Promise<MeetingDelta> {
  const { m, entries } = await checkMeeting(data), ids = new Set(m.baseIds);
  return { format: 'gonglun-meeting-delta', version: 1, meetingId: m.id, baseHash: m.baseHash,
    entries: entries.filter(e => !ids.has(e.id)) };
}

export type MeetingEditConfirmation = {
  queued?: boolean;
  original?: Awaited<ReturnType<typeof exportMeetingDelta>>;
  assignedIds?: ReadonlyMap<string, string>;
  saved: () => void;
};

export class MeetingEntryConflict extends Error {
  constructor(readonly ids: string[]) {
    super(translate('同一发言编号对应不同内容，已保留本机记录。'));
  }
}

export async function importMeetingDelta(data: ExportData, input: unknown) {
  const { m, entries, base } = await checkMeeting(data);
  if (!isObject(input) || input.format !== 'gonglun-meeting-delta' || input.version !== 1
    || !keysAre(input, ['format','version','meetingId','baseHash','entries']) || !Array.isArray(input.entries)) throw new Error(translate(invalid));
  if (input.meetingId !== m.id || input.baseHash !== m.baseHash) throw new Error(translate('会议编号或起始内容不匹配。'));
  if (!m.nativeRelations && input.entries.some(e => isObject(e) && e.type === 'native')) throw new Error(translate(notShared));
  if (data.meetingIntegrity) {
    const parsed = input.entries.map(parseEntry);
    const known = new Map(entries.map(e => [e.id, e]));
    const conflicts = parsed.filter(e => known.has(e.id) && JSON.stringify(known.get(e.id)) !== JSON.stringify(e));
    if (conflicts.length) throw new MeetingEntryConflict(conflicts.map(e => e.id));
    return reconcileMeetingRecords(data, { entries: parsed });
  }
  const byId = new Map(entries.map(e => [e.id, e])), before = byId.size;
  const incoming = new Map<string, Entry>();
  for (const item of input.entries) {
    const e = parseEntry(item), duplicate = incoming.get(e.id);
    if (duplicate && JSON.stringify(e) !== JSON.stringify(duplicate)) throw new Error(translate('增量中同一发言编号对应不同内容。'));
    incoming.set(e.id, e);
  }
  const conflicts: string[] = [];
  for (const e of incoming.values()) {
    const old = byId.get(e.id);
    if (old && JSON.stringify(e) !== JSON.stringify(old)) conflicts.push(e.id);
    byId.set(e.id, e);
  }
  const merged = [...byId.values()];
  validateCollection(merged);
  if (conflicts.length) throw new MeetingEntryConflict(conflicts);
  const added = merged.length - before;
  if (!added) return { data, added };
  const baseIds = new Set(m.baseIds);
  const tail = merged.filter(e => !baseIds.has(e.id)).sort((a,b) => a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1);
  const normalized = records([...base, ...tail], m.nativeRelations);
  const localMessages = new Map(data.messages.map(row => [row.id, row]));
  const localRelations = new Map(data.relations.map(row => [row.id, row]));
  const users = new Map(data.users?.map(user => [user.id, user]));
  for (const user of normalized.users) {
    const existing = users.get(user.id);
    if (existing && existing.username !== user.username) throw new Error(translate('发言人与本机用户编号冲突。'));
    if (!existing) users.set(user.id, user);
  }
  return { added, data: { ...data, users: [...users.values()],
    ...(m.nativeRelations && { tagCounts: normalized.tagCounts, attentionUsers: normalized.attentionUsers }),
    messages: normalized.messages.map(row => ({ ...(localMessages.get(row.id) ?? row), sequence: row.sequence })),
    relations: normalized.relations.map(row => ({ ...(localRelations.get(row.id) ?? row), sequence: (row as { sequence?: number }).sequence })),
  } };
}

function modifiedNotices(data: ExportData) {
  return data.messages.flatMap(row => {
    const n = meetingNotice(row);
    return n?.state === 'modified' ? [n.record] : [];
  });
}

const compareEntries = (a: Entry,b: Entry) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id);
const references = (e: Entry) => e.type === 'text' ? [] : e.type === 'reply' ? [e.source,...e.targets]
  : e.parts.flatMap(p=>p.type==='relation' ? Object.values(p.roles).flat().map(b=>b.reference.messageId) : []);
type AppendIndex = {types:Map<string,Entry['type']>; users:Map<string,number>};
const appendIndexes = new WeakMap<ExportData,AppendIndex>();

/** An in-memory Git draft shares every previously checked row with its source.
 * Validate only the new rows, while retaining the base fingerprint, duplicate-ID
 * and reply checks. Imported files, rebases and any edits take the full path. */
export async function appendedMeetingDelta(data: ExportData, source: ExportData): Promise<MeetingDelta | undefined> {
  const index=appendIndexes.get(source);
  if (!index || !data.meetingIntegrity || !data.meeting?.nativeRelations || data.meeting!==source.meeting ||
      data.meeting.baseIds.length || source.messages.length>=data.messages.length ||
      source.relations.length>data.relations.length ||
      !source.messages.every((row,i)=>row===data.messages[i]) ||
      !source.relations.every((row,i)=>row===data.relations[i])) return;
  const delta=await exportMeetingDelta({...data,messages:data.messages.slice(source.messages.length),
    relations:data.relations.slice(source.relations.length)});
  for(const entry of delta.entries){
    if (index.types.has(entry.id)) throw new Error(translate('会议发言编号重复。'));
    if (entry.type==='reply' && references(entry).some(id=>index.types.has(id) && index.types.get(id)!=='text')) {
      throw new Error(translate('缺少回复引用的文字发言。请先导入含原发言的增量，再重新导入此文件。'));
    }
  }
  return delta;
}

/** A verified monotone suffix cannot edit any previous projection. If a comment was
 * edited, a reference is missing, or the author clock went backwards, reconcile fully.
 * Only the newest immutable revision owns this index. A stale tab cannot mutate it. */
function appendRecords(data: ExportData, batch: MeetingRecords) {
  const index=appendIndexes.get(data);
  if (!index || !batch.entries.length || batch.gitComments?.length || batch.modified?.length) return;
  const added:Entry[]=[], incoming=new Map<string,Entry['type']>();
  for (const raw of batch.entries) {
    const entry=entryValue(raw,!!data.meeting?.nativeRelations);
    if (!entry || index.types.has(entry.id) || incoming.has(entry.id)) return;
    incoming.set(entry.id,entry.type);
    added.push(entry);
  }
  added.sort(compareEntries);
  const last=data.messages.at(-1);
  if (last && (last.createdAt.localeCompare(added[0].at) || last.id.localeCompare(added[0].id)) >= 0) return;
  for (const entry of added) for (const ref of references(entry)) {
    const type=index.types.get(ref) ?? incoming.get(ref);
    if (!type || entry.type==='reply' && type==='reply') return;
  }
  const suffix=records(added,data.meeting?.nativeRelations,undefined,data.messages.length);
  const next:ExportData={...data,messages:data.messages.concat(suffix.messages),
    relations:suffix.relations.length?data.relations.concat(suffix.relations):data.relations};
  if (data.meeting?.nativeRelations && suffix.relations.length) {
    const tags={...data.tagCounts}, attention={...data.attentionUsers};
    for (const id of Object.keys(suffix.tagCounts ?? {})) tags[id]={...tags[id]};
    for (const relation of suffix.relations) indexLocalRelation(relation,tags,attention);
    next.tagCounts=tags;
    next.attentionUsers=attention;
  }
  appendIndexes.delete(data);
  for (const user of suffix.users) {
    const i=index.users.get(user.id);
    if (i !== undefined && data.users?.[i]?.username===user.username) continue;
    if (next.users === data.users) next.users=[...data.users ?? []];
    if (i===undefined) {
      index.users.set(user.id,next.users!.length);
      next.users!.push(user);
    } else next.users![i]={...user,createdAt:data.users![i].createdAt};
  }
  for (const [id,type] of incoming) index.types.set(id,type);
  appendIndexes.set(next,index);
  markMeetingAppend(next,data);
  return {added:added.length,data:next};
}

/** Only carrier readers call this with verified records. Warnings are display parts and can never become outgoing speech. */
export function reconcileMeetingRecords(data: ExportData, batch: MeetingRecords, snapshotOf?: ExportData, projectedRows?: Row[]) {
  if (!snapshotOf && !projectedRows) {
    const appended=appendRecords(data,batch);
    if (appended) return appended;
  }
  const baseIds = new Set(data.meeting!.baseIds);
  const before = new Map(data.messages.map(row => [row.id, row]));
  const scanned = snapshotOf && new Set(snapshotOf.messages.map(row => row.id));
  const keep = (id: string) => baseIds.has(id) || (!!data.meetingIntegrity && !scanned?.has(id));
  const original = extractEntries(data.meetingIntegrity ? data : { ...data, messages: data.messages.filter(r => baseIds.has(r.id)),
    relations: data.relations.filter(r => baseIds.has(r.id)) });
  const valid = new Map(original.filter(e => keep(e.id)).map(e => [e.id, e]));
  const previousModified = modifiedNotices(data);
  const modified = new Map(previousModified.filter(e => keep(e.id)).map(e => [e.id, e]));
  const confirmed = new Set<string>(), gitIds = new Set<string>();
  const origins = new Map<string, GitCommentOrigin>(), observed = new Map<string, GitCommentOrigin>();
  for (const row of projectedRows ?? []) {
    const origin = gitCommentOrigin(row);
    if (origin) origins.set(row.id, origin);
  }
  function acceptsSource(id: string, origin?: GitCommentOrigin) {
    if (baseIds.has(id)) return false;
    if (!origin || !keep(id)) return true;
    // A retry can post the same signed IDs in another comment. An incremental
    // read of that copy must not replace the original comment or its warning.
    const row = before.get(id);
    const previous = row && gitCommentOrigin(row);
    return !previous || previous.url === origin.url;
  }
  function acceptEntry(raw: Entry, origin?: GitCommentOrigin) {
    const e = entryValue(raw, !!data.meeting?.nativeRelations);
    if (!e || !acceptsSource(e.id, origin) || origin && confirmed.has(e.id)) return;
    valid.set(e.id, e);
    modified.delete(e.id);
    confirmed.add(e.id);
    if (origin) origins.set(e.id, origin);
  }
  function acceptModified(e: ModifiedMeetingEntry, origin?: GitCommentOrigin) {
    if (!acceptsSource(e.id, origin) || confirmed.has(e.id) || origin && origins.has(e.id)) return;
    valid.delete(e.id);
    modified.set(e.id, e);
    if (origin) origins.set(e.id, origin);
  }
  for (const comment of batch.gitComments ?? []) {
    observed.set(comment.origin.url, comment.origin);
    for (const e of comment.entries) { gitIds.add(e.id); acceptEntry(e, comment.origin); }
    for (const e of comment.modified) { gitIds.add(e.id); acceptModified(e, comment.origin); }
  }
  for (const e of batch.entries) if (!gitIds.has(e.id)) acceptEntry(e);
  for (const e of batch.modified ?? []) if (!gitIds.has(e.id)) acceptModified(e);
  const inferredEdits = new Set<string>();
  for (const e of [...original, ...previousModified]) {
    const row = before.get(e.id);
    const previous = row && gitCommentOrigin(row);
    if (!previous) continue;
    let origin = origins.get(e.id);
    const comment = observed.get(previous.url);
    // A member can replace the entire JSON comment. Only an already authenticated
    // local observation can associate that edit with the original message IDs.
    if (comment && !origin && !confirmed.has(e.id) && !baseIds.has(e.id)) {
      valid.delete(e.id);
      modified.set(e.id, meetingHeader(e));
      origin = comment;
      if (!comment.edited) inferredEdits.add(comment.url);
    }
    origin ??= keep(e.id) ? previous : undefined;
    if (origin) origins.set(e.id, origin.url === previous.url && previous.edited
      ? { ...origin, edited: true, ...(previous.redacted && { redacted: true }) } : origin);
  }
  if (inferredEdits.size) for (const [id, origin] of origins) {
    if (inferredEdits.has(origin.url)) origins.set(id, { ...origin, edited: true });
  }
  const missing = new Map<string, string>();
  for (const e of valid.values()) {
    if (e.type === 'text') continue;
    const refs = references(e);
    if (e.type === 'reply' && refs.some(id => valid.get(id)?.type === 'reply')) { valid.delete(e.id); continue; }
    for (const id of refs) if (!valid.has(id) && !modified.has(id)) missing.set(id, e.at);
  }
  const notices = new Map<string, MeetingNotice>();
  const display: MeetingEntry[] = [...valid.values()];
  for (const e of modified.values()) {
    notices.set(e.id, { state: 'modified', record: e });
    display.push({ ...e, type: 'text', text: '发言已被修改' });
  }
  for (const [id, at] of missing) {
    notices.set(id, { state: 'missing' });
    display.push({ id, at, speaker: '公论', speakerId: 'local:user:00000000-0000-4000-a000-000000000000',
      type: 'text', text: '引用的发言无法验证' });
  }
  display.sort(compareEntries);
  const normalized = records(display, data.meeting?.nativeRelations, origins);
  for (const row of normalized.messages) {
    const notice = notices.get(row.id);
    if (notice) row.parts!.push({ type: 'data', id: 'meeting-integrity', value: notice });
  }
  const users = new Map(data.users?.map(u => [u.id, u]));
  for (const u of normalized.users) if (users.get(u.id)?.username !== u.username) users.set(u.id, u);
  // Compare the projected content, including transitions which leave the row count unchanged.
  const changed = !data.meetingIntegrity || before.size !== normalized.messages.length || normalized.messages.some(row => {
    const old = before.get(row.id);
    return !old || old.sequence !== row.sequence || old.authorId !== row.authorId || old.author !== row.author ||
      old.createdAt !== row.createdAt || JSON.stringify(old.parts) !== JSON.stringify(row.parts);
  });
  const next = changed ? { ...data, ...normalized, users: [...users.values()], meetingIntegrity: 1 as const } : data;
  if (!notices.size && next.meetingIntegrity) {
    appendIndexes.set(next,{types:new Map(display.map(entry=>[entry.id,entry.type])),
      users:new Map(next.users?.map((user,i)=>[user.id,i]))});
  }
  return { added: changed ? Math.max(1, normalized.messages.length - before.size) : 0, data:next };
}

export function rebaseMeetingProjection(baseline: ExportData, expected: ExportData, next: ExportData) {
  const sameRecord = (a?: Row, b?: Row) => a === b || (a?.authorId === b?.authorId && a?.author === b?.author
    && a?.createdAt === b?.createdAt && JSON.stringify(a?.parts) === JSON.stringify(b?.parts));
  const changed = new Set([...expected.messages, ...next.messages].map(r => r.id));
  const prior = new Map(expected.messages.map(r => [r.id, r]));
  for (const r of next.messages) if (sameRecord(prior.get(r.id), r)) changed.delete(r.id);
  const active = new Map(baseline.messages.map(r => [r.id, r]));
  for (const id of changed) if (!sameRecord(active.get(id), prior.get(id))) changed.delete(id);
  return reconcileMeetingRecords(baseline, { entries: extractEntries(next).filter(e => changed.has(e.id)),
    modified: modifiedNotices(next).filter(e => changed.has(e.id)) },
    { ...expected, messages: expected.messages.filter(r => changed.has(r.id)) }, next.messages.filter(r => changed.has(r.id)));
}

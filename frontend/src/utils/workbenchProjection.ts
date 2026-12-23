import type { ExportData } from '../api/client';
import type { WorkbenchSnapshot } from '../data/workbench';
import type { Message, Relation } from '../types';
import { convertMessagesToDemoModel, type DemoMessage } from './modelBridge';
import {messageAuthorInvestment} from './messageAuthorship';
import { isNativeZhihuView } from './nativeZhihuView';
import { nativeZhihuEditingView } from './nativeZhihuEditor';
import { meetingAppendParent } from './meetingAppend';

/** Online snapshots and archive viewing must derive exactly the same display data. */
export function projectWorkbenchSnapshot(snapshot: WorkbenchSnapshot, options?: {
  loadedOnly?: boolean;
  sourceInfo?: Record<string, Pick<DemoMessage, 'generatedTitle' | 'missingAuthor'>>;
}) {
  const active = snapshot.messages.filter(message => !message.supersededBy);
  const activeIds = new Set(active.map(message => message.id));
  const relations = snapshot.relations.filter(relation => activeIds.has(relation.id));
  const converted = convertMessagesToDemoModel(active, relations, options?.loadedOnly ? activeIds : undefined);
  const counts: Record<string, { truth: { pro: number; con: number }; value: { pro: number; con: number } }> = {};
  const authorAmounts: Record<string, number> = {};
  const bettors: Record<string, number> = {};
  const byId = new Map(converted.messages.map(message => [message.id, message]));
  for (const message of converted.messages) {
    message.authorInvestment = messageAuthorInvestment(message, snapshot.stakes[message.id]);
    const info = options?.sourceInfo?.[message.id];
    if (info?.missingAuthor) message.missingAuthor = true;
    if (info?.generatedTitle) message.generatedTitle = info.generatedTitle;
  }
  for (const [id, stakes] of Object.entries(snapshot.stakes)) {
    const visibleStakes=(stakes.stakes??[]).filter(stake=>stake.user);
    counts[id] = { truth: stakes.countsByType?.TRUTH ?? stakes.counts ?? { pro: 0, con: 0 }, value: stakes.countsByType?.VALUE ?? { pro: 0, con: 0 } };
    const authorId=byId.get(id)?.authorId;
    authorAmounts[id] = authorId?visibleStakes.filter(stake => stake.side === 'PRO' && stake.user.id === authorId).reduce((sum, stake) => sum + stake.amount, 0):0;
    bettors[id] = new Set(visibleStakes.map(stake => stake.user.id)).size;
  }
  return { ...converted, relations, counts, authorAmounts, bettors };
}

export function archiveToWorkbenchSnapshot(data: ExportData): WorkbenchSnapshot {
  const native = isNativeZhihuView(data) ? nativeZhihuEditingView(data) : null;
  const payload = (id: string, original: unknown) => {
    const info = native?.zhihu.byMessageId[id];
    if (!info) return original;
    if (info.kind === 'local-correction') return { ...(original as object), localCorrectionApplicable: info.correctionApplicable !== false };
    return info.localCorrections?.title ? { ...(original as object), title: info.localCorrections.title.content } : original;
  };
  const messages = data.messages.map(message => ({ ...message,
    ...(native && message.kind === 'RELATION' ? { relationPayload: payload(message.id, message.relationPayload) } : {}),
    createdBy: { id: message.authorId, username: message.author, createdAt: '' },
  })) as Message[];
  const relations: Relation[] = data.relations.map(relation => ({ ...relation,
    relationType: relation.relationType ?? 'REFERENCE', targetRefs: (relation.targetRefs ?? []) as Relation['targetRefs'],
    payload: (payload(relation.id, relation.payload) ?? undefined) as Relation['payload'],
    createdBy: { id: relation.authorId, username: relation.author, createdAt: '' },
  }));
  const attentionUsers: WorkbenchSnapshot['attentionUsers'] = {};
  if (!data.attentionUsers) for (const relation of relations.filter(r=>r.relationType.toUpperCase()==='ATTENTION')
    .sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id))) {
    for (const ref of relation.targetRefs) {
      if (ref.kind !== 'message' && ref.kind !== 'text-fragment') continue;
      const users = attentionUsers[ref.messageId] ?? [];
      if(relation.payload?.subType==='NO'){
        attentionUsers[ref.messageId]=users.filter(id=>id!==relation.createdBy.id);continue;
      }
      if (!users.includes(relation.createdBy.id)) users.push(relation.createdBy.id);
      attentionUsers[ref.messageId] = users;
    }
  }
  return { scope: data.scope, messages, relations, users: data.users ?? [], sequence: 0,
    stakes: data.stakes ?? {}, tagCounts: data.tagCounts ?? {}, attentionUsers: data.attentionUsers ?? attentionUsers };
}

type ProjectedArchive = { snapshot: WorkbenchSnapshot; projected: ReturnType<typeof projectWorkbenchSnapshot> };
const projectedMeetings = new WeakMap<ExportData, ProjectedArchive>();

/** Only complete, canonical and strictly chronological revisions may share cards.
 * A join needs its source container's type and a fragment may need its target's
 * body. Resolve those against the entire discussion as before. */
export function projectCompleteMeeting(data: ExportData): ProjectedArchive {
  const parent = meetingAppendParent(data);
  const old = parent && projectedMeetings.get(parent);
  if (parent && old && !data.stakes) {
    const messages = data.messages.slice(parent.messages.length);
    const relations = data.relations.slice(parent.relations.length);
    const suffix = archiveToWorkbenchSnapshot({...data, messages, relations});
    if (suffix.relations.every(r => r.relationType !== 'JOIN' &&
        (r.relationType !== 'ATTENTION' || !!data.attentionUsers) &&
        r.targetRefs.every(ref => ref.kind !== 'text-fragment' || ref.reference))) {
      const extra = projectWorkbenchSnapshot(suffix);
      const snapshot = {...suffix, messages:old.snapshot.messages.concat(suffix.messages),
        relations:relations.length ? old.snapshot.relations.concat(suffix.relations) : old.snapshot.relations,
        attentionUsers:data.attentionUsers ?? old.snapshot.attentionUsers};
      const projected = {...old.projected, messages:old.projected.messages.concat(extra.messages),
        relations:relations.length ? old.projected.relations.concat(extra.relations) : old.projected.relations,
        edges:extra.edges.length ? old.projected.edges.concat(extra.edges) : old.projected.edges};
      const result = {snapshot, projected};
      projectedMeetings.set(data,result);
      return result;
    }
  }
  const snapshot = archiveToWorkbenchSnapshot(data);
  const result = {snapshot, projected:projectWorkbenchSnapshot(snapshot)};
  projectedMeetings.set(data,result);
  return result;
}

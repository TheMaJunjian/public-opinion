import { translate } from '../i18n/messages';
import type { ExportData } from '../api/client';
import type { Json, Part } from '@gonglun/core';
import type { InferredIntent } from './localCommentInference';
import { LocalDiscussion } from './localDiscussion';
import { isZhihuViewingData } from './zhihuArchive';
import { isNativeZhihuView } from './nativeZhihuView';

type Row = ExportData['messages'][number];
type Relation = ExportData['relations'][number];
export const intents = ['赞同','反对','补充','追问','回复','模型关联','独立发言'] as const;
export type Decision = {
  intent: InferredIntent | '独立发言';
  targetId: string;
  relationId: string;
  counted: boolean;
  by: 'model' | 'clarification' | 'host' | 'withdrawal';
  evidenceId?: string;
};
export type DecisionEdit = Pick<Decision,'targetId'|'intent'> & { sourceId: string; version: number };

export function isPlainLocalFile(data: ExportData) {
  return !data.meeting && !data.meetingIntegrity && !data.journal && !isNativeZhihuView(data)
    && !isZhihuViewingData(data) && data.format === 'gonglun-view-3';
}

export function parentOf(row: Relation) {
  const ref = Array.isArray(row.targetRefs) && row.targetRefs.length === 1 ? row.targetRefs[0] : undefined;
  return typeof ref?.messageId === 'string' ? ref.messageId as string : undefined;
}
export function imported(row: Row) {
  const part = row.parts?.find(p => p.id === 'comment-origin');
  if (part?.type !== 'data' || !part.value || typeof part.value !== 'object' || Array.isArray(part.value)) return;
  const v = part.value;
  if (v.format !== 'gonglun-local-comment' || typeof v.event !== 'string' || typeof v.session !== 'string') return;
  return { event: v.event, session: v.session, topic: typeof v.topic === 'number' ? v.topic : undefined,
    stable: v.stable === true, basis: v.basis, withdrawn: v.withdrawn === true };
}
export function canTakeDown(row?: Row) {
  const meta = row && imported(row);
  return !!(meta && !meta.withdrawn && row && !row.supersededBy);
}
export function activeText(row:Row) {
  return row.kind === 'TEXT' && !row.supersededBy && !imported(row)?.withdrawn;
}

// A host can see what still needs an answer without running a model. Use
// only native, active references and direct votes, including after a correction.
export function hostAgenda(data:ExportData, speaker:string) {
  const rows = data.messages.filter(activeText);
  const byId = new Map(rows.map(row=>[row.id,row]));
  const votes = new Map<string,Set<string>>();
  const answered = new Set<string>(), questions = new Set<string>();
  for (const link of data.relations) {
    if (link.supersededBy) continue;
    const to = parentOf(link);
    if (!to || !byId.has(to)) continue;
    const text = link.sourceMessageId ? byId.get(link.sourceMessageId) : undefined;
    if (link.sourceMessageId && !text) continue;
    if (link.relationType === 'AGREE') {
      const authors = votes.get(to) ?? new Set<string>();
      authors.add(link.authorId);
      votes.set(to, authors);
    } else if (text) {
      const byHost = text.author === speaker.trim() && !imported(text);
      if (byHost && link.relationType === 'REPLY') answered.add(to);
      if (!byHost && link.relationType === 'REFERENCE' &&
        (link.payload as {label?:string}|null)?.label === '追问') questions.add(text.id);
    }
  }
  return rows.filter(row=>!answered.has(row.id) && (votes.has(row.id) || questions.has(row.id)))
    .map(row=>({row, votes:votes.get(row.id)?.size ?? 0, question:questions.has(row.id)}))
    .sort((a,b)=>b.votes-a.votes || Number(b.question)-Number(a.question));
}

export function decisions(row: Row): Decision[] {
  if (row.kind !== 'TEXT' || !canTakeDown(row)) return [];
  const part = row.parts?.find(p => p.id === 'comment-decisions');
  if (part?.type !== 'data' || !Array.isArray(part.value)) return [];
  return part.value.filter((d): d is Decision => !!d && typeof d === 'object' && !Array.isArray(d)
    && typeof d.targetId === 'string' && typeof d.relationId === 'string' && typeof d.counted === 'boolean'
    && (d.by === 'model' || d.by === 'clarification' || d.by === 'host' || d.by === 'withdrawal')
    && intents.some(intent => intent === d.intent));
}
export function decisionPart(list: Decision[]): Part {
  return {type:'data',id:'comment-decisions',value:list as Json};
}
export const isStance = (kind?: string | null) => kind === 'AGREE' || kind === 'DISAGREE';
export const isOpinion = (intent?: string) => intent === '赞同' || intent === '反对';

export function nativeRelation(intent: string, count: boolean) {
  if (intent === '赞同' && count) return {relationType:'AGREE' as const};
  if (intent === '反对' && count) return {relationType:'DISAGREE' as const};
  if (intent === '回复') return {relationType:'REPLY' as const};
  // A presenter action can have the same text as an authored reference label.
  return {relationType:'REFERENCE' as const, payload:{label:intent, source:'gonglun-local-comment'}};
}

function checkPrevious(data: ExportData, row: Row, previous: Decision) {
  if (!previous.relationId) return previous.intent === '独立发言';
  const relation = data.relations.find(r => r.id === previous.relationId);
  const record = data.messages.find(m => m.id === previous.relationId);
  const expected = nativeRelation(previous.intent, previous.counted);
  return !!relation && !!record && !relation.supersededBy && !record.supersededBy
    && record.kind === 'RELATION' && record.authorId === row.authorId && relation.authorId === row.authorId
    && relation.sourceMessageId === row.id && record.sourceMessageId === row.id
    && parentOf(relation) === previous.targetId && expected.relationType === relation.relationType
    && expected.relationType === record.relationType && (expected.relationType !== 'REFERENCE'
      || (relation.payload as { label?:string } | null)?.label === previous.intent);
}

/** Supersede only the relation created for an AI interpretation. The original
 * body, its identity, subsequent replies and every earlier decision survive.
 * projectWorkbenchSnapshot already excludes superseded rows from counts. */
export async function reviseLocalComment(data: ExportData, edit: DecisionEdit, options: {
  countStances?: boolean;
  clarificationId?: string;
} = {}) {
  if (!isPlainLocalFile(data)) throw new Error(translate('只能修正普通本地讨论中的 AI 判断。'));
  const index = data.messages.findIndex(m => m.id === edit.sourceId);
  const row = data.messages[index], history = row && decisions(row), old = history?.at(-1);
  if (!old || history.length !== edit.version || !checkPrevious(data, row, old))
    throw new Error(translate('这条判断已更新或不属于 AI，请重新选择。'));
  const origin = imported(row)!;
  if (options.clarificationId) {
    const evidence = data.messages.find(m => m.id === options.clarificationId);
    if (!origin.stable || old.by === 'host' || !evidence || evidence.kind !== 'TEXT'
      || evidence.authorId !== row.authorId || evidence.id === row.id || imported(evidence)?.session !== origin.session
      || (origin.basis === 'replyTo' && old.targetId !== edit.targetId))
      throw new Error(translate('没有可用的同一观众澄清，或主播已确认此判断。'));
  }
  const independent = edit.intent === '独立发言';
  const target = independent ? undefined : data.messages.slice(0,index).find(m => m.id === edit.targetId && activeText(m));
  if (!intents.includes(edit.intent) || !independent && !target) throw new Error(translate('请选择这条弹幕之前的有效发言。'));
  const counted = !!(target && origin.stable && options.countStances !== false && isOpinion(edit.intent)
    && target.authorId !== row.authorId && !data.relations.some(r => r.id !== old.relationId && !r.supersededBy
      && r.authorId === row.authorId && isStance(r.relationType) && parentOf(r) === target.id));
  const updated: Decision = {intent:edit.intent,targetId:target?.id ?? '',relationId:'',counted,
    ...(options.clarificationId ? {by:'clarification',evidenceId:options.clarificationId} : {by:'host'})};
  if (old.intent === updated.intent && old.targetId === updated.targetId && old.counted === counted) {
    if (old.by === updated.by || options.clarificationId) return data;
    updated.relationId = old.relationId; // Explicitly lock an unchanged suggestion.
  }
  let next = data;
  if (target && !updated.relationId) {
    const actor = data.users?.find(u => u.id === row.authorId);
    if (!actor) throw new Error(translate('发言人信息缺失，未修改原记录。'));
    const draft = new LocalDiscussion(data,actor);
    const relation = await draft.createRelation('root',{...nativeRelation(updated.intent, counted),
      sourceMessageId:row.id, targetRefs:[{kind:'message',messageId:target.id}]});
    updated.relationId = relation.id;
    await draft.commit(async result => { next = result; });
  }
  const retire = old.relationId && old.relationId !== updated.relationId ? old.relationId : undefined;
  // Detaching a misclassified comment returns it to its own text card.
  const supersededBy = updated.relationId || row.id;
  const parts = row.parts!.map(p => p.id === 'comment-decisions' ? decisionPart([...history,updated]) : p);
  return {...next,viewerUsername:data.viewerUsername,view:data.view,
    messages:next.messages.map(m => m.id === row.id ? {...m, parts} : m.id === retire ? {...m,supersededBy} : m),
    relations:next.relations.map(r => r.id === retire ? {...r,supersededBy} : r)};
}

/** A trusted removal event or an explicit host action can mask an imported
 * comment. This is deliberately separate from the model's relation-only API.
 * The source file is read-only. The working copy keeps the ID for deduplication
 * and references, but drops the withdrawn content and deactivates its votes. */
export function takeDownComment(data: ExportData, id:string): ExportData {
  const row = data.messages.find(m => m.id === id);
  if (!isPlainLocalFile(data) || !row || !canTakeDown(row)) return data;
  const meta = imported(row)!;
  const withdrawn: Part = {id:'comment-origin',type:'data',value:{
    format:'gonglun-local-comment',session:meta.session,event:meta.event,withdrawn:true,
    ...(meta.topic && {topic:meta.topic}),
  }};
  const retired = new Set<string>();
  const related = new Set<string>();
  for (const r of data.relations) {
    if (r.supersededBy) continue;
    if (r.id === id || r.sourceMessageId === id || parentOf(r) === id && isStance(r.relationType)) {
      retired.add(r.id);
      if (r.sourceMessageId && r.sourceMessageId !== id) related.add(r.sourceMessageId);
    }
  }
  const placeholder = '（弹幕已下屏）';
  const action = row.kind !== 'TEXT' && data.relations.find(r=>r.id===id);
  const supersededBy = action ? parentOf(action) ?? id : id;
  const messages = data.messages.map(m => {
    if (m.id === id && m.kind === 'TEXT') {
      const parts:Part[] = [{id:'body',type:'text',text:placeholder},...m.parts!.filter(p=>p.id==='local-origin'),withdrawn];
      return {...m, content:placeholder,parts};
    }
    if (retired.has(m.id)) return {...m,supersededBy};
    if (related.has(m.id)) {
      const history = decisions(m);
      if (retired.has(history.at(-1)?.relationId ?? '')) {
        const next:Decision = {by:'withdrawal',intent:'独立发言',targetId:'',relationId:'',counted:false};
        return {...m,parts:m.parts!.map(p=>p.id==='comment-decisions'?decisionPart([...history,next]):p)};
      }
    }
    return m;
  });
  return {...data,messages,relations:data.relations.map(r=>retired.has(r.id)?{...r,supersededBy}:r)};
}

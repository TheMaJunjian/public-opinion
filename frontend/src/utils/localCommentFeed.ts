import { translate } from '../i18n/messages';
import type { ExportData } from '../api/client';
import type { User } from '../types';
import type { Part } from '@gonglun/core';
import { LocalDiscussion } from './localDiscussion';
import type { CommentCandidate, CommentMatch, CommentMatcher } from './localCommentInference';
import { type Decision, type DecisionEdit, decisions, decisionPart, imported, isPlainLocalFile,
  activeText, isOpinion, isStance, nativeRelation, parentOf, reviseLocalComment, takeDownComment } from './localCommentReview';
export { isPlainLocalFile } from './localCommentReview';

/** Created by host adapters only. File events cannot supply native IDs or parts. */
export type SourceCandidate = {
  recordId:string; origin:Extract<Part,{type:'data'}>; time?:string; parentId?:string;
};
export type CommentLine = { id: string; text: string; actor?: string; replyTo?: string; literal?: true; candidate?:SourceCandidate };
export type CommentEvent = CommentLine & { action?: 'remove' };
export type HostPlacement = Pick<Decision,'intent'|'targetId'>;
type Topic = { id: string; number: number; text: string };

// An offline build can supply a local embedding model. File contents cannot
// select an endpoint, load code, impersonate the host or submit graph commands.
let match: CommentMatcher | undefined;
export function setLocalCommentMatcher(matcher?: CommentMatcher) { match = matcher; }
export function hasLocalCommentMatcher() { return !!match; }
let rehearsal: readonly CommentLine[] = [];
export function registerHostExamples(entries: readonly CommentLine[]) { rehearsal=entries; }
export function hostExamples(data:ExportData) {
  return data.scope.title?.startsWith('【模拟演练】') ? rehearsal : [];
}

export function parseCommentLines(lines: string[], start: number, json: boolean, allowActorPrefix = true): CommentEvent[] {
  return lines.flatMap<CommentEvent>((raw, i) => {
    const line = start + i, value = raw.trim();
    if (!value) return [];
    const invalid = () => new Error(translate('弹幕文件第 {0} 行无效，请检查格式和长度。', line));
    if (value.length > (json ? 32768 : 8192)) throw invalid();
    const valid = (s: unknown, max: number):s is string => typeof s === 'string' && !!s.trim() && s.length <= max && !/\p{Cc}/u.test(s);
    let row;
    if (json) {
      try { row = JSON.parse(value); } catch { throw invalid(); }
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw invalid();
      // The file producer supplies authorized, visible events only. An
      // explicit local retraction is never parsed from the comment body.
      if (row.type === 'remove') {
        if (!valid(row.id,200)) throw invalid();
        return [{action:'remove' as const,id:'id:'+row.id,text:''}];
      }
      const visible = (r: Record<string,unknown>) =>
        (r.visible === undefined || r.visible === true) && (r.approved === undefined || r.approved === true)
        && (r.status === undefined || r.status === 'visible' || r.status === 'approved');
      if (!visible(row)) return [];
      // Documented Douyin OPEN_LIVE_DATA envelopes can mix comments with
      // likes, gifts, follows etc. No raw profile, nickname or avatar is kept.
      if (row.eventName !== undefined && row.eventName !== 'OPEN_LIVE_DATA') return [];
      const payload = row.eventName === 'OPEN_LIVE_DATA' ? row.params?.payload : row.payload;
      if (payload !== undefined || row.msg_type !== undefined || row.msg_type_str !== undefined) {
        const items = payload ?? [row];
        if (!Array.isArray(items) || items.length > 128) throw invalid();
        return items.flatMap((event:Record<string,unknown>) => {
          if (!event || typeof event !== 'object' || !visible(event)) return [];
          if (event.msg_type !== 2 && event.msg_type_str !== 'live_comment'
            || (event.msg_type !== undefined && event.msg_type !== 2)
            || (event.msg_type_str !== undefined && event.msg_type_str !== 'live_comment')) return [];
          if (!valid(event.msg_id,200) || !valid(event.content,1024)) throw invalid();
          const actor = valid(event.sec_open_id,128) ? event.sec_open_id.trim() : undefined;
          return [{id:'id:'+event.msg_id,text:event.content.trim(),actor,literal:true as const}];
        });
      }
      if (row.type !== undefined && row.type !== 'comment') return [];
    } else {
      const parts = allowActorPrefix && /^([^|\r\n]{1,128})\s*\|\s*(.+)$/.exec(value);
      row = parts ? { actor: parts[1], text: parts[2] } : { text: value };
    }
    if (!valid(row.text, 1024) || (row.actor !== undefined && !valid(row.actor, 128))
      || (row.id !== undefined && !valid(row.id, 200)) || (row.replyTo !== undefined && !valid(row.replyTo, 200))) throw invalid();
    return [{ id: row.id ? 'id:' + row.id : 'line:' + line + ':' + value, text: row.text.trim(), actor: row.actor?.trim(),
      ...(row.replyTo ? { replyTo: 'id:' + row.replyTo } : {}) }];
  });
}

const digest = async (key: string) => Array.from(new Uint8Array(await crypto.subtle.digest(
  'SHA-256', new TextEncoder().encode(key))), n => n.toString(16).padStart(2, '0')).join('');
const target = (messageId: string) => ({ kind: 'message' as const, messageId });
const prefix = (n: number) => String(n).padStart(2, '0') + ' · ';

type Row = ExportData['messages'][number];
type Context = { text: CommentCandidate; authorId: string };
const permitted = new Set(['赞同','反对','补充','追问','回复','模型关联']);

// Native host messages and replies are eligible too. Prefer recent context,
// reserving space for the initial proposals when reactions arrive in bursts.
function candidatesOf(history: Map<string, Context>, direct?: string) {
  if (direct) return history.has(direct) ? [history.get(direct)!.text] : [];
  const items = Array.from(history.values());
  if (items.length<=48) return items.map(item=>item.text);
  const roots=items.slice(0,-32).map(item=>item.text).filter(item=>item.role==='topic'||item.role==='native');
  // Keep the original agenda even when a burst of unrelated standalone
  // comments fills the recent window. Preserve order for explicit "楼上".
  const retained=roots.length<=16?roots:[...roots.slice(0,8),...roots.slice(-8)];
  return [...retained,...items.slice(-32).map(item=>item.text)];
}

// Pending text stays in the host window until the host chooses an action.
// Neither previewing nor skipping a line runs a LocalDiscussion transaction.
export async function pendingComments(data: ExportData, lines: readonly CommentEvent[]) {
  if (!isPlainLocalFile(data)) return [];
  const existing = new Set<string>();
  let session = '';
  for (const row of data.messages) {
    const meta = imported(row);
    if (meta) {session ||= meta.session; existing.add(meta.event);}
  }
  const withdrawn = new Set(lines.filter(r=>r.action==='remove').map(r=>r.id));
  const fresh: CommentLine[] = [];
  for (const line of lines) {
    if (line.action || withdrawn.has(line.id)) continue;
    withdrawn.add(line.id);
    if (!session || !existing.has(await digest(session+'/event/'+line.id))) fresh.push(line);
  }
  return fresh;
}

export async function previewLocalComment(data:ExportData, line:CommentLine, signal?:AbortSignal) {
  if (!match || !isPlainLocalFile(data)) return;
  const history = new Map<string, Context>(), parents = new Map<string,string>();
  for (const rel of data.relations) {
    const parent = parentOf(rel);
    if (rel.sourceMessageId && parent && !rel.supersededBy) parents.set(rel.sourceMessageId,parent);
  }
  const first = data.messages.find(m => !!imported(m));
  const key = line.replyTo && first && await digest(imported(first)!.session+'/event/'+line.replyTo);
  let replyToId=line.candidate?.parentId;
  for (const row of data.messages) {
    if (!activeText(row) || !row.content) continue;
    const parentId = parents.get(row.id);
    if (key && imported(row)?.event === key) replyToId = row.id;
    history.set(row.id,{authorId:row.authorId,text:{id:row.id,text:row.content.replace(/^\d+ · /,''),parentId,
      role:isOpinion(decisions(row).at(-1)?.intent) ? 'stance' : parentId ? 'reply' : imported(row) ? 'topic' : 'native'}});
  }
  if (line.replyTo && !replyToId || replyToId && !history.has(replyToId)) return;
  const candidates = candidatesOf(history,replyToId);
  const suggestion = await match(line.text,candidates,{replyToId,signal});
  if (suggestion && permitted.has(suggestion.intent) && candidates.some(c=>c.id===suggestion.targetId)) return suggestion;
}

// Clarification is an additional piece of evidence, not an instruction to
// edit the archive. Interleaved chat is allowed, but the author, time window
// and candidate set must all match the original decision.
const clarifying = /^(?:不对[，, ]*|等等[，, ]*|更正一下[，, ]*)?(?:我)?(?:刚才|刚刚|之前|上一条|上条|前面|前一句|上一句)?(?:我)?(?:说的(?:是|不是)|指的(?:是|不是)|的?意思是|不是反对|不是赞成|不是赞同|不是支持|只是(?:想)?问|是(?:在|想)?问|是(?:在|想)?补充|那句(?:是|不是))/;
function priorStatement(data: ExportData, actor: string, direct?: string) {
  let inspected = 0;
  for (let i = data.messages.length - 1; i >= 0 && inspected < 24; i--) {
    const row = data.messages[i];
    if (row.kind !== 'TEXT') continue;
    inspected++;
    if (row.authorId !== actor || direct && row.id !== direct) continue;
    const age = Date.now() - Date.parse(row.createdAt);
    return age >= 0 && age <= 120000 && decisions(row).length && imported(row)?.stable ? row : undefined;
  }
}

/** A second pass may only suggest an earlier text card and a known intent. */
export async function suggestLocalRevision(data: ExportData, sourceId: string, clue = '', signal?: AbortSignal): Promise<DecisionEdit | undefined> {
  const row = data.messages.find(m => m.id === sourceId);
  const history = row && decisions(row), old = history?.at(-1);
  if (!isPlainLocalFile(data) || !match || !row || !old || !history) return;
  const contextual = new Map<string, Context>(), parents = new Map<string,string>();
  for (const rel of data.relations) {
    const parent = parentOf(rel);
    if (rel.sourceMessageId && parent && !rel.supersededBy) parents.set(rel.sourceMessageId,parent);
  }
  for (const item of data.messages) {
    if (item.id === row.id) break;
    if (!activeText(item) || !item.content) continue;
    const parentId = parents.get(item.id);
    contextual.set(item.id,{authorId:item.authorId,text:{id:item.id,text:item.content.replace(/^\d+ · /,''),
      parentId,role:isOpinion(decisions(item).at(-1)?.intent) ? 'stance' : parentId ? 'reply' : imported(item) ? 'topic' : 'native'}});
  }
  const forced = imported(row)?.basis === 'replyTo' ? old.targetId : undefined;
  const candidates = candidatesOf(contextual,forced);
  const supplied = clue.trim() || (old.evidenceId ? data.messages.find(m=>m.id===old.evidenceId && activeText(m))?.content : '') || '';
  let evidence = supplied.replace(/^[^，,。]{0,28}不是[^，,。]{1,32}(?:[，,。 ]+|而)(?:我)?(?:只是|而是|是|在|想){1,4}/,'')
    .replace(/^(?:不对[，, ]*|等等[，, ]*|更正一下[，, ]*)?(?:我|他|她)?(?:刚才|刚刚|之前|上一条|上条|前面|前一句|上一句)?(?:我)?(?:说的是|指的是|的?意思是|那句是)[，, ]*/,'')
    .replace(/[，,。 ]+(?:而)?不是.+$/,'').trim();
  const intentHint = /^(?:我)?(?:只是|是|想|在|刚才|要|就|单纯){0,4}(追问|问|想问|补充|支持|赞同|同意|赞成|反对|不同意|不支持|不赞同)/.exec(evidence);
  const hint = intentHint?.[1];
  const clarified = !hint ? undefined : hint.includes('问') ? '追问' : hint === '补充' ? '补充'
    : /^(?:反对|不)/.test(hint) ? '反对' : '赞同';
  if (intentHint) evidence = evidence.slice(intentHint[0].length).replace(/^(?:的是|的是说|的|一下|这个|那个)/,'');
  const query = evidence || (supplied ? '' : row.content ?? '');
  const result = query && candidates.length ? await match(query, candidates, {replyToId:forced,signal}) : undefined;
  signal?.throwIfAborted();
  if (result && (!permitted.has(result.intent) || !candidates.some(c => c.id === result.targetId))) return;
  const targetId = result?.targetId ?? (clarified ? old.targetId : '');
  if (!targetId || !contextual.has(targetId)) return;
  const targetOnly = /(?:说的|指的)(?:不是|是)/.test(supplied) && !/[?？吗呢]|补充|反对|同意|赞成|支持/.test(evidence);
  const intent = clarified ?? (supplied && (targetOnly || result?.intent === '模型关联') && old.intent !== '独立发言' ? old.intent : result?.intent);
  if (!intent) return;
  return {sourceId,version:history.length,targetId,intent};
}

/** Stage a whole batch with native local transactions. The caller publishes
 * just one revision after checking that the host is still in the same file. */
export async function appendLocalComments(source: ExportData, lines: CommentEvent[], options: {
  matchTopics?: boolean; countStances?: boolean; allowClarifications?: boolean; signal?: AbortSignal; withdrawn?:Set<string>;
  placement?: HostPlacement; literal?: boolean;
} = {}) {
  if (!isPlainLocalFile(source)) throw new Error(translate('只能跟读到普通本地讨论。'));
  options.signal?.throwIfAborted();
  const placement = options.placement;
  if (placement && (lines.length !== 1 || lines[0].action || placement.intent !== '独立发言' &&
    (!permitted.has(placement.intent) || !source.messages.some(m=>m.id===placement.targetId && activeText(m)))))
    throw new Error(translate('请先选一条仍在讨论中的消息。'));
  const blocked = options.withdrawn ?? new Set<string>();
  let removed = 0;
  for (const line of lines) if (line.action === 'remove') {
    blocked.add(line.id);
    const current = source.messages.map(imported).find(meta=>meta?.session);
    if (!current) continue;
    const key = await digest(current.session + '/event/' + line.id);
    const record = source.messages.find(row=>imported(row)?.event === key);
    if (record) {
      const next = takeDownComment(source,record.id);
      if (next !== source) {source=next;removed++;}
    }
  }
  const events = new Set<string>(), votes = new Set<string>(), topics = new Map<number, Topic>();
  const people = new Map<string, User>(source.users?.map(user => [user.id, user]));
  const history = new Map<string, Context>(), byEvent = new Map<string, string>();
  const proposals = new Map<string, number>();
  const links = new Map<string, { type: string; parentId: string }>();
  for (const rel of source.relations) {
    const parentId = parentOf(rel);
    if (!parentId || !rel.relationType || rel.supersededBy) continue;
    if (isStance(rel.relationType)) votes.add(rel.authorId + '/' + parentId);
    if (rel.sourceMessageId && (isStance(rel.relationType) || ['REFERENCE','REPLY'].includes(rel.relationType)))
      links.set(rel.sourceMessageId, {type:rel.relationType, parentId});
  }
  function remember(row: Row) {
    const meta = imported(row);
    if (!activeText(row) || !row.content) return;
    const link = links.get(row.id);
    const text = meta?.topic ? row.content.replace(/^\d+ · /, '') : row.content;
    if (meta?.event) byEvent.set(meta.event, row.id);
    if (meta?.topic) {
      topics.set(meta.topic, {id:row.id,number:meta.topic,text});
      proposals.set(row.id,meta.topic);
    }
    history.set(row.id, {authorId:row.authorId, text: { id:row.id,text, parentId:link?.parentId,
      role: isStance(link?.type) || isOpinion(decisions(row).at(-1)?.intent) ? 'stance'
        : link ? 'reply' : meta?.topic ? 'topic' : !meta ? 'native' : 'other' } });
  }
  let session = '', personCount = 0, lastTopic = 0;
  for (const row of source.messages) {
    remember(row);
    const meta = imported(row);
    if (!meta) continue;
    session ||= meta.session;
    events.add(meta.event);
    // Retractions leave a gap. A late vote for that number must never land
    // on a different proposal, including after the file has been reopened.
    if (meta.topic && Number.isSafeInteger(meta.topic)) lastTopic = Math.max(lastTopic, meta.topic);
    const number = /^观众·(\d+)$/.exec(row.author);
    if (number) personCount = Math.max(personCount, Number(number[1]));
  }
  session ||= crypto.randomUUID();
  let data = source, added = 0, skipped = 0, uncounted = 0, linked = 0, counted = 0, revised = 0, failed = false;
  const infer = !placement && options.matchTopics && match;
  for (const line of lines) {
    options.signal?.throwIfAborted();
    if (line.action === 'remove' || blocked.has(line.id)) continue;
    // Only an explicit presenter action can promote a candidate. A withdrawn
    // source still occupies its ID, so a later refresh cannot resurrect it.
    if (line.candidate && (!placement || data.messages.some(m=>m.id===line.candidate!.recordId))) { skipped++; continue; }
    const event = await digest(session + '/event/' + line.id);
    if (events.has(event)) { skipped++; continue; }
    const id = 'local:user:' + (await digest(session + '/actor/' + (line.actor ?? ''))).slice(0, 32);
    const user = people.get(id) ?? { id, username: line.actor ? '观众·' + String(++personCount).padStart(3, '0') : '匿名观众',
      createdAt: new Date().toISOString() };
    const literal = line.literal || options.literal;
    const raw = line.replyTo || placement || literal;
    const vote = raw ? null : /^(赞同|反对|想听)\s*#?(\d{1,5})$/.exec(line.text);
    const reply = raw ? null : /^(追问|补充|回复|异议)\s*#?(\d{1,5})\s+(.+)$/.exec(line.text);
    const proposal = raw ? null : /^提案\s+(.+)$/.exec(line.text);
    const explicit = vote ?? reply;
    const parent = explicit ? topics.get(Number(explicit[2])) : undefined;
    const counts = vote && vote[1] !== '想听' && parent && line.actor && options.countStances !== false &&
      history.get(parent.id)?.authorId !== id;
    if (counts && votes.has(id + '/' + parent!.id)) { skipped++; continue; }
    const draft = new LocalDiscussion(data, user);
    let topic: number | undefined, ballot: string | undefined, prediction: CommentMatch | undefined;
    let decision: Decision | undefined;
    let revision: DecisionEdit | undefined;
    if (counts) {
      ballot = parent!.id;
      await draft.createRelation('root', { relationType: vote && vote[1] === '赞同' ? 'AGREE' : 'DISAGREE',
        targetRefs: [target(parent!.id)] });
    } else {
      let body = reply && parent ? reply[3] : line.text;
      if (explicit && !parent || vote && vote[1] !== '想听') {
        uncounted++;
      }
      const direct = line.replyTo && byEvent.get(await digest(session + '/event/' + line.replyTo));
      const prior = infer && line.actor && !explicit && !proposal && (!line.replyTo || direct) && clarifying.test(body)
        ? priorStatement(data,id,direct) : undefined;
      if (prior) {
        if (options.allowClarifications !== false && decisions(prior).at(-1)?.by !== 'host') {
          try { revision = await suggestLocalRevision(data,prior.id,body,options.signal); }
          catch { failed = true; }
          options.signal?.throwIfAborted();
        }
      } else if (!explicit && !proposal && infer && !failed && history.size && (!line.replyTo || direct)) {
        const candidates = candidatesOf(history, direct);
        try {
          const suggestion = await infer(body, candidates, {replyToId:direct, signal:options.signal});
          if (suggestion && permitted.has(suggestion.intent) && candidates.some(c => c.id === suggestion.targetId))
            prediction = suggestion;
        } catch {
          // Losing a local model must never drop the messages or invent votes.
          failed = true;
        }
        options.signal?.throwIfAborted();
      }
      const parentId = placement ? (placement.intent === '独立发言' ? undefined : placement.targetId)
        : prior?.id ?? parent?.id ?? direct ?? prediction?.targetId;
      if (!parentId && !explicit && !line.replyTo) {
        topic = ++lastTopic;
        if (!placement && !literal && (proposal || !infer)) body = prefix(topic) + (proposal ? proposal[1] : body);
      }
      const text = await draft.createMessage('root', { content: body }, line.candidate?.recordId);
      if (placement) {
        decision = {by:'host',intent:placement.intent,targetId:parentId??'',relationId:'',counted:false};
      } else if (infer && !prior && !explicit && !proposal && !failed && (!line.replyTo || prediction)) {
        decision = {by:'model',intent:prediction?.intent ?? '独立发言',targetId:parentId ?? '',relationId:'',counted:false};
      }
      if (parentId) {
        const intent = placement?.intent ?? (prior ? '澄清' : prediction?.intent ?? reply?.[1] ?? '回复');
        const attitude = isOpinion(intent);
        const count = attitude && options.countStances !== false && line.actor &&
          history.get(parentId)?.authorId !== id && !votes.has(id + '/' + parentId);
        if (count) { ballot = parentId; counted++; }
        else if (attitude) uncounted++;
        // Exactly the native "stance with text" or "引用 → 自定义" action.
        // An uncounted opinion remains readable without affecting totals.
        const native = nativeRelation(intent,!!count);
        const relation = await draft.createRelation('root', { ...native, sourceMessageId: text.id,
          targetRefs: [target(parentId)] });
        if (decision) {decision.relationId = relation.id; decision.counted = !!count;}
        links.set(text.id, { type:native.relationType, parentId });
        if (prediction) linked++;
      }
    }
    await draft.commit(async next => {
      const first = next.messages[data.messages.length];
      const origin = { id: 'comment-origin', type: 'data' as const, value: {
        format: 'gonglun-local-comment', session, event, ...(topic && { topic }),
        ...(ballot && proposals.has(ballot) ? { vote: proposals.get(ballot)! } : {}),
        stable:!!line.actor, ...(prediction ? { basis: prediction.basis } : {}),
      } };
      // Native messages share their newly-created parts with the relation row.
      first.parts!.push(origin);
      if (line.candidate) {
        first.parts!.push(line.candidate.origin);
        const time = line.candidate.time;
        if (time && Number.isFinite(Date.parse(time))) first.createdAt = new Date(time).toISOString();
      }
      if (decision) first.parts!.push(decisionPart([decision]));
      remember(first);
      if (ballot) votes.add(id + '/' + ballot);
      data = next;
      if (revision) {
        const original = next.messages.find(m => m.id === revision!.sourceId)!;
        const last = decisions(original).at(-1)!;
        if (last.intent === revision.intent && last.targetId === revision.targetId) return;
        data = await reviseLocalComment(next,revision,{clarificationId:first.id,countStances:options.countStances});
        if (data !== next) {
          revised++;
          const edited = data.messages.find(m => m.id === original.id)!;
          const latest = decisions(edited).at(-1)!;
          if (last.counted) votes.delete(id + '/' + last.targetId);
          if (latest.counted) votes.add(id + '/' + latest.targetId);
          links.set(edited.id,{type:nativeRelation(latest.intent,latest.counted).relationType,parentId:latest.targetId});
          remember(edited);
        }
      }
    });
    people.set(id, user);
    added++; events.add(event);
  }
  options.signal?.throwIfAborted();
  if (added) {
    data.viewerUsername = source.viewerUsername;
    data.view = source.view;
  }
  return { data, added, skipped, uncounted, linked, counted, revised, removed, failed };
}

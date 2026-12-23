import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Participation } from '@gonglun/core';
import type { CommandEnvelope } from '../../api/commandBatch';
import { isVote, publicText, type Draft, type PublicationReceipt } from './participation';

const prefix = 'gonglun:discussion-draft:';
export const draftKey = (owner?: string, id?: string) => prefix + JSON.stringify([owner ?? null, id ?? null]);

// null means the entry was removed. undefined means storage is unavailable.
export function readDraft(key: string): string | null | undefined {
  try { return sessionStorage.getItem(key); }
  catch { return undefined; }
}

type Saved = Draft & { savedAt?: number };
const responses: Participation[] = ['reply', 'agree', 'disagree', 'recap', 'reference'];
export function restoreDraft(raw: string | null | undefined, actions: Participation[]): Saved | null {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw);
    if (saved && actions.includes(saved.action) && typeof saved.content === 'string' && typeof saved.points === 'string')
      return { action: saved.action, content: saved.content, points: saved.points, omitReason: saved.omitReason === true,
        revision: Number.isSafeInteger(saved.revision) && saved.revision > 0 ? saved.revision : undefined,
        savedAt: Number.isSafeInteger(saved.savedAt) && saved.savedAt > 0 && saved.savedAt < 8.64e15 ? saved.savedAt : undefined };
  } catch { /* A malformed entry must not prevent reading a discussion. */ }
  return null;
}

export function storeDraft(key: string, draft: Draft | null) {
  if (!draft) { sessionStorage.removeItem(key); return; }
  const previous = restoreDraft(readDraft(key), [draft.action]);
  // Merely reopening an old editor should not reorder the user's drafts.
  if (previous && previous.content === draft.content && previous.points === draft.points &&
    previous.omitReason === !!draft.omitReason && previous.revision === draft.revision) return;
  sessionStorage.setItem(key, JSON.stringify({ ...draft, savedAt: Date.now() }));
}

export type LocalDraft = { key: string; owner?: string; id?: string; draft: Saved; sending: boolean };
function listDrafts(owner?: string) {
  const entries: LocalDraft[] = [];
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      let parts;
      try { parts = JSON.parse(key.slice(prefix.length)); } catch { continue; }
      if (!Array.isArray(parts) || parts.length !== 2 || parts[0] !== (owner ?? null)) continue;
      const id = parts[1];
      if (id !== null && (typeof id !== 'string' || !id.trim() || id.length > 200)) continue;
      if (key !== draftKey(owner, id)) continue;
      const draft = restoreDraft(readDraft(key), id ? responses : ['start']);
      if (!draft || !draft.content.trim() && draft.action !== 'agree' && draft.action !== 'disagree') continue;
      entries.push({ key, owner, id: id ?? undefined, draft, sending: publishing.has(key) });
    }
  } catch { return []; }
  return entries.sort((a, b) => (b.draft.savedAt ?? 0) - (a.draft.savedAt ?? 0));
}

export function useLocalDrafts(owner?: string) {
  const [entries, setEntries] = useState<LocalDraft[]>([]);
  useLayoutEffect(() => {
    const refresh = () => setEntries(listDrafts(owner));
    refresh();
    return subscribe(refresh);
  }, [owner]);
  return entries;
}

export function discardDraft(entry: LocalDraft) {
  if (publishing.has(entry.key)) return false;
  try {
    const current = restoreDraft(readDraft(entry.key), [entry.draft.action]);
    if (!current || current.savedAt !== entry.draft.savedAt) return false;
    if (entry.owner) stopReminder(entry.owner, entry.id);
    storeDraft(entry.key, null);
    listeners.forEach(notify => notify());
    return true;
  } catch { return false; }
}

// Only the one reminder explicitly chosen in this tab is active. It holds a
// pointer and the previous estimate, never a second copy or a publish command.
type Reminder = { id?: string; total: number; version: number; savedAt?: number };
const reminderKey = (owner: string) => 'gonglun:discussion-reminder:' + JSON.stringify(owner);

export function startReminder(owner: string, id: string | undefined, draft: Draft, total: number, version: number) {
  const key = draftKey(owner, id);
  const saved = restoreDraft(readDraft(key), [draft.action]);
  if (!saved || publishing.has(key) || draft.content !== saved.content || draft.points !== saved.points ||
    !!draft.omitReason !== saved.omitReason) return false;
  try {
    sessionStorage.setItem(reminderKey(owner), JSON.stringify({ id, total, version, savedAt: saved.savedAt }));
    return true;
  } catch { return false; }
}

function readReminder(owner: string): Reminder | undefined {
  const raw = readDraft(reminderKey(owner));
  if (!raw) return;
  try {
    const { id, total, version, savedAt } = JSON.parse(raw);
    if (id !== undefined && (typeof id !== 'string' || !id.trim() || id.length > 200)) return;
    if (!Number.isSafeInteger(total) || total < 1 || !Number.isSafeInteger(version)) return;
    const draft = restoreDraft(readDraft(draftKey(owner, id)), id ? responses : ['start']);
    if (draft && draft.savedAt === savedAt) return { id, total, version, savedAt };
  } catch { /* Ignore invalid local data. */ }
}

export function stopReminder(owner: string, id?: string) {
  const reminder = readReminder(owner);
  if (!reminder || reminder.id !== id) return;
  try {
    sessionStorage.removeItem(reminderKey(owner));
    listeners.forEach(notify => notify());
  } catch { return; }
  return reminder;
}

export function useDraftReminder(owner?: string) {
  const [reminder, setReminder] = useState<Reminder>();
  useLayoutEffect(() => {
    const refresh = () => setReminder(owner ? readReminder(owner) : undefined);
    refresh();
    return subscribe(refresh);
  }, [owner]);
  return reminder;
}

// A retained editor can still be waiting for its signed batch when a second
// visit opens this exact draft. Only the submitting editor may own the lock.
const publishing = new Map<string, symbol>();
// A result that arrives after navigation belongs to the currently visible
// reader for this account. Never cache a command, draft text or error payload.
export type LateResult = { owner: string; recoveredKey?: string; verified?: boolean; stopped?: boolean; invitationId?: string } &
  ({ id: string; receipt: PublicationReceipt } | { id?: string; receipt?: undefined });
const receivers = new Set<(result: LateResult) => void>();
export function reportLateResult(result: LateResult) {
  receivers.forEach(receive => receive(result));
}
export function useLateResult(receive: (result: LateResult) => void) {
  useLayoutEffect(() => {
    receivers.add(receive);
    return () => { receivers.delete(receive); };
  }, [receive]);
}

export function publicationTarget(batch: CommandEnvelope) {
  const invitation = batch.commands.find(c => c.path === '/relations' && String(c.body.relationType).startsWith('INVITE_'));
  if (invitation) {
    const refs = invitation.body.targetRefs;
    const invitationId = invitation.body.relationType === 'INVITE_RESPONSE' ? invitation.id :
      Array.isArray(refs) ? refs[0]?.messageId as string : undefined;
    return { relation: invitation.body, target: undefined, revision: undefined, invitationId };
  }
  const relation = batch.commands.find(command => command.path === '/relations')?.body;
  const ref = Array.isArray(relation?.targetRefs) ? relation.targetRefs[0] : undefined;
  const target = typeof ref?.messageId === 'string' ? ref.messageId : undefined;
  return { relation, target, revision: ref?.reference?.revision };
}

// A receipt proves what was sent, not what is currently being edited. Keep
// newer drafts, and turn an omitted reason into an ordinary reply only once.
export function recoverPublication(owner: string, batch: CommandEnvelope): LateResult {
  const message = batch.commands.find(command => command.path === '/messages');
  const { relation, target, revision, invitationId } = publicationTarget(batch);
  if (invitationId) return { owner, invitationId, id: invitationId, receipt: '邀答操作已确认，无需再次发送。' };
  const id = target ?? message?.id ?? batch.commands[0]!.id;
  const receipt = '已确认上次发布，无需再次发送。';
  const key = draftKey(owner, target);
  const draft = restoreDraft(readDraft(key), target ? responses : ['start']);
  const recap = (relation?.payload as { discussionNote?: string } | undefined)?.discussionNote === 'recap';
  const action = !relation ? 'start' : recap ? 'recap' : String(relation.relationType).toLowerCase();
  if (!draft || draft.action !== action || publicText(draft) !== (message?.body.content ?? '') ||
    target && draft.revision !== revision || isVote(action) && Number(draft.points) !== relation?.wager)
    return { owner, id, receipt };
  const keep = isVote(action) && draft.content.trim() && !message;
  try {
    stopReminder(owner, target);
    storeDraft(key, keep ? { ...draft, points: '1', action: 'reply', omitReason: true } : null);
    listeners.forEach(notify => notify());
    return { owner, id, recoveredKey: key, receipt: receipt + (keep ? '理由未发布，可在「回复」中继续编辑。' : '') };
  } catch { return { owner, id, receipt: receipt + '草稿未能更新，请勿重复发布。' }; }
}

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export function useDraftSubmission(key: string) {
  const editor = useRef(Symbol());
  const holder = useSyncExternalStore(subscribe, () => publishing.get(key));
  function begin() {
    if (publishing.has(key)) return false;
    publishing.set(key, editor.current);
    listeners.forEach(notify => notify());
    return true;
  }
  function end() {
    if (publishing.get(key) !== editor.current) return;
    publishing.delete(key);
    listeners.forEach(notify => notify());
  }
  return { begin, end, sending: !!holder, elsewhere: !!holder && holder !== editor.current };
}

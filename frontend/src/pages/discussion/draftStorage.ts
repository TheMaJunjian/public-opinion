import { useRef, useSyncExternalStore } from 'react';
import type { Participation } from '@gonglun/core';
import type { Draft } from './participation';

const prefix = 'gonglun:discussion-draft:';
export const draftKey = (owner?: string, id?: string) => prefix + JSON.stringify([owner ?? null, id ?? null]);

export function readDraft(key: string): string | null {
  try { return sessionStorage.getItem(key); }
  catch { return null; }
}

export function restoreDraft(raw: string | null, actions: Participation[]): Draft | null {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw);
    if (saved && actions.includes(saved.action) && typeof saved.content === 'string' && typeof saved.points === 'string')
      return { action: saved.action, content: saved.content, points: saved.points, omitReason: saved.omitReason === true };
  } catch { /* A malformed entry must not prevent reading a discussion. */ }
  return null;
}

export function storeDraft(key: string, draft: Draft | null) {
  if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
  else sessionStorage.removeItem(key);
}

// A retained editor can still be waiting for its signed batch when a second
// visit opens this exact draft. Only the submitting editor may own the lock.
const publishing = new Map<string, symbol>();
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

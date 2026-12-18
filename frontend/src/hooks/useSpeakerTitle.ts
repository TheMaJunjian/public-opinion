import { createContext, useMemo, useState } from 'react';
import { isSpeakerTitle } from '@gonglun/core';
import { CLOUD_SPEAKER_TITLE_PREFIX } from '../utils/cloudMeetingAccount';

// Opt in at the unmetered workbench boundary, including author popovers rendered in portals.
export const SpeakerSignatureMode = createContext<'off' | 'name' | 'full'>('off');

const hiddenKey = 'gonglun:hide-speaker-titles';
function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function save(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch { /* Keep the setting usable for this view when storage is unavailable. */ }
}

/** Only the next-post preference stays on this device. A published title belongs to its message. */
export function useSpeakerTitle(enabled: boolean, viewId: string | undefined, speaker: string | undefined, cloud: boolean) {
  const key = (cloud ? CLOUD_SPEAKER_TITLE_PREFIX : 'gonglun:local-speaker-title:') + JSON.stringify([viewId, speaker]);
  const [choices, setChoices] = useState(() => new Map<string, string>());
  const [hidden, setHidden] = useState(() => read(hiddenKey) === '1');
  const saved = useMemo(() => enabled && speaker && viewId ? read(key) : null, [enabled, speaker, viewId, key]);
  const title = enabled && speaker ? choices.get(key) ?? (isSpeakerTitle(saved) ? saved : '') : '';
  function apply(next: string, hide: boolean) {
    if (!enabled || (next && !isSpeakerTitle(next))) return;
    if (speaker) {
      setChoices(current => new Map(current).set(key, next));
      if (viewId) save(key, next);
    }
    setHidden(hide);
    save(hiddenKey, hide ? '1' : '');
  }
  return { title, hidden, apply };
}

import { createContext, useMemo } from 'react';
import type { Location } from 'react-router-dom';
import type { Draft, PublicationReceipt } from '../pages/discussion/participation';

export type ReaderOrigin = { key: string; id: string; owner: string; visit: number };
export type ReaderEditor = {
  draft: Draft;
  open: boolean;
  preview: boolean;
  checkingPrice: boolean;
  revision: number;
  version?: number;
};
export type ReaderPreview = {
  target: string; revision: number; action: Exclude<Draft['action'], 'start'>; content: string; points: number;
  protocolFee: number;
};

// The two views share a single in-memory handoff. A different history entry,
// account, refresh or unrelated route ends it. Never serialize a draft or a
// confirmation to a link or to browser history.
export type ReaderTrip = {
  key: string; id: string; owner: string;
  editor?: ReaderEditor;
  choosingDraft?: boolean;
  trigger?: HTMLAnchorElement;
  focusEditor?: boolean;
  /** null means the author started a new response after reading a receipt. */
  receipt?: PublicationReceipt | null;
};
export const ReaderGraphContext = createContext<ReaderTrip | undefined>(undefined);

export function readerGraphOrigin(location: Location, owner?: string) {
  const origin: ReaderOrigin | undefined = location.state?.readerOrigin;
  if (location.pathname === '/messages' && origin?.visit === performance.timeOrigin && owner &&
    origin.owner === owner && typeof origin.key === 'string' && typeof origin.id === 'string' && origin.id) return origin;
}

export function useReaderTrip(location: Location, owner?: string) {
  const origin = readerGraphOrigin(location, owner);
  const key = origin?.key ?? location.key;
  const id = origin?.id ?? (location.pathname === '/discussion' && new URLSearchParams(location.search).get('msg')?.trim());
  const trip = useMemo<ReaderTrip | undefined>(() => owner && id ? { key, id, owner } : undefined, [owner, id, key]);
  return { trip, graph: !!origin };
}

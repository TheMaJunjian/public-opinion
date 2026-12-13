import { useSyncExternalStore } from 'react';
import type { UsageEstimate } from '@gonglun/core';

interface PointSnapshot {
  owner: string;
  available: number | null;
  failed: boolean;
  timer: UsageEstimate | null;
}

// The navbar remains the sole owner of the account clock and balance requests.
let latest: PointSnapshot | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function publishReaderPoints(value: PointSnapshot | null) {
  latest = value;
  for (const listener of listeners) listener();
}

export function useReaderPoints(owner?: string) {
  return useSyncExternalStore(subscribe, () => owner && latest?.owner === owner ? latest : null);
}

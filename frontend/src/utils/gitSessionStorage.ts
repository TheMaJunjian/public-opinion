import type { GitPointsPolicy, PointCheckpoint } from '@gonglun/core';
import type { PointProofHead } from './gitPointProofs';

// Logout clears unfinished writes synchronously, including on pages that have
// never loaded a discussion. Keep this state independent of network clients.
export const pendingDeltaPrefix = 'gonglun:git-pending:';
export const pointProofKeyPrefix = '__git_point_proofs__:';
export const pendingDeltas = new Map<string, string>();
export type AuditPin = Pick<GitPointsPolicy, 'repositoryId' | 'journal' | 'journalId' | 'service'> & { checkpoint?: PointCheckpoint; proof?: PointProofHead };
export const gitPointPins = new Map<string, AuditPin>();
export const pendingPointRequests = new Map<string, string[]>();
let proofSession = new AbortController();
export const gitPointsSessionSignal = () => proofSession.signal;

export function clearGitPointsSession() {
  proofSession.abort();
  proofSession = new AbortController();
  pendingPointRequests.clear();
  gitPointPins.clear();
  for (const key of Object.keys(localStorage))
    if (key.startsWith('gonglun:repository-points:verified:')) localStorage.removeItem(key);
  for (const key of Object.keys(sessionStorage))
    if (key.startsWith('gonglun:repository-points:')) sessionStorage.removeItem(key);
}

export function clearPendingGitDeltas() {
  pendingDeltas.clear();
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(pendingDeltaPrefix)) sessionStorage.removeItem(key);
    }
  } catch { /* Storage may be disabled. */ }
}

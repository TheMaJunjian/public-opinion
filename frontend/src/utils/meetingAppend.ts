import type { ExportData } from '../api/client';

// Kept outside the archive. Reloading or rebasing always rebuilds the projection,
// and a live revision must never keep all the previous arrays alive.
const parents = new WeakMap<ExportData, WeakRef<ExportData>>();
export function markMeetingAppend(next: ExportData, previous: ExportData) {
  parents.set(next, new WeakRef(previous));
}
export function meetingAppendParent(next: ExportData) {
  return parents.get(next)?.deref();
}

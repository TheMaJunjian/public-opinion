import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ABOUT_HISTORY_KEY } from '../../utils/aboutNavigation';

const STATE_KEY = '__gonglunWorkbench';
type Marker = { owner: string; id: string; index: number; depth: number };
type Entry<T> = { id: string; snapshot?: T; handledUrl?: string };
type Session<T> = {
  key: unknown; owner: string; entries: Entry<T>[]; index: number;
  hasRouteBack: boolean;
  recorded: boolean; restoring: boolean; moving: boolean; branching: boolean; branchUrl?: string; urlChanged?: boolean;
};

function marker(state: unknown): Marker | null {
  const value = (state as Record<string, unknown> | null)?.[STATE_KEY] as Partial<Marker> | undefined;
  return value && typeof value.owner === 'string' && typeof value.id === 'string'
    && typeof value.index === 'number' && Number.isSafeInteger(value.index) && value.index >= 0 ? value as Marker : null;
}

/** Forward can revisit an older graph after its snapshots were released.
 * The distance back to the route that opened it survives a new session. */
function routeDepth() {
  const active = marker(window.history.state);
  if (!active) return 0;
  return Number.isSafeInteger(active.depth) && active.depth >= 0 ? active.depth : active.index;
}

function writeEntry<T>(session: Session<T>, push: boolean, url?: string) {
  const value: Marker = { owner: session.owner, id: session.entries[session.index].id, index: session.index,
    depth: routeDepth() + (push ? 1 : 0) };
  // Snapshots contain restore closures. Only their IDs belong in structured browser state.
  // Retain the router key/state so offline documents and the composer stay mounted.
  const state = { ...window.history.state, [STATE_KEY]: value };
  const before = window.location.href;
  if (push) window.history.pushState(state, '', url);
  else window.history.replaceState(state, '', url);
  if (url !== undefined) session.entries[session.index].handledUrl = window.location.href;
  if (window.location.href !== before) session.urlChanged = true;
}

function anchorEntry<T>(session: Session<T>) {
  const active = marker(window.history.state);
  if (active?.owner !== session.owner || active.id !== session.entries[session.index].id) writeEntry(session, false);
}

/** The browser owns traversal; snapshots stay in the mounted workbench, outside history.state. */
export function useBrowserBrowsingHistory<T>(key: unknown, capture: () => T, restore: (snapshot: T) => void, enabled: boolean, routeState: unknown = window.history.state?.usr) {
  const callbacks = useRef({ capture, restore, routeState });
  callbacks.current = { capture, restore, routeState };
  const session = useRef<Session<T>>();
  const [, update] = useState(0);
  if (enabled && (!session.current || session.current.key !== key)) {
    session.current = { key, owner: crypto.randomUUID(), entries: [{ id: crypto.randomUUID() }], index: 0,
      hasRouteBack: Number.isSafeInteger(window.history.state?.idx) && window.history.state.idx > 0,
      recorded: false, restoring: false, moving: false, branching: false };
  }

  useLayoutEffect(() => {
    if (!enabled) return;
    const current = session.current!;
    const pop = (event: PopStateEvent) => {
      const destination = marker(event.state);
      if (!destination || destination.owner !== current.owner
        || current.entries[destination.index]?.id !== destination.id) {
        if (current.moving) { current.moving = false; update(value => value + 1); }
        return;
      }
      // These entries belong to the same mounted route. Preserve its live route
      // payload before the router reads history.state: native traversal clones
      // it, which must not be mistaken for opening another local file.
      event.state.usr = callbacks.current.routeState;
      window.history.state.usr = callbacks.current.routeState;
      // Introduction/document entries carry the same workbench marker. They must
      // close/navigate their own viewer without replaying the workbench snapshot.
      if (destination.index === current.index) {
        current.moving = false;
        update(value => value + 1);
        return;
      }
      if (!current.restoring && !current.branching) current.entries[current.index].snapshot = callbacks.current.capture();
      current.index = destination.index;
      current.entries[current.index].handledUrl = window.location.href;
      current.moving = false;
      current.recorded = true;
      if (current.branching) {
        // A category click can arrive while a toolbar Back is still traversing.
        // Keep that newest view and start its branch at the browser's destination.
        current.branching = false;
        current.entries.splice(current.index + 1);
        current.entries.push({ id: crypto.randomUUID(), snapshot: callbacks.current.capture() });
        current.index++;
        const url = current.branchUrl;
        current.branchUrl = undefined;
        writeEntry(current, true, url);
      } else {
        const snapshot = current.entries[current.index].snapshot;
        if (snapshot !== undefined) { current.restoring = true; callbacks.current.restore(snapshot); }
      }
      update(value => value + 1);
    };
    const destination = marker(window.history.state);
    if (destination?.owner === current.owner) pop({ state: window.history.state } as PopStateEvent);
    else writeEntry(current, false);
    window.addEventListener('popstate', pop, true);
    return () => window.removeEventListener('popstate', pop, true);
  }, [enabled, key]);

  useLayoutEffect(() => {
    if (!enabled) return;
    const current = session.current!;
    current.recorded = false;
    const active = marker(window.history.state);
    if (!current.moving && active?.owner === current.owner && active.id === current.entries[current.index].id
      && !window.history.state?.[ABOUT_HISTORY_KEY]) {
      current.restoring = false;
    }
    // Notify the router only after the new category commits. A concurrent route
    // update in the middle of drawing preparation can leave its scene suspended.
    // Retain the route key/state, and reuse this entry instead of pushing again.
    if (current.urlChanged) {
      current.urlChanged = false;
      if (active?.owner === current.owner) window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    }
  });

  const record = useCallback((url?: string) => {
    const current = session.current;
    if (!enabled || !current || window.history.state?.[ABOUT_HISTORY_KEY]) return;
    if (current.recorded) {
      if (url !== undefined) {
        if (current.moving) current.branchUrl = url;
        else { writeEntry(current, false, url); update(value => value + 1); }
      }
      return;
    }
    current.recorded = true;
    if (current.moving) { current.branching = true; current.branchUrl = url; update(value => value + 1); return; }
    // Router query cleanup uses replaceState and may remove our private marker.
    anchorEntry(current);
    current.entries[current.index].snapshot = callbacks.current.capture();
    current.entries[current.index].handledUrl = window.location.href;
    current.entries.splice(current.index + 1);
    current.entries.push({ id: crypto.randomUUID() });
    current.index++;
    writeEntry(current, true, url);
    update(value => value + 1);
  }, [enabled]);

  const move = useCallback((delta: number) => {
    const current = session.current;
    if (!enabled || !current || current.moving
      || window.history.state?.[ABOUT_HISTORY_KEY]) return;
    // The first workbench view may have been opened from the recommendation
    // page. Its router entry is a real Back destination, outside our snapshots.
    const routeBack = delta === -1 && current.index === 0 && current.hasRouteBack;
    if (!current.entries[current.index + delta] && !routeBack) return;
    anchorEntry(current);
    if (!current.restoring) current.entries[current.index].snapshot = callbacks.current.capture();
    current.moving = true;
    window.history.go(delta);
    update(value => value + 1);
  }, [enabled]);
  const back = useCallback(() => move(-1), [move]);
  const forward = useCallback(() => move(1), [move]);
  const handlesCurrentLocation = useCallback(() => {
    const current = session.current, active = marker(window.history.state);
    return !!enabled && !!current && active?.owner === current.owner
      && active.id === current.entries[current.index].id
      && current.entries[current.index].handledUrl === window.location.href;
  }, [enabled]);
  const current = enabled ? session.current : undefined;
  return { record, back, forward, handlesCurrentLocation,
    get routeDepth() { return routeDepth(); },
    canGoBack: !!current && !current.moving && (current.index > 0 || current.hasRouteBack),
    canGoForward: !!current && !current.moving && current.index < current.entries.length - 1,
    backSnapshot: current?.entries[current.index - 1]?.snapshot,
    forwardSnapshot: current?.entries[current.index + 1]?.snapshot };
}

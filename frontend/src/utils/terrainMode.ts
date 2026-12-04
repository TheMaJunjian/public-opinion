const modes = ['share', 'height', 'depth', 'inward', 'outward', 'contour', 'off'] as const;
export type DiscussionTerrainMode = typeof modes[number];
const key = 'gonglun:discussion-terrain-mode';

export function readTerrainMode(): DiscussionTerrainMode {
  try {
    const stored = localStorage.getItem(key);
    return modes.find(mode => mode === stored) ?? 'share';
  } catch {
    return 'share';
  }
}

export function saveTerrainMode(mode: DiscussionTerrainMode) {
  try { localStorage.setItem(key, mode); } catch { /* The choice still applies to this session. */ }
}

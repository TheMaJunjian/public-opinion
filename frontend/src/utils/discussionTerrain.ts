import { discussionForest } from './discussionOrder';
import type { DemoEdge, DemoMessage } from './modelBridge';

export interface TerrainPoint {
  id: string;
  x: number;
  y: number;
  height: number;
  /** Half the size of the card; contours are drawn around its footprint. */
  radiusX?: number;
  radiusY?: number;
  /** Canvas-space clipping region of an enclosing scrollable message frame. */
  clip?: TerrainBounds;
}
export interface TerrainBounds { x: number; y: number; width: number; height: number }
export interface TerrainContour { level: number; path: string }

/** Count messages in the same acyclic, single-parent forest used for guided reading. */
export function buildDiscussionTerrain(
  nodes: Parameters<typeof discussionForest>[0],
  edges: DemoEdge[],
  catalog?: ReadonlyMap<string, DemoMessage>,
) {
  const unique = new Map(nodes.map(node => [node.id, node]));
  const { parent, breadthOrder } = discussionForest([...unique.values()], edges, catalog);
  const heights = new Map<string, number>();
  for (let index = breadthOrder.length - 1; index >= 0; index--) {
    const id = breadthOrder[index];
    const height = (heights.get(id) ?? 0) + 1;
    heights.set(id, height);
    const ancestor = parent.get(id);
    if (ancestor !== undefined) heights.set(ancestor, (heights.get(ancestor) ?? 0) + height);
  }
  return { parent, heights };
}

// Keep terrain work bounded to the visible canvas even when the graph is very large.
const FALLOFF = 64;
const GRID_BUDGET = 24_000;
const MAX_UNIT_LEVELS = 64;

function readableInterval(minimum: number) {
  if (minimum <= 1) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(minimum));
  const multiple = minimum / magnitude;
  return magnitude * (multiple <= 2 ? 2 : multiple <= 5 ? 5 : 10);
}

function viewportGrid(bounds: TerrainBounds) {
  const longest = Math.max(bounds.width, bounds.height);
  const step = Math.max(7, Math.ceil(Math.sqrt(bounds.width * bounds.height / GRID_BUDGET)), Math.ceil(longest / 420));
  const x = Math.floor(bounds.x / step) * step, y = Math.floor(bounds.y / step) * step;
  const cols = Math.ceil((bounds.x + bounds.width - x) / step) + 1;
  const rows = Math.ceil((bounds.y + bounds.height - y) / step) + 1;
  return { x, y, step, cols, rows, values: new Float64Array(rows * cols) };
}
type Grid = ReturnType<typeof viewportGrid>;
type RidgePoint = Pick<TerrainPoint, 'x' | 'y'>;
type Ridge = { child: RidgePoint; parent: RidgePoint; height: number };
const firstIndex = (value: number, origin: number, step: number) => Math.max(0, Math.ceil((value - origin) / step));
const lastIndex = (value: number, origin: number, step: number, count: number) => Math.min(count - 1, Math.floor((value - origin) / step));

function paintCard(grid: Grid, node: TerrainPoint) {
  const rx = Math.max(0, node.radiusX ?? 0), ry = Math.max(0, node.radiusY ?? 0);
  const corner = Math.min(12, rx, ry);
  const { x, y, step, cols, rows, values } = grid;
  const left = firstIndex(node.x - rx - FALLOFF, x, step);
  const right = lastIndex(node.x + rx + FALLOFF, x, step, cols);
  if (right < left) return;
  const first = firstIndex(node.y - ry - FALLOFF, y, step);
  const last = lastIndex(node.y + ry + FALLOFF, y, step, rows);
  for (let row = first; row <= last; row++) {
    const dy = Math.max(0, Math.abs(y + step * row - node.y) - ry + corner);
    for (let col = left; col <= right; col++) {
      const index = cols * row + col;
      if (values[index] >= node.height) continue;
      const dx = Math.max(0, Math.abs(x + step * col - node.x) - rx + corner);
      const distance = Math.max(0, Math.hypot(dx, dy) - corner);
      const scale = Math.max(0, 1 - distance / FALLOFF);
      values[index] = Math.max(values[index], node.height * scale * scale);
    }
  }
}

/** Rasterize the narrow strip around a branch, including crossings whose ends are both offscreen. */
function paintBranch(grid: Grid, { child, parent, height }: Ridge) {
  const { x, y, step, cols, rows, values } = grid;
  if (Math.max(child.x, parent.x) + FALLOFF < x || Math.min(child.x, parent.x) - FALLOFF > x + (cols - 1) * step) return;
  const dx = parent.x - child.x, dy = parent.y - child.y;
  const length2 = dx * dx + dy * dy;
  if (length2 === 0) return;
  const width = FALLOFF;
  const first = firstIndex(Math.min(child.y, parent.y) - width, y, step);
  const last = lastIndex(Math.max(child.y, parent.y) + width, y, step, rows);
  for (let row = first; row <= last; row++) {
    const py = y + row * step;
    // Restrict each scan line to the portion of the segment within one radius vertically.
    const t1 = dy ? (py - width - child.y) / dy : 0;
    const t2 = dy ? (py + width - child.y) / dy : 1;
    const ax = child.x + dx * Math.max(0, Math.min(t1, t2));
    const bx = child.x + dx * Math.min(1, Math.max(t1, t2));
    const left = firstIndex(Math.min(ax, bx) - width, x, step);
    const right = lastIndex(Math.max(ax, bx) + width, x, step, cols);
    for (let col = left; col <= right; col++) {
      const index = cols * row + col;
      if (values[index] >= height) continue;
      const px = x + col * step;
      const t = Math.max(0, Math.min(1, ((px - child.x) * dx + (py - child.y) * dy) / length2));
      const distance = Math.hypot(px - child.x - t * dx, py - child.y - t * dy);
      if (distance >= width) continue;
      const scale = 1 - distance / width;
      values[index] = Math.max(values[index], height * scale * scale);
    }
  }
}

/** Clip once before rasterizing. At dense junctions many far-away children share the same visible ridge. */
function visibleRidge(child: TerrainPoint, parent: TerrainPoint, grid: Grid): Ridge | undefined {
  const dx = parent.x - child.x, dy = parent.y - child.y;
  const left = grid.x - FALLOFF, right = grid.x + (grid.cols - 1) * grid.step + FALLOFF;
  const top = grid.y - FALLOFF, bottom = grid.y + (grid.rows - 1) * grid.step + FALLOFF;
  let start = 0, end = 1;
  if (dx === 0) {
    if (child.x < left || child.x > right) return;
  } else {
    const a = (left - child.x) / dx, b = (right - child.x) / dx;
    start = Math.max(start, Math.min(a, b)); end = Math.min(end, Math.max(a, b));
  }
  if (dy === 0) {
    if (child.y < top || child.y > bottom) return;
  } else {
    const a = (top - child.y) / dy, b = (bottom - child.y) / dy;
    start = Math.max(start, Math.min(a, b)); end = Math.min(end, Math.max(a, b));
  }
  if (start >= end) return;
  const at = (t: number): RidgePoint => ({ x: child.x + t * dx, y: child.y + t * dy });
  // A branch carries its own subtree. Other branches contribute only at the parent's peak.
  return { child: start === 0 ? child : at(start), parent: end === 1 ? parent : at(end), height: child.height };
}

function paintRidges(grid: Grid, nodes: ReadonlyMap<string, TerrainPoint>, parent: ReadonlyMap<string, string>) {
  const visible: Ridge[] = [];
  for (const point of nodes.values()) {
    const parentId = parent.get(point.id);
    const ancestor = parentId === undefined ? undefined : nodes.get(parentId);
    if (!ancestor) continue;
    const ridge = visibleRidge(point, ancestor, grid);
    if (ridge) visible.push(ridge);
  }
  if (visible.length < 192) {
    for (const ridge of visible) paintBranch(grid, ridge);
    return;
  }
  // Terrain is sampled more coarsely than the actual edges. Keep the strongest
  // representative of nearly coincident *visible segments*, including junctions
  // whose far endpoints diverge outside the viewport. Message counts are exact.
  const cell = grid.step * 3;
  const bin = (n: number) => Math.round(n / cell);
  const representatives = new Map<string, Ridge>();
  for (const ridge of visible) {
    const a = ridge.child, b = ridge.parent;
    const key = bin(a.x) + ',' + bin(a.y) + ':' + bin(b.x) + ',' + bin(b.y);
    const previous = representatives.get(key);
    if (!previous || ridge.height > previous.height) representatives.set(key, ridge);
  }
  for (const ridge of representatives.values()) paintBranch(grid, ridge);
}

function contourLines(grid: Grid, interval: number, peak: number): TerrainContour[] {
  const { x, y, step, cols, rows, values } = grid;
  // A one-message outline keeps small, recent branches visible between major contours.
  const levels = [1];
  for (let level = Math.max(2, interval); level <= peak; level += interval) levels.push(level);
  const paths = levels.map(() => [] as string[]);
  const round = (n: number) => Math.round(n * 10) / 10;
  for (let row = 0; row < rows - 1; row++) {
    for (let col = 0; col < cols - 1; col++) {
      const i = row * cols + col;
      const a = values[i], b = values[i + 1], c = values[i + cols + 1], d = values[i + cols];
      const low = Math.min(a, b, c, d), high = Math.max(a, b, c, d);
      if (high < 0.5 || low === high) continue;
      const x0 = x + col * step, y0 = y + row * step;
      // Contour k bounds the region which rounds to at least k messages.
      const start = low < .5 ? 0 : interval === 1 ? Math.floor(low + .5) : Math.floor((low + .5) / interval) + 1;
      for (let k = start; k < levels.length; k++) {
        const threshold = levels[k] - .5;
        if (threshold > high) break;
        const aboveA = a >= threshold, aboveB = b >= threshold, aboveC = c >= threshold, aboveD = d >= threshold;
        const points: string[] = [];
        if (aboveA !== aboveB) points.push(round(x0 + step * (threshold - a) / (b - a)) + ',' + y0);
        if (aboveB !== aboveC) points.push((x0 + step) + ',' + round(y0 + step * (threshold - b) / (c - b)));
        if (aboveC !== aboveD) points.push(round(x0 + step * (threshold - d) / (c - d)) + ',' + (y0 + step));
        if (aboveD !== aboveA) points.push(x0 + ',' + round(y0 + step * (threshold - a) / (d - a)));
        // Resolve a saddle using the cell centre so the two isolines never cross.
        if (points.length === 4 && aboveA !== ((a + b + c + d) / 4 >= threshold)) points.unshift(points.pop()!);
        for (let j = 0; j + 1 < points.length; j += 2) paths[k].push('M' + points[j] + 'L' + points[j + 1]);
      }
    }
  }
  return paths.flatMap((segments, i) => segments.length ? [{ level: levels[i], path: segments.join('') }] : []);
}

/** Shared positions never add height: overlap is the maximum of the two terrain surfaces. */
export function buildTerrainContours(
  points: readonly TerrainPoint[], parent: ReadonlyMap<string, string>, bounds: TerrainBounds, interval: 'auto' | 1 = 'auto',
): { interval: number; contours: TerrainContour[] } {
  if (!points.length || !Object.values(bounds).every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0)
    return { interval: 1, contours: [] };
  const grid = viewportGrid(bounds);
  const nodes = new Map(points.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.height) && p.height > 0)
    .map(point => [point.id, point]));
  for (const point of nodes.values()) paintCard(grid, point);
  paintRidges(grid, nodes, parent);
  const peak = Math.floor(grid.values.reduce((max, value) => Math.max(max, value), 0) + .5);
  if (peak < 1) return { interval: 1, contours: [] };
  const spacing = readableInterval(peak / (interval === 1 ? MAX_UNIT_LEVELS : 10));
  return { interval: spacing, contours: contourLines(grid, spacing, peak) };
}

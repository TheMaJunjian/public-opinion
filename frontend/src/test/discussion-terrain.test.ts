import { describe, expect, it } from 'vitest';
import { discussionEdges, discussionMessages } from './discussion-fixture';
import { buildDiscussionTerrain, buildTerrainContours, type TerrainPoint } from '../utils/discussionTerrain';

const message = (id: string) => ({ ...discussionMessages[0], id });
const link = (from: string, to: string, relationType: 'reply' | 'reference' = 'reply') => ({
  ...discussionEdges[0], relationType, relationMessageId: from + '-' + to,
  from: { ...discussionEdges[0].from, messageId: from }, to: { ...discussionEdges[0].to, messageId: to },
});

describe('branch heights', () => {
  it('counts each distinct message once along the reading tree, including the starting message', () => {
    const nodes = ['root', 'a', 'b', 'c', 'c', 'separate'].map(message);
    const { heights, parent } = buildDiscussionTerrain(nodes, [link('a','root'),link('b','root'),link('c','a'),link('c','b','reference')]);
    expect(Object.fromEntries(heights)).toEqual({root:4,a:2,b:1,c:1,separate:1});
    expect(parent.get('c')).toBe('a');
  });

  it('cycles and self references cannot increase the size of the component', () => {
    const nodes = ['a', 'b', 'c'].map(message);
    const { heights, parent } = buildDiscussionTerrain(nodes, [link('a','b'),link('b','a'),link('c','b'),link('b','b')]);
    const roots = nodes.filter(node => !parent.has(node.id));
    expect(roots).toHaveLength(1);
    expect(heights.get(roots[0].id)).toBe(3);
  });

  it('counts a ten-thousand-message chain without a recursive traversal', () => {
    const nodes = Array.from({length:10_000}, (_, i) => message(String(i)));
    const edges = nodes.slice(1).map((child, i) => link(child.id, nodes[i].id));
    const { heights } = buildDiscussionTerrain(nodes, edges);
    expect(heights.get('0')).toBe(10_000);
    expect(heights.get('5000')).toBe(5000);
    expect(heights.get('9999')).toBe(1);
  });
});

const view = { x: 0, y: 0, width: 400, height: 320 };
const point = (id: string, x: number, y: number, height: number): TerrainPoint => ({ id, x, y, height, radiusX: 16, radiusY: 12 });
describe('viewport terrain contours', () => {
  it('maps each added message to a new integer height in the detailed view', () => {
    const render = (height: number) => buildTerrainContours([point('root', 200, 160, height)], new Map(), view, 1);
    expect(render(1).contours.map(line => line.level)).toEqual([1]);
    const ten = render(10), eleven = render(11);
    expect(ten.interval).toBe(1);
    expect(ten.contours.map(line => line.level)).toEqual(Array.from({length:10},(_, i)=>i+1));
    expect(eleven.contours.at(-1)?.level).toBe(11);
    expect(eleven.contours.every(line => line.path.startsWith('M') && !/NaN|Infinity/.test(line.path))).toBe(true);
  });

  it('overlapping disconnected cards do not add their heights', () => {
    const origin = point('a', 180, 180, 5);
    const one = buildTerrainContours([origin], new Map(), view, 1);
    const two = buildTerrainContours([origin, {...origin, id:'b'}], new Map(), view, 1);
    expect(two).toEqual(one);
  });

  it('includes ridges crossing the viewport with both ends outside it', () => {
    const nodes = [point('a',-200,160,4), point('b',800,160,12)];
    expect(buildTerrainContours(nodes, new Map(), view).contours).toHaveLength(0);
    const connected = buildTerrainContours(nodes, new Map([['a','b']]), view);
    expect(connected.contours.length).toBeGreaterThan(0);
  });

  it('each ridge midpoint carries only its own subtree while the junction retains the parent peak', () => {
    const nodes = [point('root',700,700,9), point('weak',0,0,2), point('strong',0,1400,5)];
    const parents = new Map([['weak','root'],['strong','root']]);
    const localPeak = (x: number, y: number) => buildTerrainContours(nodes, parents,
      {x:x-70, y:y-70, width:140, height:140}, 1).contours.at(-1)?.level;
    expect(localPeak(350,350)).toBe(2);
    expect(localPeak(350,1050)).toBe(5);
    expect(localPeak(700,700)).toBe(9);
  });

  it('a ten-thousand-child fan sharing one visible ridge retains its strongest profile', () => {
    const root = point('root', 200, 180, 10_001);
    const leaves = Array.from({length:10_000}, (_, i) => point(String(i), 2000 + i * 17, 180, 1));
    const parents = new Map(leaves.map(leaf => [leaf.id, root.id]));
    const fan = buildTerrainContours([root, ...leaves], parents, view);
    expect(fan).toEqual(buildTerrainContours([root, leaves[leaves.length-1]], parents, view));
  });

  it('limits contour layers at very high counts and retains the one-message outline', () => {
    const nodes = [point('deep',100,150,100_000), point('leaf',340,170,1)];
    for (const density of ['auto',1] as const) {
      const result = buildTerrainContours(nodes, new Map(), view, density);
      expect(result.interval).toBeGreaterThan(1);
      expect(result.contours[0].level).toBe(1);
      expect(result.contours.length).toBeLessThanOrEqual(65);
    }
    expect(buildTerrainContours(nodes, new Map(), {...view,width:0}).contours).toHaveLength(0);
  });
});

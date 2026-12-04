import { useMemo, useRef } from 'react';
import { useCanvasViewport } from '../../hooks/useCanvasViewport';
import { buildDiscussionTerrain, type TerrainPoint } from '../../utils/discussionTerrain';
import { intersectFrameRects, type projectFrameViewports } from '../../utils/frameViewports';
import { isCardMessage, type DemoEdge, type DemoMessage } from '../../utils/modelBridge';
import DiscussionTerrainLayer, { type DiscussionTerrainMode } from './DiscussionTerrainLayer';

interface Props {
  mode: Exclude<DiscussionTerrainMode, 'share'>;
  interval?: 'auto' | 1;
  replay?: number;
  width: number;
  height: number;
  graph: ReturnType<typeof projectFrameViewports>;
  messages: DemoMessage[];
  edges: DemoEdge[];
  catalog: ReadonlyMap<string, DemoMessage>;
  visible: DemoMessage[];
}

export default function DiscussionTerrainCanvas({ mode, interval, replay, width, height, graph, messages, edges, catalog, visible }: Props) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const viewport = useCanvasViewport(surfaceRef, 0);
  // Count the loaded tree before viewport culling so scrolling never changes a branch's height.
  const tree = useMemo(() => buildDiscussionTerrain(messages.filter(isCardMessage), edges, catalog), [messages, edges, catalog]);
  const contour = mode === 'contour';
  const points = useMemo(() => {
    const result: TerrainPoint[] = [];
    for (const message of visible) {
      const height = tree.heights.get(message.id);
      const box = graph.layout[message.id];
      if (!box || height === undefined) continue;
      const extent = graph.extent(message.id, box);
      if (extent.width <= 0 || extent.height <= 0) continue;
      // Local effects belong to the real card edge, including when a frame has scrolled part of it out of view.
      const face = contour ? extent : box;
      result.push({ id: message.id, height,
        x: face.x + face.width / 2, y: face.y + face.height / 2,
        radiusX: face.width / 2, radiusY: face.height / 2, clip: contour ? undefined : graph.clipFor(message.id) });
    }
    return result;
  }, [visible, tree, graph, contour]);
  const bounds = useMemo(() => viewport && intersectFrameRects(viewport, { x: 0, y: 0, width, height }), [viewport, width, height]);
  return <div ref={surfaceRef} style={{position: 'absolute', inset: 0, pointerEvents: 'none'}}>
    {bounds && bounds.width > 0 && bounds.height > 0 && points.length > 0 &&
      <DiscussionTerrainLayer mode={mode} points={points} parent={tree.parent} viewport={bounds}
        interval={interval} replay={replay} />}
  </div>;
}

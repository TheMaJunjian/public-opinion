import { useCallback, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { BulkMessageSelection } from '../../pages/workbench/useBulkMessageSelection';
import type { Box } from '../../utils/frameLayout';
import { rectsIntersect } from '../../utils/graphEdgeGeometry';
import { intersectFrameRects } from '../../utils/frameViewports';
import type { DemoMessage } from '../../utils/modelBridge';

type Point = { x: number; y: number };
export type SelectableCard = { message: DemoMessage; box: Box };
type Drag = { pointerId: number; start: Point; clientX: number; clientY: number };

function canvasPoint(event: PointerEvent<HTMLDivElement>): Point {
  const surface = event.currentTarget;
  const bounds = surface.getBoundingClientRect();
  const viewport = surface.closest('[data-workbench-scroll-viewport]')?.getBoundingClientRect();
  // Capture keeps delivering events over the adjacent composer. Stop at the
  // visible edge of the graph and convert from client to unscaled canvas units.
  const visible = viewport?.width && viewport.height ? intersectFrameRects(bounds, viewport) : bounds;
  const x = visible.width ? Math.max(visible.x, Math.min(event.clientX, visible.x + visible.width)) : event.clientX;
  const y = visible.height ? Math.max(visible.y, Math.min(event.clientY, visible.y + visible.height)) : event.clientY;
  return {
    x: (x - bounds.left) * (bounds.width && surface.offsetWidth ? surface.offsetWidth / bounds.width : 1),
    y: (y - bounds.top) * (bounds.height && surface.offsetHeight ? surface.offsetHeight / bounds.height : 1),
  };
}

function dragBox(drag: Drag, event: PointerEvent<HTMLDivElement>): Box | null {
  if (Math.max(Math.abs(event.clientX - drag.clientX), Math.abs(event.clientY - drag.clientY)) < 4) return null;
  const end = canvasPoint(event);
  return { x: Math.min(drag.start.x, end.x), y: Math.min(drag.start.y, end.y),
    width: Math.abs(end.x - drag.start.x), height: Math.abs(end.y - drag.start.y) };
}

export default function GraphBoxSelection({ cards, selection }: { cards: SelectableCard[]; selection: BulkMessageSelection }) {
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);
  const [area, setArea] = useState<Box | null>(null);
  const eligible = useMemo(() => cards.filter(card => selection.canAdd(card.message)), [cards, selection]);
  const cancel = useCallback(() => {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    if (surface.current?.hasPointerCapture?.(active.pointerId)) surface.current.releasePointerCapture(active.pointerId);
    setArea(null);
  }, []);
  useLayoutEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && drag.current) {
        event.preventDefault(); event.stopPropagation(); cancel();
      }
    };
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', cancel);
      cancel();
    };
  }, [cancel]);

  return <>
    {/* A clickable blank surface keeps touch hit testing on the drag origin
        even when a neighboring message is within the finger's hit radius. */}
    <div ref={surface} className="graph-box-select-surface" data-gesture-ignore="true" aria-hidden="true"
      onClick={event => event.stopPropagation()}
      onTouchStart={event => event.stopPropagation()} onTouchMove={event => event.stopPropagation()}
      onPointerDown={event => {
        if (event.button !== 0 || event.isPrimary === false || drag.current) return;
        event.preventDefault();
        drag.current = { pointerId: event.pointerId, start: canvasPoint(event), clientX: event.clientX, clientY: event.clientY };
        dragged.current = false;
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={event => {
        const active = drag.current;
        if (active && active.pointerId === event.pointerId) setArea(dragBox(active, event));
      }}
      onPointerUp={event => {
        const active = drag.current;
        if (!active || active.pointerId !== event.pointerId) return;
        const box = dragBox(active, event);
        cancel();
        if (box) {
          dragged.current = true;
          selection.add(cards.filter(card => rectsIntersect(card.box, box)).map(card => card.message));
        }
      }}
      onPointerCancel={event => { if (drag.current?.pointerId === event.pointerId) cancel(); }}
      onLostPointerCapture={event => { if (drag.current?.pointerId === event.pointerId) cancel(); }}
      onDoubleClick={event => { if (dragged.current) event.stopPropagation(); }} />
    {area && <>
      <div className="graph-box-selection" aria-hidden="true" style={{ left: area.x, top: area.y, width: area.width, height: area.height }} />
      {eligible.filter(card => rectsIntersect(card.box, area)).map(({ message, box }) =>
        <div key={message.id} data-box-selection-preview={message.id} className="graph-box-preview" aria-hidden="true"
          style={{ left: box.x, top: box.y, width: box.width, height: box.height }} />)}
    </>}
  </>;
}

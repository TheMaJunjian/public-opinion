import { useTranslation } from '../../i18n/useTranslation';
import { useMemo, type ReactElement } from 'react';
import type { TerrainBounds, TerrainPoint } from '../../utils/discussionTerrain';
import { intersectFrameRects } from '../../utils/frameViewports';
import './cardTerrainHeight.css';

export type CardTerrainMode = 'height' | 'depth';

interface Props {
  mode: CardTerrainMode;
  points: readonly TerrainPoint[];
  viewport: TerrainBounds;
}

const BADGE_HEIGHT = 18;

// Match the nested SVG viewport used for graph edges inside scrollable frames.
function clipped(mark: ReactElement, id: string, clip?: TerrainBounds) {
  return clip ? <svg key={id} x={clip.x} y={clip.y} width={clip.width} height={clip.height}
    viewBox={`${clip.x} ${clip.y} ${clip.width} ${clip.height}`} overflow="hidden">{mark}</svg> : mark;
}

export default function CardTerrainHeight({ mode, points, viewport }: Props) {
  const t = useTranslation();
  const { x, y, width, height } = viewport;
  const visible = useMemo(() => points.flatMap(point => {
    const rx = point.radiusX ?? 0, ry = point.radiusY ?? 0;
    const area = point.clip ? intersectFrameRects(viewport, point.clip) : viewport;
    const intersects = area.width > 0 && area.height > 0 && point.x + rx > area.x && point.x - rx < area.x + area.width
      && point.y + ry > area.y && point.y - ry < area.y + area.height;
    return intersects && Number.isSafeInteger(point.height) && point.height > 0 ? [{point, area}] : [];
  }), [points, viewport]);
  if (width <= 0 || height <= 0 || !visible.length) return null;

  const overlays: ReactElement[] = [];
  const marks = visible.map(({point, area}) => {
      const rx = point.radiusX ?? 0, ry = point.radiusY ?? 0;
      const left = point.x - rx, right = point.x + rx, top = point.y - ry, bottom = point.y + ry;
      // Bound the *physical* depth to the existing row gap. Heights stay comparable across viewports.
      const logHeight = Math.log2(point.height);
      const logSquared = logHeight * logHeight;
      const intensity = logSquared / (logSquared + 18);
      const depth = 2 + 30 * intensity;
      const barHeight = 2 + 12 * intensity;
      const lift = mode === 'depth' ? depth : 0;
      const shift = .62 * lift;
      const labelWidth = 43 + String(point.height).length * 7.5;
      const maxX = area.x + area.width, maxY = area.y + area.height;
      let onFace = lift >= BADGE_HEIGHT + 1;
      let labelX = Math.max(area.x, Math.min(left + (onFace ? shift / 2 : 0) + 7, maxX - labelWidth));
      let labelY = onFace ? bottom + (lift - BADGE_HEIGHT) / 2 : bottom + lift + 1;
      let inside = false;
      if (labelY + BADGE_HEIGHT > maxY) {
        onFace = false;
        if (top - BADGE_HEIGHT - 1 >= area.y) labelY = top - BADGE_HEIGHT - 1;
        else {
          labelY = Math.max(area.y, Math.min(top + 4, maxY - BADGE_HEIGHT));
          if (right + shift + 2 + labelWidth <= maxX) labelX = right + shift + 2;
          else if (left - 2 - labelWidth >= area.x) labelX = left - 2 - labelWidth;
          else inside = true;
        }
      }
      const badge = <g key={point.id} className="card-terrain-badge" data-on-face={onFace || undefined} transform={`translate(${labelX} ${labelY})`}>
        <rect className="card-terrain-badge-plate" width={labelWidth} height={BADGE_HEIGHT} rx={4} />
        <rect className="card-terrain-bar-track" x={5} y={2} width={4} height={14} rx={1} />
        <rect className="card-terrain-bar" x={5} y={16 - barHeight} width={4} height={barHeight} rx={1} />
        <text x={13} y={13}>{t('高度 {0}', point.height)}</text>
      </g>;
      if (inside) overlays.push(clipped(badge, point.id, point.clip && area));
      const mark = <g key={point.id} data-card-terrain-id={point.id} data-terrain-height={point.height}>
        <title>{t('{0} · 高度 {1}（含本条及其主树后代）', point.id, point.height)}</title>
        {mode === 'depth' && rx > 0 && ry > 0 && <g aria-hidden="true" strokeLinejoin="round">
          <polygon className="card-terrain-right" points={`${right},${top} ${right+shift},${top+lift} ${right+shift},${bottom+lift} ${right},${bottom}`} />
          <polygon className="card-terrain-bottom" points={`${left},${bottom} ${right},${bottom} ${right+shift},${bottom+lift} ${left+shift},${bottom+lift}`} />
        </g>}
        {!inside && badge}
      </g>;
      return clipped(mark, point.id, point.clip && area);
  });
  const position = {width, height, viewBox:`${x} ${y} ${width} ${height}`, style:{left:x, top:y}};
  return <>
    <svg className="card-terrain-height" data-discussion-terrain={mode} role="img"
      aria-label={mode === 'depth' ? t('卡片立体高度，含本条及其主树后代') : t('卡片高度，含本条及其主树后代')} {...position}>{marks}</svg>
    {overlays.length > 0 && <svg className="card-terrain-height card-terrain-overflow-labels" aria-hidden="true"
      {...position}>{overlays}</svg>}
  </>;
}

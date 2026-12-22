import { useTranslation } from '../../i18n/useTranslation';
import { useMemo } from 'react';
import { buildTerrainContours, type TerrainBounds, type TerrainPoint } from '../../utils/discussionTerrain';
import CardTerrainHeight from './CardTerrainHeight';
import CardPerimeterParticles from './CardPerimeterParticles';
import { perimeterParticleDiameter, perimeterParticleUnits } from './perimeterParticleScale';
import './discussionTerrainLayer.css';

import type { DiscussionTerrainMode } from '../../utils/terrainMode';
export type { DiscussionTerrainMode } from '../../utils/terrainMode';
interface Props {
  mode: Exclude<DiscussionTerrainMode, 'share'>;
  points: readonly TerrainPoint[];
  parent: ReadonlyMap<string, string>;
  viewport: TerrainBounds;
  interval?: 'auto' | 1;
  replay?: number;
}
export default function DiscussionTerrainLayer({mode, points, parent, viewport, interval = 'auto', replay = 0}: Props) {
  const t = useTranslation();
  const contours = useMemo(() => mode === 'contour' ? buildTerrainContours(points, parent, viewport, interval) : null,
    [mode, points, parent, viewport, interval]);
  const moving = mode === 'inward' || mode === 'outward';
  if (mode === 'off' || !points.length || viewport.width <= 0 || viewport.height <= 0) return null;
  if (mode === 'height' || mode === 'depth') return <CardTerrainHeight mode={mode} points={points} viewport={viewport}/>;
  const particleDirection = mode === 'inward' ? t('向卡片汇聚') : t('从卡片散发');
  const label = contours ? t('等高距 {0} 条{1} · 高度含本条', contours.interval, interval === 1 && contours.interval > 1 ? t('（密集处抽稀）') : '') : t('{0} · 小、中、大光点分别代表 1、10、100 条后续消息', particleDirection);
  return <svg className="discussion-terrain-layer" data-discussion-terrain={mode} data-terrain-interval={contours?.interval}
    role="img" aria-label={label} width={viewport.width} height={viewport.height} viewBox={`${viewport.x} ${viewport.y} ${viewport.width} ${viewport.height}`}
    style={{left:viewport.x, top:viewport.y}}>
    <title>{t('{0}，范围为当前讨论阅读主树。', label)}</title>
    {contours?.contours.map(({level,path}) =>
      <path key={level} d={path} data-contour-level={level} className="discussion-height-line"
        data-major={level === 1 || level % (contours.interval * 5) === 0} fill="none"/>)}
    {moving && <CardPerimeterParticles points={points} viewport={viewport} mode={mode} replay={replay}/>}
    {contours && <g className="discussion-terrain-values">{points.map(point => {
      const y = point.y + (point.radiusY ?? 0) + 11;
      if (point.x < viewport.x || point.x > viewport.x + viewport.width || y < viewport.y || y > viewport.y + viewport.height) return null;
      const width = String(point.height).length * 8 + 25;
      return <g key={point.id} data-terrain-height={point.height} transform={`translate(${point.x} ${y})`}>
        <rect className="discussion-height-plate" x={-width/2} y={-8} width={width} height={17} rx={5}/>
        <text y={4} textAnchor="middle">{t('{0} 条', point.height)}</text>
      </g>;
    })}</g>}
    <foreignObject x={viewport.x + 8} y={viewport.y + Math.max(0,viewport.height-66)} width={Math.max(0,viewport.width-16)} height={Math.min(60,viewport.height)}>
      <div className="discussion-terrain-key">{moving
        ? <span className="discussion-particle-key">{particleDirection}{perimeterParticleUnits.map(unit => {
          const size = perimeterParticleDiameter(unit);
          return <span key={unit}><i aria-hidden="true" style={{width: size, height: size}}/>{t('{0} 条', unit)}</span>;
        })}</span>
        : <span>{label}</span>}</div>
    </foreignObject>
  </svg>;
}

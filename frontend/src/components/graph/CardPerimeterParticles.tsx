import { useTranslation } from '../../i18n/useTranslation';
import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { TerrainBounds, TerrainPoint } from '../../utils/discussionTerrain';
import { intersectFrameRects } from '../../utils/frameViewports';
import { perimeterParticleDiameter } from './perimeterParticleScale';
import { locateAnchor, nextAnchor, seedFraction, type PerimeterSide } from './perimeterParticleAnchors';
import './cardPerimeterParticles.css';

type FlowMode = 'inward'|'outward';
type Dot = {unit: number; radius: number; position: number};
const MAX_PARTICLES = 320;
const MAX_PER_CARD = 36;
const TRAVEL = 18;
const CARD_GAP = 3;
const DOT_GAP = 4;
const CYCLE_MS = 1800;

// Keep each message's timing stable as cards enter and leave the viewport.
function cardSeed(id: string) {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return hash >>> 0;
}

/** Available portions of the actual perimeter. Leave the bottom-centre count label clear. */
function visibleSides(point: TerrainPoint, viewport: TerrainBounds, diameter: number): PerimeterSide[] {
  const halfWidth = point.radiusX ?? 0, halfHeight = point.radiusY ?? 0;
  const l = point.x - halfWidth, r = point.x + halfWidth, t = point.y - halfHeight, b = point.y + halfHeight;
  const left = viewport.x, right = left + viewport.width, top = viewport.y, bottom = top + viewport.height;
  const inset = Math.min(8, halfHeight / 2, halfWidth / 2);
  const radius = diameter / 2;
  const sides: PerimeterSide[] = [];
  const horizontal = (y: number, start: number, end: number, ny: number) => {
    const from = Math.max(start, left + radius), to = Math.min(end, right - radius);
    const clearance = (ny < 0 ? y - top : bottom - y) - diameter - CARD_GAP;
    if (from < to && y >= top && y <= bottom && clearance >= 0) {
      sides.push({x:ny < 0 ? from : to,y,dx:-ny,dy:0,nx:0,ny,length:to-from,travel:Math.min(TRAVEL,clearance)});
    }
  };
  const vertical = (x: number, nx: number) => {
    const from = Math.max(t + inset, top + radius), to = Math.min(b - inset, bottom - radius);
    const clearance = (nx < 0 ? x - left : right - x) - diameter - CARD_GAP;
    if (from < to && x >= left && x <= right && clearance >= 0) {
      sides.push({x,y:nx > 0 ? from : to,dx:0,dy:nx,nx,ny:0,length:to-from,travel:Math.min(TRAVEL,clearance)});
    }
  };
  horizontal(t,l+inset,r-inset,-1);
  vertical(r,1);
  horizontal(b,point.x+48,r-inset,1);
  horizontal(b,l+inset,point.x-48,1);
  vertical(l,-1);
  return sides;
}

function perimeterDots(points: readonly TerrainPoint[], viewport: TerrainBounds) {
  const cards = points.flatMap(point => {
    const extent = point.clip ? intersectFrameRects(point.clip,viewport) : viewport;
    if (extent.width <= 0 || extent.height <= 0 || point.x + (point.radiusX ?? 0) < extent.x ||
        point.x - (point.radiusX ?? 0) > extent.x + extent.width || point.y + (point.radiusY ?? 0) < extent.y ||
        point.y - (point.radiusY ?? 0) > extent.y + extent.height) return [];
    const count = Math.max(0, point.height - 1);
    const hundreds = Math.floor(count / 100), tens = Math.floor(count % 100 / 10);
    const required = hundreds + tens + count % 10;
    const diameter = perimeterParticleDiameter(hundreds ? 100 : tens ? 10 : 1);
    const sides = required ? visibleSides(point,extent,diameter) : [];
    const perimeter = sides.reduce((sum,side) => sum + side.length, 0);
    return [{point,extent,count,hundreds,tens,required,sides,perimeter,weight:0,units:[] as number[]}];
  });
  // Give each visible non-leaf a dot before spending the remaining budget on extra denominations.
  let budget = MAX_PARTICLES;
  for (let slot = 0; slot < MAX_PER_CARD && budget; slot++) {
    let added = 0;
    for (const card of cards) {
      if (!budget) break;
      if (card.required <= slot || !card.perimeter || card.units.length !== slot) continue;
      const unit = slot < card.hundreds ? 100 : slot < card.hundreds + card.tens ? 10 : 1;
      const width = perimeterParticleDiameter(unit) + DOT_GAP;
      if (slot && card.weight + width > card.perimeter) continue;
      card.units.push(unit); card.weight += width; budget--; added++;
    }
    if (!added) break;
  }
  return cards.map(card => {
    let used = 0;
    const dots: Dot[] = card.units.map(unit => {
      const diameter = perimeterParticleDiameter(unit), radius = diameter / 2, width = diameter + DOT_GAP;
      const position = (used + width / 2) / card.weight;
      used += width;
      return {unit,radius,position};
    });
    return {point:card.point,extent:card.extent,count:card.count,sampled:dots.length < card.required,
      seed:cardSeed(card.point.id),sides:card.sides,perimeter:card.perimeter,dots};
  });
}

type Card = ReturnType<typeof perimeterDots>[number];

function MovingDot({dot,side,distance,round,delay,gradient,onFinish}: {
  dot: Dot; side: PerimeterSide; distance: number; round: number; delay: number; gradient: string; onFinish: () => void;
}) {
  const circle = useRef<SVGCircleElement>(null);
  // The completed CSS animation holds its transparent end frame until the new SVG anchor is committed.
  useLayoutEffect(() => {
    if (!round) return;
    const animation = circle.current?.getAnimations?.().find(a => (a as CSSAnimation).animationName === 'card-perimeter-drift');
    if (animation) {
      animation.currentTime = 0;
      animation.play();
    }
  },[round]);
  const gap = dot.radius + CARD_GAP;
  return <circle ref={circle} className="card-perimeter-dot" data-terrain-unit={dot.unit}
    cx={side.x + side.dx * distance + side.nx * gap} cy={side.y + side.dy * distance + side.ny * gap}
    r={dot.radius} fill={`url(#${gradient})`}
    onAnimationEnd={event => { if (event.animationName === 'card-perimeter-drift') onFinish(); }}
    style={{'--card-particle-dx':`${side.nx * side.travel}px`,'--card-particle-dy':`${side.ny * side.travel}px`,
      animationDelay:`${round ? 0 : delay}ms`} as CSSProperties}/>;
}

function CardDots({card,replay,gradient}: {card:Card; replay:number; gradient:string}) {
  const seed = card.seed ^ Math.imul(replay,0xb5297a4d);
  const phase = seedFraction(card.seed);
  const [anchors,setAnchors] = useState(() => card.dots.map(dot => ({
    position:(dot.position + seedFraction(seed)) % 1,round:0,
  })));
  function finish(index: number) {
    setAnchors(previous => {
      const position = nextAnchor(card.sides,card.perimeter,card.dots,previous,index,seed);
      return previous.map((anchor,i) => i === index ? {position,round:anchor.round + 1} : anchor);
    });
  }
  return <>{card.dots.map((dot,i) => {
    const anchor = anchors[i];
    const {side,distance} = locateAnchor(card.sides,card.perimeter,anchor.position);
    const delay = -Math.floor(CYCLE_MS * ((phase + i / card.dots.length) % 1));
    return <MovingDot key={i} {...{dot,side,distance,delay,gradient}} round={anchor.round} onFinish={() => finish(i)}/>;
  })}</>;
}

export default function CardPerimeterParticles({points, viewport, mode, replay}: {
  points: readonly TerrainPoint[]; viewport: TerrainBounds; mode: FlowMode; replay: number;
}) {
  const t = useTranslation();
  const cards = useMemo(() => perimeterDots(points,viewport),[points,viewport]);
  const gradient = useId();
  return <g className="card-perimeter-particles" data-particle-direction={mode} data-terrain-sampled={cards.some(card => card.sampled)}
    style={{'--card-particle-cycle':`${CYCLE_MS}ms`} as CSSProperties}>
    <defs><radialGradient id={gradient}>
      <stop className="card-particle-core" offset="0"/>
      <stop className="card-particle-middle" offset=".65"/>
      <stop className="card-particle-rim" offset="1"/>
    </radialGradient></defs>
    {cards.map((card,index) => {
      const {point,extent,count,sampled,dots} = card;
      const y = point.y + (point.radiusY ?? 0) + 11;
      const label = t('后续 {0} 条{1}', count, sampled ? t(' · 抽样') : '');
      const labelWidth = String(count).length * 8 + (sampled ? 90 : 51);
      const clipId = `${gradient}-frame-${index}`;
      return <g key={point.id} data-particle-owner={point.id} data-descendant-count={count} clipPath={point.clip ? `url(#${clipId})` : undefined}>
        {point.clip && <defs><clipPath id={clipId}><rect {...extent}/></clipPath></defs>}
        <CardDots key={`${mode}:${replay}:${dots.map(dot => dot.unit).join(',')}`} {...{card,replay,gradient}}/>
        {point.x >= extent.x && point.x <= extent.x + extent.width && y >= extent.y && y <= extent.y + extent.height &&
          <g className="discussion-terrain-values" data-particle-label={point.id} transform={`translate(${point.x} ${y})`}>
            <rect className="discussion-height-plate" x={-labelWidth/2} y={-8} width={labelWidth} height={17} rx={5}/>
            <text y={4} textAnchor="middle">{label}</text>
          </g>}
      </g>;
    })}
  </g>;
}

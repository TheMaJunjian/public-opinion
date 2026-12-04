import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import DiscussionTerrainLayer from '../components/graph/DiscussionTerrainLayer';
import type { TerrainPoint } from '../utils/discussionTerrain';

const { readFileSync } = await vi.importActual<{ readFileSync(path: URL, encoding: 'utf8'): string }>('node:fs');
const testFileUrl = import.meta.url;
const particleStyles = readFileSync(new URL('../components/graph/cardPerimeterParticles.css', testFileUrl), 'utf8');
const viewport = {x:0, y:0, width:640, height:360};
const parent = new Map([['branch','root']]);
const points: TerrainPoint[] = [
  {id:'root',x:120,y:160,radiusX:50,radiusY:25,height:124},
  {id:'branch',x:460,y:200,radiusX:52,radiusY:25,height:123},
];

function finish(circle: SVGCircleElement) {
  const event = Object.assign(new Event('animationend',{bubbles:true}),{animationName:'card-perimeter-drift'});
  fireEvent(circle,event);
}

function coordinates(dot: SVGCircleElement) {
  return [Number(dot.getAttribute('cx')), Number(dot.getAttribute('cy'))];
}

describe('discussion terrain overlay', () => {
  it('draws contour levels and the exact branch heights without changing the canvas size', () => {
    const {container, rerender} = render(<DiscussionTerrainLayer mode="contour" {...{points,parent,viewport}}/>);
    const layer = container.querySelector('svg')!;
    expect(layer.getAttribute('viewBox')).toBe('0 0 640 360');
    expect(layer.querySelector('[data-contour-level="1"]')).not.toBeNull();
    expect(layer.querySelector('[data-terrain-height="123"]')?.textContent).toBe('123 条');
    expect(layer.getAttribute('aria-label')).toContain('等高距');
    rerender(<DiscussionTerrainLayer mode="off" {...{points,parent,viewport}}/>);
    expect(container.querySelector('svg')).toBeNull();
  });

  it('places 1/10/100 units around each card, including roots, and never draws them for leaves', () => {
    const leaf = {id:'leaf',x:300,y:230,radiusX:35,radiusY:20,height:1};
    const dataset = [...points,leaf];
    const {container,rerender} = render(<DiscussionTerrainLayer mode="inward" points={dataset} parent={new Map()} viewport={viewport}/>);
    for (const mode of ['inward','outward'] as const) {
      rerender(<DiscussionTerrainLayer mode={mode} points={dataset} parent={new Map()} viewport={viewport}/>);
      expect(container.querySelector('path')).toBeNull();
      expect(container.querySelector('[data-particle-owner="leaf"] circle')).toBeNull();
      expect(container.querySelector('[data-particle-label="leaf"]')?.textContent).toBe('后续 0 条');
      const root = container.querySelector('[data-particle-owner="root"]')!;
      expect(root.querySelectorAll('[data-terrain-unit="100"]')).toHaveLength(1);
      expect(root.querySelectorAll('[data-terrain-unit="10"]')).toHaveLength(2);
      expect(root.querySelectorAll('[data-terrain-unit="1"]')).toHaveLength(3);
      expect(root.querySelector('[data-particle-label]')?.textContent).toBe('后续 123 条');
      const samples = container.querySelectorAll<HTMLElement>('.discussion-particle-key i');
      expect(Array.from(samples,sample => sample.style.width)).toEqual(['6px','9px','13px']);
      [1,10,100].forEach((unit,index) => {
        const radius = Number(root.querySelector(`[data-terrain-unit="${unit}"]`)!.getAttribute('r'));
        expect(`${radius * 2}px`).toBe(samples[index].style.width);
      });
      for (const point of points) {
        const owner = container.querySelector(`[data-particle-owner="${point.id}"]`)!;
        for (const dot of owner.querySelectorAll<SVGCircleElement>('circle')) {
          const x = Number(dot.getAttribute('cx')), y = Number(dot.getAttribute('cy'));
          const tx = parseFloat(dot.style.getPropertyValue('--card-particle-dx'));
          const ty = parseFloat(dot.style.getPropertyValue('--card-particle-dy'));
          expect(Math.hypot(tx,ty)).toBe(18);
          for (const progress of [0,.5,1]) {
            const dx = Math.abs(x + progress * tx - point.x) - point.radiusX!;
            const dy = Math.abs(y + progress * ty - point.y) - point.radiusY!;
            expect(Math.max(dx,dy) - Number(dot.getAttribute('r'))).toBeCloseTo(3 + progress * 18);
          }
        }
      }
    }
  });

  it('labels capped counts accurately and excludes cards outside a nested viewport', () => {
    const largePoint = {...points[0],height:10124}, clipped = {...points[1],clip:{x:300,y:170,width:50,height:90}};
    const {container,rerender} = render(<DiscussionTerrainLayer mode="outward" points={[largePoint,clipped]} {...{parent,viewport}}/>);
    expect(container.querySelector('[data-terrain-sampled="true"]')).not.toBeNull();
    expect(container.querySelector('[data-particle-label="root"]')?.textContent).toBe('后续 10123 条 · 抽样');
    expect(container.querySelectorAll('circle').length).toBeLessThan(40);
    expect(container.querySelector('[data-particle-owner="branch"]')).toBeNull();
    const partial = {...points[0], clip:{x:100,y:148,width:92,height:22}};
    rerender(<DiscussionTerrainLayer mode="inward" points={[partial]} {...{parent,viewport}}/>);
    const owner = container.querySelector('[data-particle-owner="root"]')!;
    expect(owner.getAttribute('clip-path')).toContain('url(');
    expect(owner.querySelector('circle')).not.toBeNull();
    // The clipped card only exposes its true right-hand edge, never the clip rectangle's top or left.
    for (const circle of owner.querySelectorAll<SVGCircleElement>('circle')) {
      const x = Number(circle.getAttribute('cx'));
      const travel = parseFloat(circle.style.getPropertyValue('--card-particle-dx'));
      expect(x).toBeGreaterThan(170);
      expect(travel).toBeGreaterThan(0);
      expect(travel).toBeLessThan(18);
      expect(x + travel + Number(circle.getAttribute('r'))).toBeLessThanOrEqual(partial.clip.x + partial.clip.width);
    }
  });

  it('shares its drawing budget across visible cards and retains exact counts when the viewport is crowded', () => {
    const crowded = Array.from({length:80},(_,i) => ({
      id:'message-'+i,x:120+(i%10)*260,y:80+Math.floor(i/10)*120,radiusX:80,radiusY:28,height:20,
    }));
    const {container} = render(<DiscussionTerrainLayer mode="inward" points={crowded} parent={new Map()}
      viewport={{x:0,y:0,width:2700,height:980}}/>);
    expect(container.querySelectorAll('[data-terrain-unit]')).toHaveLength(320);
    for (const owner of container.querySelectorAll('[data-particle-owner]')) {
      expect(owner.querySelectorAll('circle')).toHaveLength(4);
      expect(owner.querySelector('[data-particle-label]')?.textContent).toBe('后续 19 条 · 抽样');
    }
  });

  it('only animates when motion is enabled and reverses the fade-to-fade loop for inward travel', () => {
    const element = document.createElement('style');
    element.textContent = particleStyles;
    document.head.appendChild(element);
    try {
      const rules = Array.from(element.sheet!.cssRules);
      const media = rules.find(rule => rule.type === CSSRule.MEDIA_RULE) as CSSMediaRule;
      expect(media.conditionText).toBe('(prefers-reduced-motion: no-preference)');
      const [dots,inward] = Array.from(media.cssRules) as CSSStyleRule[];
      expect(dots.selectorText).toBe('.card-perimeter-dot');
      expect(dots.style.animation).toContain('both');
      expect(dots.style.animation).not.toContain('infinite');
      expect(inward.selectorText).toContain('[data-particle-direction="inward"]');
      expect(inward.style.getPropertyValue('animation-direction')).toBe('reverse');
      for (const rule of rules.filter(rule => rule.type === CSSRule.STYLE_RULE) as CSSStyleRule[]) {
        expect(rule.style.animation).toBeFalsy();
      }
      const loop = rules.find(rule => rule.type === CSSRule.KEYFRAMES_RULE) as CSSKeyframesRule;
      const [start,middle,end] = Array.from(loop.cssRules) as CSSKeyframeRule[];
      expect([start.style.opacity,middle.style.opacity,end.style.opacity]).toEqual(['0','1','0']);
      expect(start.style.transform).toBe('translate(0, 0)');
      expect(end.style.transform).toContain('var(--card-particle-dx)');
    } finally {
      element.remove();
    }
  });

  it('chooses new visible, separated paths across many completed flights, in both directions', () => {
    const point = {id:'journey',x:320,y:160,radiusX:110,radiusY:40,height:124};
    const dataset = [point], parent = new Map();
    const {container,rerender} = render(<DiscussionTerrainLayer mode="inward" points={dataset} {...{parent,viewport}}/>);
    for (const mode of ['inward','outward'] as const) {
      rerender(<DiscussionTerrainLayer mode={mode} points={dataset} {...{parent,viewport}}/>);
      const dots = Array.from(container.querySelectorAll<SVGCircleElement>('circle'));
      const dot = dots[0], unique = new Set<string>(), sides = new Set<string>();
      const animation = {animationName:'card-perimeter-drift',currentTime:1800,play:vi.fn()};
      Object.defineProperty(dot,'getAnimations',{configurable:true,value:() => [animation]});
      for (let round = 0; round < 48; round++) {
        const before = coordinates(dot);
        for (const circle of dots) finish(circle);
        const [x,y] = coordinates(dot);
        expect(Math.hypot(x-before[0],y-before[1])).toBeGreaterThan(10);
        const tx = parseFloat(dot.style.getPropertyValue('--card-particle-dx'));
        const ty = parseFloat(dot.style.getPropertyValue('--card-particle-dy'));
        sides.add([tx,ty].join(','));
        unique.add([x.toFixed(2),y.toFixed(2)].join(','));
        for (const progress of [0,.5,1]) {
          const dx = Math.abs(x+tx*progress-point.x) - point.radiusX;
          const dy = Math.abs(y+ty*progress-point.y) - point.radiusY;
          expect(Math.max(dx,dy)-Number(dot.getAttribute('r'))).toBeCloseTo(3 + 18*progress);
        }
        for (let i=0; i<dots.length; i++) {
          const [ax,ay] = coordinates(dots[i]);
          for (const other of dots.slice(i+1)) {
            const [bx,by] = coordinates(other);
            expect(Math.hypot(ax-bx,ay-by)).toBeGreaterThan(Number(dots[i].getAttribute('r')) + Number(other.getAttribute('r')));
          }
        }
      }
      expect(unique.size).toBeGreaterThan(45);
      expect(sides.size).toBe(4);
      expect(container.querySelector('circle')).toBe(dot);
      expect(animation.play).toHaveBeenCalledTimes(48);
      expect(animation.currentTime).toBe(0);
    }
  });

  it('varies the tangential position when a nested viewport exposes only one real edge', () => {
    const point = {...points[0],clip:{x:100,y:145,width:92,height:30}};
    const {container} = render(<DiscussionTerrainLayer mode="outward" points={[point]} {...{parent,viewport}}/>);
    const dot = container.querySelector<SVGCircleElement>('circle')!;
    const [x] = coordinates(dot), ys = new Set<number>();
    for (let round = 0; round < 20; round++) {
      finish(dot);
      const [cx,cy] = coordinates(dot);
      expect(cx).toBe(x);
      expect(cy-Number(dot.getAttribute('r'))).toBeGreaterThanOrEqual(point.clip.y);
      expect(cy+Number(dot.getAttribute('r'))).toBeLessThanOrEqual(point.clip.y + point.clip.height);
      ys.add(cy);
    }
    expect(ys.size).toBe(20);
  });

  it('keeps all six denominations on the compact 150-descendant card while relocating its lights', () => {
    const point = {...points[0],radiusX:49,radiusY:17,height:151};
    const {container} = render(<DiscussionTerrainLayer mode="inward" points={[point]} {...{parent,viewport}}/>);
    const dots = Array.from(container.querySelectorAll<SVGCircleElement>('circle'));
    expect(dots.map(dot => dot.getAttribute('data-terrain-unit'))).toEqual(['100','10','10','10','10','10']);
    expect(container.querySelector('[data-particle-label]')?.textContent).toBe('后续 150 条');
    for (let round=0; round<40; round++) {
      for (const dot of dots) {
        const old = coordinates(dot);
        finish(dot);
        const [x,y] = coordinates(dot);
        expect([x,y]).not.toEqual(old);
        for (const other of dots.filter(other => other !== dot)) {
          const [a,b] = coordinates(other);
          expect(Math.hypot(x-a,y-b)).toBeGreaterThan(Number(dot.getAttribute('r')) + Number(other.getAttribute('r')));
        }
      }
    }
  });

  it('staggers the dots and restarts them on replay or direction change, preserving phase on ordinary redraws', () => {
    const {container,rerender} = render(<DiscussionTerrainLayer mode="inward" {...{points,parent,viewport}}/>);
    const dots = () => Array.from(container.querySelectorAll<SVGCircleElement>('[data-particle-owner="root"] circle'));
    const initial = dots();
    const delays = initial.map(dot => parseFloat(dot.style.animationDelay));
    expect(new Set(delays).size).toBe(initial.length);
    expect(delays.every(delay => delay <= 0 && delay > -1800)).toBe(true);
    const nextCard = container.querySelector<SVGCircleElement>('[data-particle-owner="branch"] circle')!;
    expect(nextCard.style.animationDelay).not.toBe(initial[0].style.animationDelay);
    rerender(<DiscussionTerrainLayer mode="inward" points={[...points]} parent={parent} viewport={viewport}/>);
    expect(dots()[0]).toBe(initial[0]);
    rerender(<DiscussionTerrainLayer mode="inward" replay={1} {...{points,parent,viewport}}/>);
    const restarted = dots();
    expect(restarted[0]).not.toBe(initial[0]);
    expect(coordinates(restarted[0])).not.toEqual(coordinates(initial[0]));
    expect(restarted.map(dot => parseFloat(dot.style.animationDelay))).toEqual(delays);
    rerender(<DiscussionTerrainLayer mode="outward" replay={1} {...{points,parent,viewport}}/>);
    expect(dots()[0]).not.toBe(restarted[0]);
    expect(dots()[0].closest('[data-particle-direction]')?.getAttribute('data-particle-direction')).toBe('outward');
  });
});

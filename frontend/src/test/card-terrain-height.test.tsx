import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CardTerrainHeight from '../components/graph/CardTerrainHeight';
import type { TerrainPoint } from '../utils/discussionTerrain';

const viewport = {x:100,y:100,width:500,height:280};
const point = (id: string, x: number, y: number, height: number): TerrainPoint => ({id,x,y,height,radiusX:50,radiusY:20});

describe('card terrain height', () => {
  it('shows exact heights of the currently visible cards, including leaves, and skips unavailable heights', () => {
    const points = [point('leaf',155,150,1),point('root',302,190,319),point('offscreen',900,230,500),point('invalid',420,170,NaN)];
    const {container, rerender} = render(<CardTerrainHeight mode="height" {...{points,viewport}}/>);
    expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe('100 100 500 280');
    expect([...container.querySelectorAll('text')].map(text => text.textContent)).toEqual(['高度 1','高度 319']);
    expect(container.querySelector('polygon')).toBeNull();
    expect(Number(container.querySelector('[data-card-terrain-id="leaf"] .card-terrain-bar')?.getAttribute('height')))
      .toBeLessThan(Number(container.querySelector('[data-card-terrain-id="root"] .card-terrain-bar')?.getAttribute('height')));
    rerender(<CardTerrainHeight mode="height" points={points} viewport={{...viewport,x:790}}/>);
    expect([...container.querySelectorAll('text')].map(text => text.textContent)).toEqual(['高度 500']);
  });

  it('extrudes the right and bottom sides and keeps the front and horizontal text available', () => {
    const points = [point('leaf',155,150,1),point('weak',300,150,3),point('medium',450,150,9),
      point('strong',155,280,123),point('large',450,280,1_000_000)];
    const {container} = render(<CardTerrainHeight mode="depth" {...{points,viewport}}/>);
    expect(container.querySelectorAll('polygon')).toHaveLength(2 * points.length);
    const depths = points.map(({id}) => {
      const corners = container.querySelector(`[data-card-terrain-id="${id}"] .card-terrain-right`)!.getAttribute('points')!.split(' ');
      const top = corners.slice(0,2).map(xy => Number(xy.split(',')[1]));
      return top[1] - top[0];
    });
    expect(depths).toEqual([...depths].sort((a,b) => a-b));
    expect(depths[0]).toBe(2);
    expect(depths[3] - depths[1]).toBeGreaterThanOrEqual(14);
    expect(depths[4]).toBeLessThan(32);
    expect(container.querySelector('[data-card-terrain-id="strong"] .card-terrain-badge')?.getAttribute('data-on-face')).toBe('true');
    const bar = container.querySelector('[data-card-terrain-id="large"] .card-terrain-bar')!;
    expect(Number(bar.getAttribute('y'))).toBeGreaterThanOrEqual(2);
    expect(Number(bar.getAttribute('height'))).toBeLessThanOrEqual(14);
    expect(container.querySelector('[data-card-terrain-id="large"] text')?.textContent).toBe('高度 1000000');
    expect(container.querySelector('text[transform]')).toBeNull();
  });

  it('places the badge above a card at the bottom of the viewport', () => {
    const points = [point('bottom',300,370,4)];
    const {container} = render(<CardTerrainHeight mode="depth" {...{points,viewport}}/>);
    const position = container.querySelector('.card-terrain-badge')!.getAttribute('transform')!;
    expect(position).toBe('translate(257 331)');
  });

  it.each(['height','depth'] as const)('%s uses the same number of shapes at height 2 and 20,000', mode => {
    const active = point('active',270,190,2);
    const offscreen = Array.from({length:200}, (_,i) => point('hidden'+i,1400+i*150,190,i+1));
    const {container,rerender} = render(<CardTerrainHeight mode={mode} points={[active,...offscreen]} viewport={viewport}/>);
    const count = container.querySelectorAll('*').length;
    expect(container.querySelectorAll('[data-card-terrain-id]')).toHaveLength(1);
    rerender(<CardTerrainHeight mode={mode} points={[{...active,height:20_000},...offscreen]} viewport={viewport}/>);
    expect(container.querySelectorAll('*')).toHaveLength(count);
    expect(container.querySelector('text')?.textContent).toBe('高度 20000');
  });

  it('clips depth faces and badges inside their scrollable frame and culls its hidden cards', () => {
    const clip = {x:200,y:130,width:140,height:92};
    const points = [{...point('partial',270,160,5),clip},{...point('hidden',470,160,9),clip}];
    const {container} = render(<CardTerrainHeight mode="depth" {...{points,viewport}}/>);
    const frame = container.querySelector('svg svg');
    expect(frame?.getAttribute('viewBox')).toBe('200 130 140 92');
    expect(frame?.querySelector('polygon')).not.toBeNull();
    expect(frame?.querySelector('text')?.textContent).toBe('高度 5');
    expect(container.querySelector('[data-card-terrain-id="hidden"]')).toBeNull();
  });

  it('retains a readable badge in a frame filled by the middle of one large card', () => {
    const clip = {x:205,y:140,width:100,height:50};
    const points = [{...point('long',250,165,7),radiusX:120,radiusY:160,clip}];
    const {container} = render(<CardTerrainHeight mode="depth" {...{points,viewport}}/>);
    const label = container.querySelector('.card-terrain-overflow-labels svg');
    expect(label?.getAttribute('viewBox')).toBe('205 140 100 50');
    expect(label?.querySelector('text')?.textContent).toBe('高度 7');
  });
});

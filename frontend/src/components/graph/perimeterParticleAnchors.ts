export type PerimeterSide = {
  x: number; y: number; dx: number; dy: number; nx: number; ny: number; length: number; travel: number;
};
type Interval = {start: number; end: number};
type Anchor = {position: number; round: number};
type Dot = {radius: number};

export function seedFraction(seed: number) {
  let mixed = Math.imul(seed ^ (seed >>> 16), 0x21f0aaad);
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x735a2d97);
  return ((mixed ^ (mixed >>> 15)) >>> 0) / 4294967296;
}

export function locateAnchor(sides: readonly PerimeterSide[], perimeter: number, position: number) {
  let distance = position * perimeter;
  for (const side of sides) {
    if (distance <= side.length) return {side,distance};
    distance -= side.length;
  }
  return {side:sides[0],distance:0};
}

// Split a circular exclusion at the wrap point so a straight sweep can find the gaps.
function exclude(intervals: Interval[], center: number, clearance: number, perimeter: number) {
  const start = center - clearance, end = center + clearance;
  intervals.push({start:Math.max(0,start),end:Math.min(perimeter,end)});
  if (start < 0) intervals.push({start:Math.max(0,perimeter+start),end:perimeter});
  if (end > perimeter) intervals.push({start:0,end:Math.min(perimeter,end-perimeter)});
}

/** Pick by available edge length, leaving other live paths in place. */
export function nextAnchor(sides: readonly PerimeterSide[], perimeter: number, dots: readonly Dot[],
  anchors: readonly Anchor[], index: number, seed: number): number {
  const current = anchors[index];
  const previous = locateAnchor(sides,perimeter,current.position).side;
  const blocked: Interval[] = [];
  for (let i = 0; i < anchors.length; i++) {
    if (i !== index) exclude(blocked,anchors[i].position * perimeter,dots[index].radius + dots[i].radius + 2,perimeter);
  }
  blocked.sort((a,b) => a.start - b.start);
  const free: Interval[] = [];
  let cursor = 0;
  for (const interval of blocked) {
    if (cursor < interval.start) free.push({start:cursor,end:interval.start});
    cursor = Math.max(cursor,interval.end);
  }
  if (cursor < perimeter) free.push({start:cursor,end:perimeter});

  // The exclusion arcs can overlap. Measure their union before reserving a different landing spot.
  const availableLength = free.reduce((sum,gap) => sum + gap.end - gap.start,0);
  if (availableLength <= 0) return current.position;
  const closeToCurrent: Interval[] = [];
  exclude(closeToCurrent,current.position * perimeter,Math.min(perimeter * .16,availableLength * .35),perimeter);
  let movable = free;
  for (const interval of closeToCurrent) {
    movable = movable.flatMap(gap => {
      if (gap.end <= interval.start || gap.start >= interval.end) return [gap];
      const away: Interval[] = [];
      if (gap.start < interval.start) away.push({start:gap.start,end:interval.start});
      if (gap.end > interval.end) away.push({start:interval.end,end:gap.end});
      return away;
    });
  }

  const otherSides: Interval[] = [];
  let start = 0;
  for (const side of sides) {
    const end = start + side.length;
    if (side.nx !== previous.nx || side.ny !== previous.ny) {
      for (const gap of movable) {
        const a = Math.max(start,gap.start), b = Math.min(end,gap.end);
        if (b > a) otherSides.push({start:a,end:b});
      }
    }
    start = end;
  }
  const options = otherSides.length ? otherSides : movable;
  const length = options.reduce((sum,interval) => sum + interval.end - interval.start,0);
  const fraction = seedFraction(seed ^ Math.imul(index+1,0x85ebca6b) ^ Math.imul(current.round+1,0x9e3779b1));
  let offset = fraction * length;
  for (const interval of options) {
    if (offset < interval.end - interval.start) return (interval.start + offset) / perimeter;
    offset -= interval.end - interval.start;
  }
  return current.position;
}

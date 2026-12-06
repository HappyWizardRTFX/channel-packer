import type { Position } from '../state/model';

export type Curve = [Position, Position, Position, Position];
type Bounds = { left: number; top: number; right: number; bottom: number };

export interface VisibleWire {
  id: string;
  bounds: Bounds;
  points: Position[];
}

export function channelCurve(start: Position, end: Position): Curve {
  const d = Math.max(60, Math.abs(end.x - start.x) / 2);
  return [start, { x: start.x + d, y: start.y }, { x: end.x - d, y: end.y }, end];
}

function distanceSquared(a: Position, b: Position) {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}

function distanceToSegment(p: Position, a: Position, b: Position) {
  const length = distanceSquared(a, b);
  if (!length) return distanceSquared(p, a);
  const position = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / length;
  const t = Math.max(0, Math.min(1, position));
  return distanceSquared(p, { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
}

const midpoint = (a: Position, b: Position) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function flatten(curve: Curve, depth: number, points: Position[]) {
  const [a, b, c, d] = curve;
  if (depth >= 14 || (distanceToSegment(b, a, d) <= 0.16 && distanceToSegment(c, a, d) <= 0.16)) {
    points.push(d);
    return;
  }
  const ab = midpoint(a, b), bc = midpoint(b, c), cd = midpoint(c, d);
  const abc = midpoint(ab, bc), bcd = midpoint(bc, cd);
  const middle = midpoint(abc, bcd);
  flatten([a, ab, abc, middle], depth + 1, points);
  flatten([middle, bcd, cd, d], depth + 1, points);
}

function bounds(points: Position[]): Bounds {
  return points.reduce((rect, point) => ({
    left: Math.min(rect.left, point.x), top: Math.min(rect.top, point.y),
    right: Math.max(rect.right, point.x), bottom: Math.max(rect.bottom, point.y),
  }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
}

function overlaps(a: Bounds, b: Bounds, padding = 0) {
  return a.left - padding <= b.right && a.right + padding >= b.left &&
    a.top - padding <= b.bottom && a.bottom + padding >= b.top;
}

export function visibleWire(id: string, curve: Curve, view?: Bounds): VisibleWire | null {
  const limits = bounds(curve);
  if (view && !overlaps(limits, view, 2)) return null;
  const points = [curve[0]];
  flatten(curve, 0, points);
  return { id, bounds: limits, points };
}

function clipStroke(a: Position, b: Position, rect: Bounds): [Position, Position] | null {
  let first = 0, last = 1;
  for (const [start, finish, min, max] of [
    [a.x, b.x, rect.left, rect.right], [a.y, b.y, rect.top, rect.bottom],
  ]) {
    const delta = finish - start;
    if (!delta) {
      if (start < min || start > max) return null;
      continue;
    }
    const p = (min - start) / delta, q = (max - start) / delta;
    first = Math.max(first, Math.min(p, q));
    last = Math.min(last, Math.max(p, q));
    if (first > last) return null;
  }
  const at = (t: number) => ({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
  return [at(first), at(last)];
}

const side = (a: Position, b: Position, p: Position) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

function touches(a: Position, b: Position, c: Position, d: Position, epsilon: number) {
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
  return Math.min(distanceToSegment(a, c, d), distanceToSegment(b, c, d),
    distanceToSegment(c, a, b), distanceToSegment(d, a, b)) <= epsilon * epsilon;
}

export function collectCuts(hit: Set<string>, wires: VisibleWire[], start: Position, end: Position, view: Bounds) {
  const segment = clipStroke(start, end, view);
  if (!segment || !distanceSquared(...segment)) return;
  const span = bounds(segment);
  const tolerance = 1.25;
  for (const wire of wires) {
    if (hit.has(wire.id) || !overlaps(span, wire.bounds, tolerance)) continue;
    for (let i = 1; i < wire.points.length; i++) {
      if (touches(segment[0], segment[1], wire.points[i - 1], wire.points[i], tolerance)) {
        hit.add(wire.id);
        break;
      }
    }
  }
}

import type { Vec2 } from "./types";

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export interface SegmentHit {
  point: Vec2;
  dist: number;
  /** index of the segment's first vertex */
  segIndex: number;
  /** parameter along the segment, 0..1 */
  t: number;
}

/** Closest point on segment ab to p. */
export function closestPointOnSegment(p: Vec2, a: Vec2, b: Vec2): { point: Vec2; t: number } {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2));
  return { point: { x: a.x + abx * t, y: a.y + aby * t }, t };
}

/** Nearest point on a polyline (closed loop when `closed`) to p. */
export function nearestOnPolyline(p: Vec2, poly: Vec2[], closed: boolean): SegmentHit {
  let best: SegmentHit = { point: poly[0], dist: dist(p, poly[0]), segIndex: 0, t: 0 };
  const last = closed ? poly.length : poly.length - 1;
  for (let i = 0; i < last; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const { point, t } = closestPointOnSegment(p, a, b);
    const d = dist(p, point);
    if (d < best.dist) best = { point, dist: d, segIndex: i, t };
  }
  return best;
}

/** Index of the vertex nearest to p, or null if farther than `maxDist`. */
export function nearestVertex(p: Vec2, points: Vec2[], maxDist = Infinity): number | null {
  let bestI: number | null = null;
  let bestD = maxDist;
  for (let i = 0; i < points.length; i++) {
    const d = dist(p, points[i]);
    if (d <= bestD) {
      bestD = d;
      bestI = i;
    }
  }
  return bestI;
}

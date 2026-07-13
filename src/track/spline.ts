import type { Vec2 } from "./types";

/**
 * Sample a closed uniform Catmull-Rom spline through `ctrl`.
 * Returns `ctrl.length * samplesPerSegment` points; the sample at index
 * `i * samplesPerSegment` is exactly `ctrl[i]` (the spline interpolates its
 * control points). The returned polyline is closed (last point connects back
 * to the first).
 */
export function catmullRomClosed(ctrl: Vec2[], samplesPerSegment = 12): Vec2[] {
  const n = ctrl.length;
  if (n < 3 || samplesPerSegment < 1) return ctrl.slice();
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = ctrl[(i - 1 + n) % n];
    const p1 = ctrl[i];
    const p2 = ctrl[(i + 1) % n];
    const p3 = ctrl[(i + 2) % n];
    for (let j = 0; j < samplesPerSegment; j++) {
      out.push(crPoint(p0, p1, p2, p3, j / samplesPerSegment));
    }
  }
  return out;
}

function crPoint(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

/** Total length of a polyline; includes the closing edge when `closed`. */
export function polylineLength(points: Vec2[], closed: boolean): number {
  let len = 0;
  const last = closed ? points.length : points.length - 1;
  for (let i = 0; i < last; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    len += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return len;
}

/** Resample a closed polyline to `n` points evenly spaced by arc length. */
export function resampleClosed(points: Vec2[], n: number): Vec2[] {
  const total = polylineLength(points, true);
  if (points.length < 2 || total === 0 || n < 3) return points.slice();
  const step = total / n;
  const out: Vec2[] = [];
  let acc = 0; // distance already consumed along the current edge
  let i = 0;
  let a = points[0];
  let b = points[1 % points.length];
  let edge = Math.hypot(b.x - a.x, b.y - a.y);
  for (let k = 0; k < n; k++) {
    const target = k * step;
    while (acc + edge < target && i < points.length * 2) {
      acc += edge;
      i++;
      a = points[i % points.length];
      b = points[(i + 1) % points.length];
      edge = Math.hypot(b.x - a.x, b.y - a.y);
    }
    const t = edge === 0 ? 0 : (target - acc) / edge;
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

/** Laplacian smoothing of a closed polyline (moves each point toward the
 * midpoint of its neighbors by `factor`). */
export function smoothClosed(points: Vec2[], iterations = 1, factor = 0.5): Vec2[] {
  let pts = points.slice();
  const n = pts.length;
  if (n < 3) return pts;
  for (let it = 0; it < iterations; it++) {
    const next: Vec2[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const cur = pts[i];
      const nxt = pts[(i + 1) % n];
      next[i] = {
        x: cur.x + factor * ((prev.x + nxt.x) / 2 - cur.x),
        y: cur.y + factor * ((prev.y + nxt.y) / 2 - cur.y),
      };
    }
    pts = next;
  }
  return pts;
}

/** Moving-average smoothing of a cyclic scalar array (e.g. widths). */
export function smoothCyclicValues(values: number[], iterations = 1): number[] {
  let v = values.slice();
  const n = v.length;
  if (n < 3) return v;
  for (let it = 0; it < iterations; it++) {
    const next = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      next[i] = (v[(i - 1 + n) % n] + v[i] + v[(i + 1) % n]) / 3;
    }
    v = next;
  }
  return v;
}

/**
 * Shoelace signed area. With image coordinates (y down), a positive value
 * means the loop runs clockwise as seen on screen.
 */
export function signedArea(points: Vec2[]): number {
  let sum = 0;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/**
 * Unit normals pointing to the driver's LEFT (in the direction of travel,
 * with y-down screen coordinates) at each point of a closed polyline.
 */
export function leftNormalsClosed(points: Vec2[]): Vec2[] {
  const n = points.length;
  const out: Vec2[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const next = points[(i + 1) % n];
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;
    // rotate tangent -90° in screen coords → visual left of travel
    out[i] = { x: ty, y: -tx };
  }
  return out;
}

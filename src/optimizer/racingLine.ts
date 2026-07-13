import { leftNormalsClosed } from "../track/spline";
import type { TrackModel, Vec2 } from "../track/types";

/**
 * Racing line optimization — Phase 2 v1.
 *
 * The track is resampled to a uniform grid starting at the start/finish line.
 * The racing line is parameterized as a lateral offset e[i] from the
 * centerline along the left normal, bounded by the track edges minus a
 * safety margin (half kart width). Minimum-curvature optimization: gradient
 * descent on the sum of squared second differences of the line points —
 * a fast approximation of true minimum curvature that produces good lines
 * on karting tracks. True minimum-time optimal control comes in Phase 7.
 */

export interface SampledTrack {
  /** centerline points, meters, uniform arc-length spacing, index 0 = start/finish */
  points: Vec2[];
  /** meters to the left/right track edge at each point */
  leftW: number[];
  rightW: number[];
  /** unit normals pointing to the driver's left */
  normals: Vec2[];
}

export interface RacingLine {
  /** line points, meters */
  points: Vec2[];
  /** lateral offset from centerline at each point (+ = driver's left) */
  offsets: number[];
  /** signed curvature (1/m); positive = right turn (y-down frame) */
  curvature: number[];
  /** cumulative distance along the line, s[0] = 0 */
  s: number[];
  /** total lap length, meters */
  length: number;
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

/**
 * Resample the model's centerline spline (with widths) to n uniform points,
 * rotated so index 0 sits at the start/finish control point.
 */
export function sampleTrack(model: TrackModel, n = 240): SampledTrack {
  const raw = model.centerline;
  const m = raw.length;
  const start = model.startFinishIndex % m;
  const ctrl = [...raw.slice(start), ...raw.slice(0, start)];

  // dense spline samples with per-sample widths (linear along each segment)
  const per = 16;
  const dense: { p: Vec2; lw: number; rw: number }[] = [];
  for (let i = 0; i < m; i++) {
    const p0 = ctrl[(i - 1 + m) % m];
    const p1 = ctrl[i];
    const p2 = ctrl[(i + 1) % m];
    const p3 = ctrl[(i + 2) % m];
    for (let j = 0; j < per; j++) {
      const t = j / per;
      dense.push({
        p: crPoint(p0, p1, p2, p3, t),
        lw: p1.leftWidth + (p2.leftWidth - p1.leftWidth) * t,
        rw: p1.rightWidth + (p2.rightWidth - p1.rightWidth) * t,
      });
    }
  }

  // uniform arc-length resample carrying widths along
  const N = dense.length;
  const edge: number[] = new Array(N);
  let total = 0;
  for (let i = 0; i < N; i++) {
    const a = dense[i].p;
    const b = dense[(i + 1) % N].p;
    edge[i] = Math.hypot(b.x - a.x, b.y - a.y);
    total += edge[i];
  }
  const step = total / n;
  const points: Vec2[] = [];
  const leftW: number[] = [];
  const rightW: number[] = [];
  let acc = 0;
  let i = 0;
  for (let k = 0; k < n; k++) {
    const target = k * step;
    while (acc + edge[i % N] < target && i < N * 2) {
      acc += edge[i % N];
      i++;
    }
    const a = dense[i % N];
    const b = dense[(i + 1) % N];
    const t = edge[i % N] === 0 ? 0 : Math.min(1, (target - acc) / edge[i % N]);
    points.push({ x: a.p.x + (b.p.x - a.p.x) * t, y: a.p.y + (b.p.y - a.p.y) * t });
    leftW.push(a.lw + (b.lw - a.lw) * t);
    rightW.push(a.rw + (b.rw - a.rw) * t);
  }

  return { points, leftW, rightW, normals: leftNormalsClosed(points) };
}

/** Signed Menger curvature at every point of a closed polyline (1/m). */
export function curvatureClosed(points: Vec2[]): number[] {
  const n = points.length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const p = points[(i - 1 + n) % n];
    const c = points[i];
    const q = points[(i + 1) % n];
    const ax = c.x - p.x;
    const ay = c.y - p.y;
    const bx = q.x - c.x;
    const by = q.y - c.y;
    const cross = ax * by - ay * bx;
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    const lc = Math.hypot(q.x - p.x, q.y - p.y);
    const denom = la * lb * lc;
    out[i] = denom < 1e-12 ? 0 : (2 * cross) / denom;
  }
  return out;
}

export interface LineOptions {
  /** Gauss-Seidel sweeps at the finest level */
  iterations?: number;
  /** safety margin from track edge, meters (≈ half kart width + a bit) */
  margin?: number;
}

/**
 * One level of projected Gauss-Seidel on the linearized min-curvature QP.
 *
 * With lateral offset e from the centerline (+e = driver's left) and signed
 * curvature κ (+ = right turn in the y-down frame), the offset line's
 * curvature linearizes to q_i = κc_i − (e_{i-1} − 2e_i + e_{i+1})/ds² −
 * κc_i²·e_i (checks: a constant outward offset on a right-turn circle gives
 * κ/(1+eκ) ≈ κ − κ²e; on a straight, deviation −e(s) in y gives κ = −e″).
 * Minimize Σ q_i² over box-constrained e. Formulating in offset space keeps
 * the objective a true curvature measure — a raw second-difference objective
 * in position space is minimized by *shortening* the lap, collapsing the
 * line onto the inside edge.
 */
function gaussSeidelLevel(
  kc: number[],
  lo: number[],
  hi: number[],
  e: number[],
  ds: number,
  iterations: number
): void {
  const n = e.length;
  const inv = 1 / (ds * ds);
  const q = (j: number) => {
    const jm = (j - 1 + n) % n;
    const jp = (j + 1) % n;
    return kc[j] - (e[jm] - 2 * e[j] + e[jp]) * inv - kc[j] * kc[j] * e[j];
  };
  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < n; i++) {
      const im = (i - 1 + n) % n;
      const ip = (i + 1) % n;
      const self = 2 * inv - kc[i] * kc[i];
      const grad = -q(im) * inv + q(i) * self - q(ip) * inv;
      const diag = 2 * inv * inv + self * self + 1e-12;
      e[i] = Math.min(hi[i], Math.max(lo[i], e[i] - grad / diag));
    }
  }
}

export function minimumCurvatureLine(track: SampledTrack, opts: LineOptions = {}): RacingLine {
  const { iterations = 400, margin = 0.8 } = opts;
  const n = track.points.length;
  const hiF = track.leftW.map((w) => Math.max(0, w - margin));
  const loF = track.rightW.map((w) => -Math.max(0, w - margin));
  const kcF = curvatureClosed(track.points);
  let trackLen = 0;
  for (let i = 0; i < n; i++) {
    const b = track.points[(i + 1) % n];
    trackLen += Math.hypot(b.x - track.points[i].x, b.y - track.points[i].y);
  }

  // Coarse-to-fine: Gauss-Seidel alone stalls on long-wavelength shape, so
  // solve on power-of-2 subsampled grids first and upsample each result as
  // the next level's warm start.
  const strides: number[] = [];
  for (let s = 1; n % s === 0 && n / s >= 12; s *= 2) strides.unshift(s);
  let offsets: number[] = [];
  for (let li = 0; li < strides.length; li++) {
    const stride = strides[li];
    const ln = n / stride;
    if (li === 0) {
      offsets = new Array<number>(ln).fill(0);
    } else {
      // cyclic 2× upsample of the coarser solution
      const up = new Array<number>(ln);
      const pn = offsets.length;
      for (let i = 0; i < pn; i++) {
        up[2 * i] = offsets[i];
        up[2 * i + 1] = (offsets[i] + offsets[(i + 1) % pn]) / 2;
      }
      offsets = up;
    }
    const pick = (arr: number[]) => {
      const out = new Array<number>(ln);
      for (let i = 0; i < ln; i++) out[i] = arr[i * stride];
      return out;
    };
    gaussSeidelLevel(
      pick(kcF),
      pick(loF),
      pick(hiF),
      offsets,
      trackLen / ln,
      stride === 1 ? iterations : 600
    );
  }

  const points: Vec2[] = new Array(n);
  for (let i = 0; i < n; i++) {
    points[i] = {
      x: track.points[i].x + track.normals[i].x * offsets[i],
      y: track.points[i].y + track.normals[i].y * offsets[i],
    };
  }
  const s = new Array<number>(n);
  s[0] = 0;
  for (let i = 1; i < n; i++) {
    s[i] = s[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  const length =
    s[n - 1] + Math.hypot(points[0].x - points[n - 1].x, points[0].y - points[n - 1].y);

  return { points, offsets, curvature: curvatureClosed(points), s, length };
}

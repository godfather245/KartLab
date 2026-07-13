import type { RacingLine } from "./racingLine";
import type { SpeedProfile } from "./speedProfile";

/**
 * Auto corner detection: curvature analysis over the racing line segments
 * the lap into numbered corners. A corner is a contiguous run where the
 * turn radius drops below a threshold; nearby runs merge into complexes.
 */

export interface Corner {
  /** 1-based corner number in driving order from start/finish */
  number: number;
  /** line indices */
  entry: number;
  apex: number;
  exit: number;
  /** index where braking for this corner begins (null = no braking needed) */
  brakeStart: number | null;
  minRadius: number;
  /** m/s */
  entrySpeed: number;
  apexSpeed: number;
  exitSpeed: number;
  /** meters of braking before entry (null = flat-out corner) */
  brakingDistance: number | null;
  lengthM: number;
}

export interface CornerOptions {
  /** a point is "in a corner" when turn radius < this, meters */
  radiusThreshold?: number;
  /** merge corner runs separated by less than this, meters */
  mergeGapM?: number;
  /** discard corners shorter than this, meters */
  minLengthM?: number;
}

export function detectCorners(
  line: RacingLine,
  profile: SpeedProfile,
  opts: CornerOptions = {}
): Corner[] {
  const { radiusThreshold = 45, mergeGapM = 12, minLengthM = 4 } = opts;
  const n = line.curvature.length;
  const kThresh = 1 / radiusThreshold;
  const inCorner = line.curvature.map((k) => Math.abs(k) > kThresh);
  if (!inCorner.includes(true)) return [];
  if (!inCorner.includes(false)) {
    // constant-curvature loop (e.g. a circle): one corner spanning the lap
    inCorner[0] = false;
  }

  // rotate so we start outside a corner, then find contiguous runs
  let base = inCorner.indexOf(false);
  const runs: { start: number; end: number }[] = []; // inclusive line indices
  let runStart: number | null = null;
  for (let off = 0; off <= n; off++) {
    const i = (base + off) % n;
    const inside = off < n && inCorner[i];
    if (inside && runStart === null) runStart = i;
    if (!inside && runStart !== null) {
      runs.push({ start: runStart, end: (i - 1 + n) % n });
      runStart = null;
    }
  }

  const sAt = (i: number) => line.s[i];
  const arc = (from: number, to: number) => {
    // arc length from index `from` to `to` going forward around the loop
    const d = sAt(to) - sAt(from);
    return d >= 0 ? d : d + line.length;
  };

  // merge runs separated by a short gap
  const merged: { start: number; end: number }[] = [];
  for (const run of runs) {
    const prev = merged[merged.length - 1];
    if (prev && arc(prev.end, run.start) < mergeGapM) prev.end = run.end;
    else merged.push({ ...run });
  }
  if (merged.length > 1) {
    const first = merged[0];
    const last = merged[merged.length - 1];
    if (arc(last.end, first.start) < mergeGapM) {
      first.start = last.start;
      merged.pop();
    }
  }

  const corners: Corner[] = [];
  for (const run of merged) {
    const lengthM = arc(run.start, run.end);
    if (lengthM < minLengthM) continue;

    let apex = run.start;
    let maxK = 0;
    for (let off = 0; ; off++) {
      const i = (run.start + off) % n;
      if (Math.abs(line.curvature[i]) > maxK) {
        maxK = Math.abs(line.curvature[i]);
        apex = i;
      }
      if (i === run.end) break;
    }

    // walk back from entry through the contiguous braking zone
    let brakeStart: number | null = null;
    let i = (run.start - 1 + n) % n;
    let steps = 0;
    while (profile.phase[i] === "brake" && steps < n) {
      brakeStart = i;
      i = (i - 1 + n) % n;
      steps++;
    }

    corners.push({
      number: corners.length + 1,
      entry: run.start,
      apex,
      exit: run.end,
      brakeStart,
      minRadius: 1 / Math.max(maxK, 1e-6),
      entrySpeed: profile.v[run.start],
      apexSpeed: profile.v[apex],
      exitSpeed: profile.v[run.end],
      brakingDistance: brakeStart === null ? null : arc(brakeStart, run.start),
      lengthM,
    });
  }

  // number in driving order from start/finish (s ascending)
  corners.sort((a, b) => sAt(a.entry) - sAt(b.entry));
  corners.forEach((c, idx) => (c.number = idx + 1));
  return corners;
}

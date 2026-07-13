import type { RacingLine } from "./racingLine";

/**
 * Speed profile from a point-mass grip model (Phase 2 v1).
 *
 * At every point the cornering limit is v²·|k| ≤ μg. Longitudinal capacity
 * follows a friction circle: a_long = √((μg)² − (v²k)²), with engine power
 * additionally limiting acceleration. Forward/backward passes propagate
 * the limits around the closed lap.
 */

export interface KartParams {
  /** tire-road friction coefficient (kart slicks ≈ 1.4–1.8) */
  mu: number;
  /** kart + driver, kg */
  massKg: number;
  /** engine power at the wheels, W */
  powerWatts: number;
  /** aero/gearing top speed, m/s */
  topSpeedMs: number;
}

/** Roughly a KA100 senior kart. */
export const DEFAULT_KART: KartParams = {
  mu: 1.6,
  massKg: 165,
  powerWatts: 16000,
  topSpeedMs: 32,
};

export type PhaseKind = "brake" | "corner" | "throttle";

export interface SpeedProfile {
  /** speed at each line point, m/s */
  v: number[];
  /** longitudinal acceleration entering segment i, m/s² */
  ax: number[];
  phase: PhaseKind[];
  lapTime: number;
}

export interface SolveOptions {
  /** per-point multiplier on the cornering speed limit (driver skill) */
  vmaxScale?: number[];
  /** multiplier on available drive acceleration */
  accelFactor?: number;
  /** multiplier on available braking deceleration */
  brakeFactor?: number;
}

const G = 9.81;

export function solveSpeedProfile(
  line: Pick<RacingLine, "curvature" | "s" | "length">,
  kart: KartParams = DEFAULT_KART,
  opts: SolveOptions = {}
): SpeedProfile {
  const { vmaxScale, accelFactor = 1, brakeFactor = 1 } = opts;
  const k = line.curvature;
  const n = k.length;

  const ds = new Array<number>(n);
  for (let i = 0; i < n - 1; i++) ds[i] = line.s[i + 1] - line.s[i];
  ds[n - 1] = line.length - line.s[n - 1];

  const muG = kart.mu * G;
  const vLim = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const cornering = Math.sqrt(muG / Math.max(Math.abs(k[i]), 1e-6));
    vLim[i] = Math.min(kart.topSpeedMs, cornering) * (vmaxScale?.[i] ?? 1);
  }

  const latUsed = (v: number, ki: number) => v * v * Math.abs(ki);
  const circleRemainder = (v: number, ki: number) => {
    const lat = latUsed(v, ki);
    return Math.sqrt(Math.max(0, muG * muG - lat * lat));
  };
  const driveAccel = (v: number, ki: number) =>
    Math.min(circleRemainder(v, ki), kart.powerWatts / (kart.massKg * Math.max(v, 3))) *
    accelFactor;
  const brakeAccel = (v: number, ki: number) => circleRemainder(v, ki) * brakeFactor;

  const v = vLim.slice();
  // closed lap: alternate passes until the profile settles (3 rounds suffice)
  for (let round = 0; round < 3; round++) {
    for (let i = 2 * n - 1; i >= 0; i--) {
      const j = i % n;
      const jn = (j + 1) % n;
      const allowed = Math.sqrt(v[jn] * v[jn] + 2 * brakeAccel(v[jn], k[jn]) * ds[j]);
      if (allowed < v[j]) v[j] = allowed;
    }
    for (let i = 0; i < 2 * n; i++) {
      const j = i % n;
      const jn = (j + 1) % n;
      const allowed = Math.sqrt(v[j] * v[j] + 2 * driveAccel(v[j], k[j]) * ds[j]);
      if (allowed < v[jn]) v[jn] = allowed;
    }
  }

  const ax = new Array<number>(n);
  let lapTime = 0;
  for (let i = 0; i < n; i++) {
    const jn = (i + 1) % n;
    ax[i] = (v[jn] * v[jn] - v[i] * v[i]) / (2 * Math.max(ds[i], 1e-9));
    lapTime += (2 * ds[i]) / Math.max(v[i] + v[jn], 0.1);
  }

  const phase: PhaseKind[] = new Array(n);
  for (let i = 0; i < n; i++) {
    if (ax[i] < -1.0) phase[i] = "brake";
    else if (ax[i] > 0.8) phase[i] = "throttle";
    else {
      // steady-state: grip-limited mid-corner vs flat-out cruising
      const cornering = Math.sqrt(muG / Math.max(Math.abs(k[i]), 1e-6));
      phase[i] = cornering < kart.topSpeedMs * 0.98 ? "corner" : "throttle";
    }
  }

  return { v, ax, phase: smoothPhases(phase), lapTime };
}

/**
 * Remove phase speckle: runs shorter than `minRun` points are absorbed into
 * the longer neighboring run, so braking/cornering/throttle zones read as
 * coherent stretches instead of flickering at the classifier thresholds.
 */
export function smoothPhases(phase: PhaseKind[], minRun = 3): PhaseKind[] {
  const n = phase.length;
  const out = phase.slice();
  for (let iter = 0; iter < 4; iter++) {
    // collect runs (wrapping): rotate to a boundary for simplicity
    const runs: { start: number; len: number; kind: PhaseKind }[] = [];
    let start = 0;
    for (let i = 1; i <= n; i++) {
      if (i === n || out[i] !== out[start]) {
        runs.push({ start, len: i - start, kind: out[start] });
        start = i;
      }
    }
    // merge wrap-around run
    if (runs.length > 1 && runs[0].kind === runs[runs.length - 1].kind) {
      runs[0].start = runs[runs.length - 1].start;
      runs[0].len += runs[runs.length - 1].len;
      runs.pop();
    }
    if (runs.length <= 1) break;
    let changed = false;
    for (let r = 0; r < runs.length; r++) {
      const run = runs[r];
      if (run.len >= minRun) continue;
      const prev = runs[(r - 1 + runs.length) % runs.length];
      const next = runs[(r + 1) % runs.length];
      const kind = prev.len >= next.len ? prev.kind : next.kind;
      for (let j = 0; j < run.len; j++) out[(run.start + j) % n] = kind;
      changed = true;
    }
    if (!changed) break;
  }
  return out;
}

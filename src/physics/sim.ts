import type { AiDriver } from "../ai/purePursuit";
import type { TrackAnalysis } from "../optimizer";
import { OFF_TRACK, TARMAC, stepKart } from "./kart";
import {
  PHYSICS_DT,
  createKartState,
  type ControlInputs,
  type KartSpec,
  type KartState,
} from "./types";

/**
 * Fixed-timestep (120 Hz), fully deterministic simulation of one or more
 * karts on a track. Render at any rate; call `advance(realDt)` and it steps
 * physics in exact PHYSICS_DT increments (enables replay/rewind later).
 */

export interface SimKart {
  id: string;
  spec: KartSpec;
  state: KartState;
  ai: AiDriver | null;
  inputs: ControlInputs;
  /** nearest racing-line/centerline index (cached between steps) */
  nearestIdx: number;
  offTrack: boolean;
  /** lap progress along the centerline, meters */
  progress: number;
  /** crossed the half-distance mark this lap (guards against cut "laps") */
  passedHalf: boolean;
  lapStartTime: number | null;
  currentLapTime: number;
  lastLap: number | null;
  bestLap: number | null;
  lapCount: number;
}

export class Simulation {
  readonly analysis: TrackAnalysis;
  readonly karts: SimKart[] = [];
  /** simulated time, seconds */
  time = 0;
  private accumulator = 0;
  private readonly n: number;

  constructor(analysis: TrackAnalysis) {
    this.analysis = analysis;
    this.n = analysis.track.points.length;
  }

  addKart(id: string, spec: KartSpec, ai: AiDriver | null, gridSlot: number): SimKart {
    // grid: on the racing line, a few meters behind start/finish per slot
    const { line } = this.analysis;
    const back = Math.round(((3 + gridSlot * 6) / line.length) * this.n);
    const idx = (this.n - back + this.n) % this.n;
    const p = line.points[idx];
    const q = line.points[(idx + 1) % this.n];
    const yaw = Math.atan2(q.y - p.y, q.x - p.x);
    const kart: SimKart = {
      id,
      spec,
      state: createKartState(p.x, p.y, yaw),
      ai,
      inputs: { throttle: 0, brake: 0, steer: 0 },
      nearestIdx: idx,
      offTrack: false,
      progress: this.analysis.line.s[idx],
      passedHalf: false,
      lapStartTime: null,
      currentLapTime: 0,
      lastLap: null,
      bestLap: null,
      lapCount: 0,
    };
    this.karts.push(kart);
    return kart;
  }

  /** Set the player's raw inputs (already ramped by the UI). */
  setInputs(id: string, inputs: ControlInputs): void {
    const kart = this.karts.find((k) => k.id === id);
    if (kart && !kart.ai) kart.inputs = inputs;
  }

  resetKart(id: string): void {
    const kart = this.karts.find((k) => k.id === id);
    if (!kart) return;
    const slot = this.karts.indexOf(kart);
    const { line } = this.analysis;
    const back = Math.round(((3 + slot * 6) / line.length) * this.n);
    const idx = (this.n - back + this.n) % this.n;
    const p = line.points[idx];
    const q = line.points[(idx + 1) % this.n];
    kart.state = createKartState(p.x, p.y, Math.atan2(q.y - p.y, q.x - p.x));
    kart.nearestIdx = idx;
    kart.progress = line.s[idx];
    kart.passedHalf = false;
    kart.lapStartTime = null;
    kart.currentLapTime = 0;
  }

  /** Advance real time; physics steps in fixed PHYSICS_DT increments. */
  advance(realDt: number): void {
    this.accumulator += Math.min(realDt, 0.1);
    while (this.accumulator >= PHYSICS_DT) {
      this.step();
      this.accumulator -= PHYSICS_DT;
    }
  }

  step(): void {
    for (const kart of this.karts) {
      kart.nearestIdx = this.nearestIndex(kart.state.x, kart.state.y, kart.nearestIdx);
      if (kart.ai) kart.inputs = kart.ai.compute(kart.state, kart.nearestIdx);

      const surface = this.surfaceAt(kart);
      kart.offTrack = surface !== TARMAC;
      kart.state = stepKart(kart.state, kart.spec, kart.inputs, surface, PHYSICS_DT);
      this.updateLap(kart);
    }
    this.time += PHYSICS_DT;
  }

  private nearestIndex(x: number, y: number, hint: number): number {
    // local window around the cached index; the kart can't teleport
    const { points } = this.analysis.line;
    let best = hint;
    let bestD = Infinity;
    for (let off = -12; off <= 12; off++) {
      const i = (hint + off + this.n) % this.n;
      const d = (points[i].x - x) ** 2 + (points[i].y - y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  private surfaceAt(kart: SimKart) {
    const { track } = this.analysis;
    const i = kart.nearestIdx;
    const dx = kart.state.x - track.points[i].x;
    const dy = kart.state.y - track.points[i].y;
    // signed lateral offset: + toward driver's left edge
    const e = dx * track.normals[i].x + dy * track.normals[i].y;
    const slack = 0.4; // half kart width forgiveness
    return e > track.leftW[i] + slack || e < -(track.rightW[i] + slack) ? OFF_TRACK : TARMAC;
  }

  private updateLap(kart: SimKart): void {
    const s = this.analysis.line.s[kart.nearestIdx];
    const L = this.analysis.line.length;
    const prev = kart.progress;
    kart.progress = s;
    if (kart.lapStartTime !== null) {
      kart.currentLapTime = this.time - kart.lapStartTime;
    }
    // local forward crossing of the half-distance mark
    if (prev < L * 0.5 && s >= L * 0.5 && s - prev < L * 0.2) {
      kart.passedHalf = true;
    }
    // crossed start/finish going forward; a lap only counts if the kart
    // actually went around (cutting across the infield resets the timer
    // without scoring)
    if (prev > L * 0.9 && s < L * 0.1) {
      if (kart.lapStartTime !== null && kart.passedHalf) {
        const lap = this.time - kart.lapStartTime;
        kart.lastLap = lap;
        kart.bestLap = kart.bestLap === null ? lap : Math.min(kart.bestLap, lap);
        kart.lapCount++;
      }
      kart.lapStartTime = this.time;
      kart.passedHalf = false;
    }
  }
}

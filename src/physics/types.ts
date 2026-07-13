/**
 * Phase 3 — kart physics core types.
 *
 * World frame matches the track model: meters, y down (image frame).
 * Yaw is the heading angle, atan2-style in that frame; positive yaw rate
 * turns clockwise on screen, consistent with the optimizer's
 * right-turn-positive curvature convention.
 */

export type EngineClassId = "ka100" | "rotaxMax" | "x30" | "kz125";

export interface EngineClass {
  id: EngineClassId;
  label: string;
  /** [rpm, torque Nm] points, approximated from published dyno charts */
  torqueCurve: [number, number][];
  revLimiter: number;
  /** clutch fully engaged above this rpm (launch regime below) */
  clutchRpm: number;
  /** overall drive ratios (engine rev per wheel rev); one entry = direct drive */
  gearRatios: number[];
  /** default sprocket teeth (engine / axle) the ratios are quoted at */
  defaultSprockets: { front: number; rear: number };
}

export interface KartSpec {
  name: string;
  engine: EngineClassId;
  /** kart + driver, kg */
  massKg: number;
  /** tire-road friction coefficient */
  mu: number;
  /** sprocket teeth; ratio scales relative to the engine's defaults */
  frontSprocket: number;
  rearSprocket: number;
  /** geometry (fixed per class in v1, editable later) */
  wheelbase: number;
  /** CG distance from front axle (rear-biased: a > wheelbase/2) */
  cgToFront: number;
  cgHeight: number;
  rearTrack: number;
  wheelRadius: number;
  /** front brakes too (shifter karts); others brake the rear axle only */
  frontBrakes: boolean;
}

export interface ControlInputs {
  /** 0..1 */
  throttle: number;
  /** 0..1 */
  brake: number;
  /** radians, +ve = right (clockwise on screen) */
  steer: number;
}

export interface KartState {
  /** world position, meters */
  x: number;
  y: number;
  /** heading, radians */
  yaw: number;
  /** body-frame velocities: vx forward, vy lateral (+ = driver's right) */
  vx: number;
  vy: number;
  /** yaw rate, rad/s */
  yawRate: number;
  /** current engine rpm (derived from speed and gearing) */
  rpm: number;
  /** current gear index (0-based; single-speed classes stay at 0) */
  gear: number;
}

export function createKartState(x: number, y: number, yaw: number): KartState {
  return { x, y, yaw, vx: 0, vy: 0, yawRate: 0, rpm: 0, gear: 0 };
}

export const PHYSICS_DT = 1 / 120;
export const MAX_STEER = 0.42; // rad ≈ 24°

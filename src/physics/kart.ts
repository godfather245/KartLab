import { autoShift, driveForce, rpmAtSpeed, ENGINE_CLASSES } from "./engine";
import {
  MAX_STEER,
  type ControlInputs,
  type KartSpec,
  type KartState,
} from "./types";

/**
 * 2D dynamic bicycle model extended for karts. Deterministic, fixed
 * timestep, semi-implicit Euler (velocities first, then pose).
 *
 * Kart-specific behavior:
 * - Locked rear axle (no differential): yawing forces the inside rear to
 *   scrub, modeled as a load-scaled yaw-damping moment. Steering geometry
 *   (caster/kingpin) jacks weight off the inside rear, which releases the
 *   scrub — modeled by fading the moment with steering angle. This is why
 *   a kart won't rotate at speed without steering input.
 * - Rear-only brakes on single-speed classes (front + rear on shifters).
 * - Low-speed kinematic blend below ~3 m/s: slip-angle dynamics are
 *   singular near zero speed, so the model cross-fades to a kinematic
 *   bicycle for stability.
 *
 * Tire model: linear cornering stiffness saturating at μ·Fz (tanh), i.e.
 * "linear + saturation" v1. Pacejka arrives in Phase 5+.
 */

const G = 9.81;
const AIR_DENSITY = 1.2;
const CDA = 0.55; // drag area, kart + seated driver
const ROLLING_CRR = 0.015;
const NORMALIZED_CORNERING_STIFFNESS = 14; // per radian, per newton of load
const KINEMATIC_BLEND_START = 2.0; // m/s
const KINEMATIC_BLEND_END = 4.0;
const SCRUB_GAIN = 0.35; // tuned: how much of rear grip the locked axle can consume
const WEIGHT_JACKING = 0.75; // fraction of scrub released at full steering lock

export interface SurfaceCondition {
  /** grip multiplier (1 = clean tarmac) */
  muFactor: number;
  /** rolling drag multiplier (grass/gravel plough) */
  dragFactor: number;
}

export const TARMAC: SurfaceCondition = { muFactor: 1, dragFactor: 1 };
export const OFF_TRACK: SurfaceCondition = { muFactor: 0.5, dragFactor: 6 };

export function stepKart(
  state: KartState,
  spec: KartSpec,
  inputs: ControlInputs,
  surface: SurfaceCondition,
  dt: number
): KartState {
  const m = spec.massKg;
  const L = spec.wheelbase;
  const a = spec.cgToFront;
  const b = L - a;
  const Iz = 0.6 * m * a * b; // slender-body approx, karts are torsionally lively
  const mu = spec.mu * surface.muFactor;
  const steer = Math.max(-MAX_STEER, Math.min(MAX_STEER, inputs.steer));

  const gear = autoShift(spec, state.vx);
  const vx = Math.max(state.vx, 0); // v1: no reverse
  const speed = Math.hypot(vx, state.vy);

  // ---- axle loads (static + longitudinal transfer from last-step accel) ----
  const FzTotal = m * G;
  let FzF = (FzTotal * b) / L;
  let FzR = (FzTotal * a) / L;

  // ---- longitudinal forces ----
  const drive = driveForce(spec, gear, vx, inputs.throttle) * Math.min(1, surface.muFactor + 0.2);
  const brakeTotal = inputs.brake * mu * FzTotal * (spec.frontBrakes ? 0.95 : 0.55);
  const drag = 0.5 * AIR_DENSITY * CDA * vx * vx + ROLLING_CRR * m * G * surface.dragFactor;
  const engineBrake = inputs.throttle < 0.05 && vx > 1 ? 0.03 * m * G : 0;

  // longitudinal load transfer (using intended accel, one-step approximation)
  const axIntent = (drive - brakeTotal - drag) / m;
  const transfer = (m * axIntent * spec.cgHeight) / L;
  FzF = Math.max(50, FzF - transfer);
  FzR = Math.max(50, FzR + transfer);

  // ---- slip angles & lateral tire forces (linear + tanh saturation) ----
  const vxSafe = Math.max(vx, 0.75);
  const alphaF = Math.atan2(state.vy + a * state.yawRate, vxSafe) - steer;
  const alphaR = Math.atan2(state.vy - b * state.yawRate, vxSafe);
  const tireFy = (alpha: number, Fz: number) => {
    const linear = NORMALIZED_CORNERING_STIFFNESS * alpha;
    return -mu * Fz * Math.tanh(linear / Math.max(mu, 0.1));
  };
  let FyF = tireFy(alphaF, FzF);
  let FyR = tireFy(alphaR, FzR);

  // ---- friction circle at the rear: drive/brake steals lateral capacity ----
  const rearLong = Math.min(Math.abs(drive - (spec.frontBrakes ? brakeTotal * 0.4 : brakeTotal)), mu * FzR);
  const rearLatCap = Math.sqrt(Math.max(0.05, (mu * FzR) ** 2 - rearLong ** 2));
  FyR = Math.max(-rearLatCap, Math.min(rearLatCap, FyR));

  // ---- locked rear axle: scrub moment, released by weight jacking ----
  const halfTrack = spec.rearTrack / 2;
  const scrubSlip = (state.yawRate * halfTrack) / Math.max(vxSafe, 2);
  const jack = WEIGHT_JACKING * Math.min(1, Math.abs(steer) / MAX_STEER);
  const scrubMoment =
    -SCRUB_GAIN * (1 - jack) * mu * FzR * halfTrack * Math.tanh(scrubSlip * 12);

  // ---- dynamic bicycle equations (body frame) ----
  const FxTotal = drive - brakeTotal * Math.sign(vx || 1) - drag - engineBrake;
  const axDyn = FxTotal / m + state.vy * state.yawRate;
  const ayDyn = (FyF * Math.cos(steer) + FyR) / m - vx * state.yawRate;
  const yawAccDyn = (a * FyF * Math.cos(steer) - b * FyR + scrubMoment) / Iz;

  let nvx = vx + axDyn * dt;
  let nvy = state.vy + ayDyn * dt;
  let nYawRate = state.yawRate + yawAccDyn * dt;

  // ---- low-speed kinematic blend ----
  const kin = Math.min(
    1,
    Math.max(0, (speed - KINEMATIC_BLEND_START) / (KINEMATIC_BLEND_END - KINEMATIC_BLEND_START))
  );
  if (kin < 1) {
    const kinYawRate = (nvx * Math.tan(steer)) / L;
    nYawRate = kin * nYawRate + (1 - kin) * kinYawRate;
    nvy = kin * nvy; // kinematic bicycle has no lateral velocity at the CG
  }

  nvx = Math.max(0, nvx);
  if (nvx === 0 && inputs.throttle < 0.02) {
    nvy *= 0.8;
    nYawRate *= 0.8;
  }

  // ---- integrate pose (semi-implicit) ----
  const cos = Math.cos(state.yaw);
  const sin = Math.sin(state.yaw);
  const nx = state.x + (nvx * cos - nvy * sin) * dt;
  const ny = state.y + (nvx * sin + nvy * cos) * dt;
  const nyaw = state.yaw + nYawRate * dt;

  return {
    x: nx,
    y: ny,
    yaw: nyaw,
    vx: nvx,
    vy: nvy,
    yawRate: nYawRate,
    rpm: Math.max(rpmAtSpeed(spec, gear, nvx), ENGINE_CLASSES[spec.engine].clutchRpm * Math.min(1, inputs.throttle + 0.3)),
    gear,
  };
}

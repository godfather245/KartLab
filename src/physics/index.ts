// Phase 3 — kart physics engine: 2D dynamic bicycle model with locked rear
// axle, fixed 120Hz timestep, deterministic.
export { ENGINE_CLASSES, autoShift, driveForce, driveRatio, rpmAtSpeed, torqueAt } from "./engine";
export { OFF_TRACK, TARMAC, stepKart, type SurfaceCondition } from "./kart";
export { defaultKart, parseKart, serializeKart } from "./presets";
export { Simulation, type SimKart } from "./sim";
export {
  MAX_STEER,
  PHYSICS_DT,
  createKartState,
  type ControlInputs,
  type EngineClass,
  type EngineClassId,
  type KartSpec,
  type KartState,
} from "./types";

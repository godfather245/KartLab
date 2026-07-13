import type { EngineClass, EngineClassId, KartSpec } from "./types";

/**
 * Engine classes. Torque curves are approximations traced from published
 * dyno charts for each class — good enough for believable straight-line
 * speeds and gearing behavior, not homologation data.
 */
export const ENGINE_CLASSES: Record<EngineClassId, EngineClass> = {
  ka100: {
    id: "ka100",
    label: "KA100 (Senior)",
    torqueCurve: [
      [4000, 8.0],
      [6000, 10.5],
      [8000, 11.8],
      [9500, 12.3],
      [11000, 12.0],
      [13000, 10.8],
      [15000, 9.2],
      [16000, 8.0],
    ],
    revLimiter: 15900,
    clutchRpm: 6000,
    gearRatios: [7.6], // 76/10 default
    defaultSprockets: { front: 10, rear: 76 },
  },
  rotaxMax: {
    id: "rotaxMax",
    label: "Rotax Max (Senior)",
    torqueCurve: [
      [4000, 13.0],
      [6000, 17.0],
      [8000, 19.0],
      [9000, 19.5],
      [10500, 19.2],
      [12000, 17.5],
      [13500, 15.5],
    ],
    revLimiter: 13800,
    clutchRpm: 4500,
    gearRatios: [6.0], // 72/12 default
    defaultSprockets: { front: 12, rear: 72 },
  },
  x30: {
    id: "x30",
    label: "IAME X30 (Senior)",
    torqueCurve: [
      [4000, 12.0],
      [6000, 15.5],
      [8000, 17.5],
      [9500, 18.2],
      [11400, 17.8],
      [13500, 15.8],
      [15500, 13.0],
    ],
    revLimiter: 16000,
    clutchRpm: 5000,
    gearRatios: [7.27], // 80/11 default
    defaultSprockets: { front: 11, rear: 80 },
  },
  kz125: {
    id: "kz125",
    label: "KZ 125 (Shifter)",
    torqueCurve: [
      [6000, 18.0],
      [8000, 22.0],
      [10000, 24.5],
      [11500, 26.0],
      [12500, 26.0],
      [13500, 24.0],
      [14500, 20.0],
    ],
    revLimiter: 14700,
    clutchRpm: 6500,
    // overall ratios (primary × internal × final at default sprockets)
    gearRatios: [15.0, 12.2, 10.4, 9.1, 8.0, 7.2],
    defaultSprockets: { front: 16, rear: 34 },
  },
};

export function torqueAt(engine: EngineClass, rpm: number): number {
  if (rpm >= engine.revLimiter) return 0;
  const c = engine.torqueCurve;
  if (rpm <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) {
    if (rpm <= c[i][0]) {
      const t = (rpm - c[i - 1][0]) / (c[i][0] - c[i - 1][0]);
      return c[i - 1][1] + (c[i][1] - c[i - 1][1]) * t;
    }
  }
  return c[c.length - 1][1];
}

/** Overall drive ratio for a gear, scaled by the spec's sprocket choice. */
export function driveRatio(spec: KartSpec, gear: number): number {
  const engine = ENGINE_CLASSES[spec.engine];
  const base = engine.gearRatios[Math.min(gear, engine.gearRatios.length - 1)];
  const def = engine.defaultSprockets;
  return base * (spec.rearSprocket / spec.frontSprocket) / (def.rear / def.front);
}

export function rpmAtSpeed(spec: KartSpec, gear: number, vx: number): number {
  const wheelOmega = Math.max(vx, 0) / spec.wheelRadius;
  return (wheelOmega * driveRatio(spec, gear) * 60) / (2 * Math.PI);
}

/** Pick the gear that keeps rpm below the limiter with the most drive. */
export function autoShift(spec: KartSpec, vx: number): number {
  const engine = ENGINE_CLASSES[spec.engine];
  const gears = engine.gearRatios.length;
  if (gears === 1) return 0;
  for (let g = 0; g < gears; g++) {
    if (rpmAtSpeed(spec, g, vx) < engine.revLimiter * 0.96) return g;
  }
  return gears - 1;
}

/**
 * Drive force at the rear tires, N. Below the clutch engagement rpm the
 * clutch slips and transmits the engagement-point torque.
 */
export function driveForce(spec: KartSpec, gear: number, vx: number, throttle: number): number {
  const engine = ENGINE_CLASSES[spec.engine];
  const rpm = rpmAtSpeed(spec, gear, vx);
  const effRpm = Math.max(rpm, engine.clutchRpm);
  const efficiency = 0.9;
  return (torqueAt(engine, effRpm) * driveRatio(spec, gear) * efficiency * throttle) / spec.wheelRadius;
}

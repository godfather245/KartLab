import { ENGINE_CLASSES } from "./engine";
import type { EngineClassId, KartSpec } from "./types";

const BASE_GEOMETRY = {
  wheelbase: 1.05,
  cgToFront: 0.63, // ~40/60 front/rear static split
  cgHeight: 0.25,
  rearTrack: 1.1,
  wheelRadius: 0.139,
};

export function defaultKart(engine: EngineClassId): KartSpec {
  const cls = ENGINE_CLASSES[engine];
  return {
    name: cls.label,
    engine,
    massKg: engine === "kz125" ? 175 : 165,
    mu: 1.6,
    frontSprocket: cls.defaultSprockets.front,
    rearSprocket: cls.defaultSprockets.rear,
    frontBrakes: engine === "kz125",
    ...BASE_GEOMETRY,
  };
}

export function serializeKart(spec: KartSpec): string {
  return JSON.stringify({ formatVersion: 1, kind: "kartlab-kart", ...spec }, null, 2);
}

export function parseKart(json: string): KartSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error("Not valid JSON");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.kind !== "kartlab-kart") throw new Error("Not a KartLab kart preset");
  const engine = obj.engine as EngineClassId;
  if (!ENGINE_CLASSES[engine]) throw new Error(`Unknown engine class: ${String(obj.engine)}`);
  const base = defaultKart(engine);
  const num = (key: keyof KartSpec, lo: number, hi: number): number => {
    const v = obj[key];
    return typeof v === "number" && v >= lo && v <= hi ? v : (base[key] as number);
  };
  return {
    ...base,
    name: typeof obj.name === "string" && obj.name.trim() !== "" ? obj.name : base.name,
    massKg: num("massKg", 100, 250),
    mu: num("mu", 0.5, 2.2),
    frontSprocket: Math.round(num("frontSprocket", 8, 22)),
    rearSprocket: Math.round(num("rearSprocket", 24, 100)),
  };
}

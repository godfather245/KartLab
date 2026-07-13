import {
  solveSpeedProfile,
  type Corner,
  type KartParams,
  type RacingLine,
  type SpeedProfile,
} from "../optimizer";

/**
 * Synthesize a plausible amateur lap by re-running the speed solver with
 * degraded driver parameters: less confidence on the brakes (→ braking
 * earlier), lower cornering commitment per corner, softer throttle
 * application. Deterministic for a given seed. Until Phase 3 delivers real
 * driving, this demonstrates the coaching pipeline end-to-end.
 */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function demoDrivenLap(
  line: RacingLine,
  corners: Corner[],
  kart: KartParams,
  seed = 42
): SpeedProfile {
  const rng = mulberry32(seed);
  const n = line.curvature.length;
  const vmaxScale = new Array<number>(n).fill(1);

  for (const corner of corners) {
    const commit = 0.90 + rng() * 0.07; // 3–10% down on cornering speed
    for (let i = corner.entry; ; i = (i + 1) % n) {
      vmaxScale[i] = Math.min(vmaxScale[i], commit);
      if (i === corner.exit) break;
    }
  }

  return solveSpeedProfile(line, kart, {
    vmaxScale,
    accelFactor: 0.75 + rng() * 0.1,
    brakeFactor: 0.7 + rng() * 0.1, // weaker braking → starts earlier
  });
}

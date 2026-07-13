// Phase 2 — racing line & lap-time optimization (minimum-curvature v1).
// Consumes the TrackModel from src/track.

import { detectCorners, type Corner } from "./corners";
import {
  minimumCurvatureLine,
  sampleTrack,
  type RacingLine,
  type SampledTrack,
} from "./racingLine";
import {
  DEFAULT_KART,
  solveSpeedProfile,
  type KartParams,
  type SpeedProfile,
} from "./speedProfile";
import type { TrackModel } from "../track/types";

export type { Corner } from "./corners";
export { detectCorners } from "./corners";
export type { RacingLine, SampledTrack } from "./racingLine";
export { curvatureClosed, minimumCurvatureLine, sampleTrack } from "./racingLine";
export type { KartParams, PhaseKind, SpeedProfile } from "./speedProfile";
export { DEFAULT_KART, solveSpeedProfile } from "./speedProfile";

export interface TrackAnalysis {
  track: SampledTrack;
  line: RacingLine;
  profile: SpeedProfile;
  corners: Corner[];
  kart: KartParams;
}

/** Full Phase 2 pipeline: track model → racing line, speeds, corners. */
export function analyzeTrack(model: TrackModel, kart: KartParams = DEFAULT_KART): TrackAnalysis {
  const track = sampleTrack(model);
  const line = minimumCurvatureLine(track);
  const profile = solveSpeedProfile(line, kart);
  const corners = detectCorners(line, profile);
  return { track, line, profile, corners, kart };
}

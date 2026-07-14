import type { Corner, RacingLine, SpeedProfile } from "../optimizer";

/**
 * Rule-based coaching (Phase 2 v1): compare a driven lap's speed trace to the
 * optimal lap over the same racing line and turn the differences into
 * plain-language, per-corner advice with estimated time costs.
 * (An optional LLM layer arrives later; this is the free fallback.)
 */

export interface CoachingMessage {
  corner: number;
  kind: "braking" | "apex" | "exit";
  text: string;
  /** estimated seconds lost in this corner's window */
  timeCost: number;
}

export interface CoachingReport {
  messages: CoachingMessage[];
  /** driven lap time minus optimal lap time, seconds */
  totalTimeLoss: number;
  drivenLapTime: number;
  optimalLapTime: number;
}

const kmh = (ms: number) => ms * 3.6;

/** First index of the contiguous braking zone ending at `entry`. */
function brakingStart(profile: SpeedProfile, entry: number, n: number): number | null {
  let start: number | null = null;
  let i = (entry - 1 + n) % n;
  let steps = 0;
  while (profile.phase[i] === "brake" && steps < n) {
    start = i;
    i = (i - 1 + n) % n;
    steps++;
  }
  return start;
}

export function compareLaps(
  line: RacingLine,
  corners: Corner[],
  optimal: SpeedProfile,
  driven: SpeedProfile
): CoachingReport {
  const n = line.s.length;
  const arc = (from: number, to: number) => {
    const d = line.s[to] - line.s[from];
    return d >= 0 ? d : d + line.length;
  };
  const ds = (i: number) =>
    i === n - 1 ? line.length - line.s[n - 1] : line.s[i + 1] - line.s[i];

  const messages: CoachingMessage[] = [];

  for (let c = 0; c < corners.length; c++) {
    const corner = corners[c];
    const next = corners[(c + 1) % corners.length];

    // window: from this corner's braking zone to the next corner's entry,
    // so exit-speed deficits carried down the straight are attributed here.
    // With a single corner the window is the whole lap.
    const windowStart = corner.brakeStart ?? corner.entry;
    const windowEnd = corners.length > 1 ? next.entry : (windowStart - 1 + n) % n;
    let timeCost = 0;
    for (let i = windowStart; i !== windowEnd; i = (i + 1) % n) {
      timeCost += ds(i) * (1 / Math.max(driven.v[i], 0.5) - 1 / Math.max(optimal.v[i], 0.5));
    }
    if (timeCost < 0.02) continue;

    const optBrake = corner.brakeStart;
    const drvBrake = brakingStart(driven, corner.entry, n);
    const brakeEarlyM =
      optBrake !== null && drvBrake !== null ? arc(drvBrake, optBrake) : 0;
    const apexDelta = kmh(optimal.v[corner.apex] - driven.v[corner.apex]);
    const exitDelta = kmh(optimal.v[corner.exit] - driven.v[corner.exit]);

    const t = corner.number;
    const cost = timeCost.toFixed(2);
    let kind: CoachingMessage["kind"];
    let text: string;
    if (brakeEarlyM > 4 && brakeEarlyM < line.length / 2) {
      kind = "braking";
      text = `Braking ${Math.round(brakeEarlyM)}m early into T${t} — costing ~${cost}s.`;
    } else if (apexDelta > 1.5) {
      kind = "apex";
      text = `Carrying ${apexDelta.toFixed(1)} km/h less through the T${t} apex — costing ~${cost}s.`;
    } else if (exitDelta > 1.5) {
      kind = "exit";
      text = `Slow exit from T${t}: ${exitDelta.toFixed(1)} km/h down at corner exit — costing ~${cost}s down the following straight.`;
    } else {
      kind = "exit";
      text = `Losing ~${cost}s through T${t} — check your line and minimum speed.`;
    }
    messages.push({ corner: t, kind, text, timeCost });
  }

  messages.sort((a, b) => b.timeCost - a.timeCost);

  return {
    messages: messages.slice(0, 5),
    totalTimeLoss: driven.lapTime - optimal.lapTime,
    drivenLapTime: driven.lapTime,
    optimalLapTime: optimal.lapTime,
  };
}

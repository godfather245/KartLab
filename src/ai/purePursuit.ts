import type { RacingLine, SpeedProfile } from "../optimizer";
import { MAX_STEER, type ControlInputs, type KartSpec, type KartState } from "../physics/types";

/**
 * Heuristic AI driver (Phase 3 v1): pure-pursuit steering on the Phase 2
 * optimal racing line, chasing its speed profile with a braking-aware
 * speed target. No physics cheats — it drives the same kart model.
 */

export interface AiDriver {
  compute(state: KartState, nearestIdx: number): ControlInputs;
}

export function createAiDriver(
  line: RacingLine,
  profile: SpeedProfile,
  spec: KartSpec,
  /** cornering commitment, 1 = the profile's theoretical limit */
  commitment = 0.88
): AiDriver {
  const n = line.points.length;
  const stepS = line.length / n;

  return {
    compute(state, nearestIdx): ControlInputs {
      const v = Math.max(state.vx, 1);

      // --- steering: pure pursuit on a speed-scaled lookahead ---
      const lookahead = Math.min(Math.max(3.5 + 0.32 * v, 4), 16);
      const targetIdx = (nearestIdx + Math.max(2, Math.round(lookahead / stepS))) % n;
      const target = line.points[targetIdx];
      const dx = target.x - state.x;
      const dy = target.y - state.y;
      const heading = Math.atan2(dy, dx) - state.yaw;
      const alpha = Math.atan2(Math.sin(heading), Math.cos(heading));
      // cap the effective chase distance: with the raw distance, steering
      // WEAKENS the farther the kart drifts off line (the classic
      // pure-pursuit divergence) — capping makes recovery aggressive
      const Ld = Math.min(Math.max(Math.hypot(dx, dy), 1), lookahead);
      let steer = Math.atan((2 * spec.wheelbase * Math.sin(alpha)) / Ld);

      // cross-track correction pulls back onto the line (+e = kart is left
      // of the line → steer right/+)
      const near = line.points[nearestIdx];
      const prev = line.points[(nearestIdx - 1 + n) % n];
      const next = line.points[(nearestIdx + 1) % n];
      let tx = next.x - prev.x;
      let ty = next.y - prev.y;
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl;
      ty /= tl;
      const eCross = (state.x - near.x) * ty - (state.y - near.y) * tx;
      steer += Math.atan((0.6 * eCross) / (v + 3));

      // curvature feedforward: the pursuit chord always under-steers in
      // tight corners; feed the line's upcoming curvature directly, with a
      // slip-angle allowance since tires need slip to make the force. The
      // preview scales with speed (~0.3s of travel) so steering builds
      // before the corner arrives.
      const previewIdx = (nearestIdx + 2 + Math.round((v * 0.3) / stepS)) % n;
      steer += Math.atan(spec.wheelbase * line.curvature[previewIdx]) * 2.0;

      // counter-steer into a slide: without this the driver fights the
      // drift with path-tracking steering and tank-slaps
      const slide = Math.atan2(state.vy, v);
      steer += 0.6 * slide;

      steer = Math.max(-MAX_STEER, Math.min(MAX_STEER, steer));

      // --- speed: lowest allowed speed we must be able to slow to ---
      // scan the braking horizon; a target v_j at distance d is feasible now
      // only if v² ≤ v_j² + 2·a_brake·d
      const aBrake = 0.75 * spec.mu * 9.81 * (spec.frontBrakes ? 0.95 : 0.6);
      let vTarget = profile.v[nearestIdx] * commitment;
      const horizon = Math.min(n - 1, Math.round((v * v) / (2 * aBrake) / stepS) + 8);
      for (let j = 1; j <= horizon; j++) {
        const idx = (nearestIdx + j) % n;
        const allowed = Math.sqrt(
          (profile.v[idx] * commitment) ** 2 + 2 * aBrake * j * stepS
        );
        if (allowed < vTarget) vTarget = allowed;
      }

      // when off line, slow down until back on it — grass grip can't hold
      // racing speed, and pressing on just widens the orbit
      const offLine = Math.max(0, Math.abs(eCross) - 1.5);
      vTarget /= 1 + 0.25 * offLine;

      const err = vTarget - state.vx;
      let throttle = err > 0 ? Math.min(1, err * 0.55 + 0.08) : 0;
      let brake = err < -0.6 ? Math.min(0.75, -err * 0.45) : 0;

      // kart technique: full braking saturates the rear axle (rear-only
      // brakes) and spins it — release the brake as steering builds, and
      // don't feed full throttle while the kart is still sliding
      brake *= 1 - 0.6 * Math.min(1, Math.abs(steer) / MAX_STEER);
      if (Math.abs(state.vy) > 1.5) throttle = Math.min(throttle, 0.3);

      return { throttle, brake, steer };
    },
  };
}

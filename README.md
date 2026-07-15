# KartLab

Browser-based karting simulator & AI race engineer. Upload an image of any
karting track and get a driveable, physics-simulated track with optimal racing
lines, corner-by-corner coaching, and F1-style telemetry. Browser-only, no
backend.

## Status: Phase 4 — 3D Driving Engine

**Phase 4 (current):** the drive view is now full 3D — chase/cockpit/TV
cameras over a procedurally generated track, like an F1 sim, except the
track is whatever you upload. The physics and racing-line math are unchanged;
only the rendering moved.

- Procedural 3D track mesh from the vector track model: road surface, white
  edge lines, red/white kerbs through detected corners, grass apron,
  alternating barrier walls, checkered start/finish, corner number boards
- Optional per-point elevation in the track schema (flat by default; real
  DEM import lands in Phase 6)
- Procedural low-poly kart: steering front wheels, speed-spun tires,
  cosmetic chassis roll/pitch, soft blob shadow — player red, AI blue
- Camera rig: chase (smoothed, speed-based FOV), cockpit, and sticky
  trackside TV cameras — cycle with C
- Phase 2 racing line rendered as a phase-colored ribbon on the road
  (toggleable), HUD overlaid on the 3D view
- The top-down 2D map view is kept as a toggle (V) for orientation

**Phase 3:** drive the track with the keyboard and race a heuristic
AI on the optimal line.

- 2D dynamic bicycle model, fixed 120Hz timestep, fully deterministic
- Kart-specific dynamics: locked rear axle with inside-rear scrub (released
  by steering weight-jacking), rear-only brakes on single-speed classes,
  low-speed kinematic blend to avoid the slip-angle singularity
- Tires: linear cornering stiffness + saturation at μ·Fz, friction-circle
  coupling between drive/brake and lateral grip
- Engine classes from approximated dyno curves: KA100, Rotax Max, X30,
  KZ 125 shifter (auto-shift) — rev limiter, clutch, sprocket gearing
- Tunable kart editor (weight, grip, sprockets) with saveable JSON presets
- Keyboard driving (WASD/arrows) with analog throttle/brake/steer ramps,
  live HUD (speed, rpm, gear, lap timer), lap board, off-track grass physics
- Heuristic AI driver: pure pursuit + curvature feedforward on the Phase 2
  line, chasing its speed profile with braking-aware targets, counter-steer
  and trail-braking technique — laps within ~20% of the theoretical optimum

**Phase 2:** the Analyze view computes an optimal racing line over
any track model and explains it.

- Minimum-curvature racing line (linearized curvature QP, coarse-to-fine
  projected Gauss-Seidel) bounded by track edges minus kart width
- Speed profile from a point-mass grip model (friction circle + engine power),
  forward/backward passes around the closed lap
- Phase overlay on the track map: braking red, cornering yellow, throttle green
- Auto corner detection via curvature analysis — numbered corners with
  entry/apex/exit speeds, minimum radius, and braking distance
- Speed-vs-distance trace synced with the track map (hover to scrub)
- Rule-based coaching: compare a lap to the optimal and get per-corner advice
  with estimated time costs ("Braking 20m early into T2 — costing ~0.32s");
  demonstrated with a synthetic driver until Phase 3 adds real driving

**Phase 1:** any track image → clean, calibrated vector track model. This is
the foundation every other module consumes.

- Image upload (photo / satellite screenshot / hand-drawn map)
- Boundary extraction via OpenCV.js (edge detection + contours), user-guided,
  with a fully manual draw mode as fallback
- Real-world scale calibration (mark a known distance)
- Vector track model: centerline spline, left/right widths, surface type per
  segment — serialized as JSON, the shareable track format
- Manual correction: draggable control points, insert/delete, smooth, resample
- Start/finish line placement + track direction
- Save/load tracks as JSON

## Development

```bash
npm install
npm run dev      # start the app
npm test         # unit tests (spline, geometry, serialization)
npm run build    # typecheck + production build
```

## Using the Track Builder

1. **Upload** a top-down track image (or load a saved track JSON).
2. **Extract** — OpenCV detects edge contours; click the outer and inner track
   boundaries, then build the centerline. If the image is too messy, switch to
   manual mode and click the centerline around the track.
3. **Calibrate** — click two points a known distance apart (e.g. the main
   straight) and enter the distance in meters.
4. **Edit** — drag control points, double-click to insert, Delete to remove,
   adjust per-point left/right widths and surface type.
5. **Start/Finish** — click the centerline to place the line; reverse the
   driving direction if needed.
6. **Export** — save the track as JSON.

## Track JSON schema (formatVersion 1)

Units are meters; coordinates use the source image frame (origin top-left,
y down). The centerline is a closed loop of Catmull-Rom control points ordered
in the direction of travel; see [src/track/types.ts](src/track/types.ts).

```jsonc
{
  "formatVersion": 1,
  "name": "My Track",
  "units": "meters",
  "closed": true,
  "direction": "cw",
  "startFinishIndex": 12,
  "scale": { "metersPerPixel": 0.21, "calibrated": true },
  "image": { "width": 1400, "height": 900 },
  "centerline": [
    { "x": 103.2, "y": 55.1, "leftWidth": 4.1, "rightWidth": 3.8, "surface": "tarmac" }
  ]
}
```

## Architecture

```
src/
├── track/       # image import, boundary detection, vector track model  ← Phase 1
├── physics/     # kart physics engine (fixed 120Hz timestep)            ← Phase 3
├── optimizer/   # racing line & lap-time optimization                   ← Phase 2
├── coaching/    # feedback engine (rule-based + optional LLM)           ← Phase 2+
├── telemetry/   # recording, analysis, replays                          ← Phase 4
├── ai/          # AI drivers (heuristic + RL)                           ← Phase 3+
├── render/      # canvas rendering
└── ui/          # React components
```

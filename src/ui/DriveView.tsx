import { useEffect, useMemo, useRef, useState } from "react";
import { createAiDriver } from "../ai";
import { analyzeTrack } from "../optimizer";
import {
  ENGINE_CLASSES,
  MAX_STEER,
  Simulation,
  defaultKart,
  parseKart,
  serializeKart,
  type EngineClassId,
  type KartSpec,
} from "../physics";
import { drawKart, fitTrack, renderStaticTrack } from "../render/driveRenderer";
import type { TrackModel } from "../track/types";
import { downloadText, readTextFile } from "./files";

interface DriveViewProps {
  model: TrackModel;
}

interface LapBoard {
  playerLast: number | null;
  playerBest: number | null;
  playerLaps: number;
  aiLast: number | null;
  aiBest: number | null;
  current: number;
  speedKmh: number;
  rpm: number;
  gear: number;
  gears: number;
  offTrack: boolean;
}

const fmt = (t: number | null) =>
  t === null ? "—" : `${Math.floor(t / 60) > 0 ? `${Math.floor(t / 60)}:` : ""}${(t % 60).toFixed(2).padStart(t >= 60 ? 5 : 1, "0")}s`;

/** Keyboard driving with analog input ramps, fixed-step sim, rAF rendering. */
export function DriveView({ model }: DriveViewProps) {
  const analysis = useMemo(() => analyzeTrack(model), [model]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const [spec, setSpec] = useState<KartSpec>(() => defaultKart("ka100"));
  const [aiEnabled, setAiEnabled] = useState(true);
  const [showLine, setShowLine] = useState(true);
  const [board, setBoard] = useState<LapBoard | null>(null);
  const [error, setError] = useState<string | null>(null);

  // sim lives in a ref; recreated when the track, kart, or AI toggle changes
  const simRef = useRef<Simulation | null>(null);
  useEffect(() => {
    const sim = new Simulation(analysis);
    sim.addKart("player", spec, null, 0);
    if (aiEnabled) {
      const aiSpec = defaultKart(spec.engine);
      sim.addKart("ai", aiSpec, createAiDriver(analysis.line, analysis.profile, aiSpec), 1);
    }
    simRef.current = sim;
  }, [analysis, spec, aiEnabled]);

  // main loop: keyboard → ramped inputs → sim.advance → draw
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const keys = new Set<string>();
    const isFormField = (t: EventTarget | null) =>
      t instanceof HTMLElement && ["INPUT", "SELECT", "TEXTAREA"].includes(t.tagName);
    const onKeyDown = (e: KeyboardEvent) => {
      if (isFormField(e.target)) return; // don't drive while typing in the panel
      const k = e.key.toLowerCase();
      if (["arrowup", "arrowdown", "arrowleft", "arrowright", "w", "a", "s", "d", " "].includes(k)) {
        e.preventDefault();
      }
      if (k === "r") simRef.current?.resetKart("player");
      keys.add(k);
    };
    const onKeyUp = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    const dpr = window.devicePixelRatio || 1;
    let staticLayer: HTMLCanvasElement | null = null;
    let view = fitTrack(analysis, 100, 100);

    const rebuildStatic = () => {
      canvas.width = container.clientWidth * dpr;
      canvas.height = container.clientHeight * dpr;
      view = fitTrack(analysis, canvas.width, canvas.height);
      staticLayer = document.createElement("canvas");
      staticLayer.width = canvas.width;
      staticLayer.height = canvas.height;
      renderStaticTrack(staticLayer, analysis, view, showLine);
    };
    rebuildStatic();
    const ro = new ResizeObserver(rebuildStatic);
    ro.observe(container);

    // analog ramps
    let throttle = 0;
    let brake = 0;
    let steer = 0;
    const ramp = (cur: number, target: number, up: number, down: number, dt: number) => {
      const rate = target > cur ? up : down;
      const next = cur + Math.sign(target - cur) * rate * dt;
      return target > cur ? Math.min(next, target) : Math.max(next, target);
    };

    let raf = 0;
    let last = performance.now();
    let hudAccum = 0;

    const frame = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      const sim = simRef.current;
      if (!sim) {
        raf = requestAnimationFrame(frame);
        return;
      }

      const up = keys.has("arrowup") || keys.has("w");
      const down = keys.has("arrowdown") || keys.has("s");
      const leftK = keys.has("arrowleft") || keys.has("a");
      const rightK = keys.has("arrowright") || keys.has("d");
      throttle = ramp(throttle, up ? 1 : 0, 3.5, 8, dt);
      brake = ramp(brake, down ? 1 : 0, 5, 10, dt);
      const steerTarget = (rightK ? MAX_STEER : 0) + (leftK ? -MAX_STEER : 0);
      steer = ramp(steer, steerTarget, steerTarget === 0 ? 5.5 : 3.2, steerTarget === 0 ? 5.5 : 3.2, dt);

      sim.setInputs("player", { throttle, brake, steer });
      sim.advance(dt);

      // draw
      const ctx = canvas.getContext("2d")!;
      if (staticLayer) ctx.drawImage(staticLayer, 0, 0);
      for (const kart of sim.karts) {
        drawKart(ctx, view, kart.state, kart.id === "player" ? "#e10600" : "#4da3ff", kart.offTrack);
      }

      // HUD state at ~8Hz
      hudAccum += dt;
      if (hudAccum > 0.12) {
        hudAccum = 0;
        const player = sim.karts.find((k) => k.id === "player")!;
        const ai = sim.karts.find((k) => k.id === "ai");
        setBoard({
          playerLast: player.lastLap,
          playerBest: player.bestLap,
          playerLaps: player.lapCount,
          aiLast: ai?.lastLap ?? null,
          aiBest: ai?.bestLap ?? null,
          current: player.lapStartTime === null ? 0 : player.currentLapTime,
          speedKmh: player.state.vx * 3.6,
          rpm: player.state.rpm,
          gear: player.state.gear + 1,
          gears: ENGINE_CLASSES[player.spec.engine].gearRatios.length,
          offTrack: player.offTrack,
        });
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [analysis, showLine]);

  async function onLoadPreset(file: File) {
    setError(null);
    try {
      setSpec(parseKart(await readTextFile(file)));
    } catch (e) {
      setError(`Could not load preset: ${(e as Error).message}`);
    }
  }

  const revLimit = ENGINE_CLASSES[spec.engine].revLimiter;

  return (
    <div className="analyze">
      <div className="analyze-main">
        <div className="drive-canvas" ref={containerRef}>
          <canvas ref={canvasRef} />
          {board && (
            <div className="hud">
              <div className="hud-speed num">
                {Math.round(board.speedKmh)}
                <span> km/h</span>
              </div>
              <div className="rpm-bar" aria-label="rpm">
                <i style={{ width: `${Math.min(100, (board.rpm / revLimit) * 100)}%` }} />
              </div>
              <div className="hud-row num">
                {board.gears > 1 && <span>Gear {board.gear}</span>}
                <span>{Math.round(board.rpm)} rpm</span>
                {board.offTrack && <span className="hud-off">OFF TRACK</span>}
              </div>
              <div className="hud-row num hud-lap">
                <span>Lap {fmt(board.current)}</span>
              </div>
            </div>
          )}
          <div className="drive-help">
            <span>
              <kbd>W</kbd>/<kbd>↑</kbd> throttle
            </span>
            <span>
              <kbd>S</kbd>/<kbd>↓</kbd> brake
            </span>
            <span>
              <kbd>A</kbd>
              <kbd>D</kbd>/<kbd>←</kbd>
              <kbd>→</kbd> steer
            </span>
            <span>
              <kbd>R</kbd> reset
            </span>
          </div>
        </div>
      </div>

      <section className="panel">
        <h2>Drive</h2>
        <dl className="lap-stats">
          <div>
            <dt>Your best</dt>
            <dd className="num">{fmt(board?.playerBest ?? null)}</dd>
          </div>
          <div>
            <dt>Your last</dt>
            <dd className="num">{fmt(board?.playerLast ?? null)}</dd>
          </div>
          <div>
            <dt>AI best</dt>
            <dd className="num">{fmt(board?.aiBest ?? null)}</dd>
          </div>
          <div>
            <dt>Laps</dt>
            <dd className="num">{board?.playerLaps ?? 0}</dd>
          </div>
        </dl>
        {!model.scale.calibrated && (
          <p className="warn">
            ⚠ Track is uncalibrated (pixel units) — physics will feel wrong. Calibrate in
            Build → Calibrate.
          </p>
        )}
        <p className="hint">
          Ideal lap for this kart’s class: ~{analysis.profile.lapTime.toFixed(2)}s. Click the
          track first so keys register.
        </p>

        <label className="check-row">
          <input type="checkbox" checked={aiEnabled} onChange={(e) => setAiEnabled(e.target.checked)} />
          AI opponent
        </label>
        <label className="check-row">
          <input type="checkbox" checked={showLine} onChange={(e) => setShowLine(e.target.checked)} />
          Show racing line
        </label>

        <h3 className="section-title">Kart setup</h3>
        <div className="row">
          <label>Engine</label>
          <select
            value={spec.engine}
            onChange={(e) => setSpec(defaultKart(e.target.value as EngineClassId))}
          >
            {Object.values(ENGINE_CLASSES).map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div className="row">
          <label>Weight (kg)</label>
          <input
            type="number"
            min={100}
            max={250}
            value={spec.massKg}
            onChange={(e) => setSpec({ ...spec, massKg: Number(e.target.value) || spec.massKg })}
          />
        </div>
        <div className="row">
          <label>Tire grip μ</label>
          <input
            type="range"
            min={0.8}
            max={2.0}
            step={0.05}
            value={spec.mu}
            onChange={(e) => setSpec({ ...spec, mu: Number(e.target.value) })}
          />
          <span className="val num">{spec.mu.toFixed(2)}</span>
        </div>
        <div className="row">
          <label>Sprockets</label>
          <input
            type="number"
            min={8}
            max={22}
            value={spec.frontSprocket}
            onChange={(e) => setSpec({ ...spec, frontSprocket: Number(e.target.value) || spec.frontSprocket })}
          />
          <input
            type="number"
            min={24}
            max={100}
            value={spec.rearSprocket}
            onChange={(e) => setSpec({ ...spec, rearSprocket: Number(e.target.value) || spec.rearSprocket })}
          />
        </div>
        <p className="hint">Changing the kart restarts the session.</p>
        <div className="row">
          <button
            onClick={() =>
              downloadText(
                `${spec.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-setup.json`,
                serializeKart(spec)
              )
            }
          >
            Save preset
          </button>
          <label className="file-button inline">
            Load preset
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => e.target.files?.[0] && void onLoadPreset(e.target.files[0])}
            />
          </label>
        </div>
        {error && <p className="error">{error}</p>}
      </section>
    </div>
  );
}

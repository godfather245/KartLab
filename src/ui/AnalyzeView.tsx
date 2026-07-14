import { useMemo, useState } from "react";
import { compareLaps, demoDrivenLap } from "../coaching";
import { analyzeTrack, type Corner } from "../optimizer";
import { PHASE_COLORS } from "../render/trackRenderer";
import type { TrackModel, Vec2 } from "../track/types";
import { CanvasEditor } from "./CanvasEditor";
import { SpeedGraph } from "./SpeedGraph";

interface AnalyzeViewProps {
  model: TrackModel;
  image: HTMLImageElement | null;
  /** meters per pixel used to map analysis (meters) onto the editor canvas (px) */
  metersPerPixel: number;
}

const kmh = (ms: number) => Math.round(ms * 3.6);
const fmtLap = (t: number) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return m > 0 ? `${m}:${s.toFixed(2).padStart(5, "0")}` : `${s.toFixed(2)}s`;
};

export function AnalyzeView({ model, image, metersPerPixel }: AnalyzeViewProps) {
  const analysis = useMemo(() => analyzeTrack(model), [model]);
  const { line, profile, corners, track, kart } = analysis;

  const [showDemo, setShowDemo] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverCorner, setHoverCorner] = useState<number | null>(null);

  const driven = useMemo(
    () => (showDemo ? demoDrivenLap(line, corners, kart) : null),
    [showDemo, line, corners, kart]
  );
  const report = useMemo(
    () => (driven ? compareLaps(line, corners, profile, driven) : null),
    [driven, line, corners, profile]
  );

  const m = metersPerPixel;
  const toPx = (p: Vec2): Vec2 => ({ x: p.x / m, y: p.y / m });

  const scene = useMemo(() => {
    const cornerMarkers = corners.map((c) => {
      const i = c.apex;
      const outward = Math.sign(line.curvature[i]) || 1;
      const w = outward > 0 ? track.leftW[i] : track.rightW[i];
      const offset = (w + 4.5) * outward;
      return {
        number: c.number,
        labelPx: toPx({
          x: track.points[i].x + track.normals[i].x * offset,
          y: track.points[i].y + track.normals[i].y * offset,
        }),
      };
    });
    return {
      image,
      contours: [],
      selectedContours: [],
      centerline: model.centerline.map(toPx),
      leftWidth: model.centerline.map((p) => p.leftWidth / m),
      rightWidth: model.centerline.map((p) => p.rightWidth / m),
      showBoundaries: true,
      showControlPoints: false,
      selectedPoint: null,
      startFinishIndex: model.startFinishIndex,
      calibrationPoints: [],
      manualPoints: [],
      analysis: {
        linePx: line.points.map(toPx),
        phase: profile.phase,
        corners: cornerMarkers,
        hoverIdx,
        hoverCorner,
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, image, line, profile, corners, track, hoverIdx, hoverCorner, m]);

  const topSpeed = Math.max(...profile.v);
  const avgSpeed = line.length / profile.lapTime;

  return (
    <div className="analyze">
      <div className="analyze-main">
        <div className="analyze-canvas">
          <CanvasEditor scene={scene} />
          <div className="phase-legend">
            {(["brake", "corner", "throttle"] as const).map((p) => (
              <span key={p}>
                <i style={{ background: PHASE_COLORS[p] }} />
                {p === "brake" ? "Braking" : p === "corner" ? "Cornering" : "Throttle"}
              </span>
            ))}
            {driven && (
              <span>
                <i className="legend-dash" />
                Demo lap
              </span>
            )}
          </div>
        </div>
        <SpeedGraph
          line={line}
          profile={profile}
          driven={driven}
          corners={corners}
          hoverIdx={hoverIdx}
          onHover={setHoverIdx}
        />
      </div>

      <section className="panel">
        <h2>Racing line</h2>
        <dl className="lap-stats">
          <div>
            <dt>Optimal lap</dt>
            <dd className="num">{fmtLap(profile.lapTime)}</dd>
          </div>
          <div>
            <dt>Top speed</dt>
            <dd className="num">{kmh(topSpeed)} km/h</dd>
          </div>
          <div>
            <dt>Avg speed</dt>
            <dd className="num">{kmh(avgSpeed)} km/h</dd>
          </div>
          <div>
            <dt>Length</dt>
            <dd className="num">{Math.round(line.length)} m</dd>
          </div>
        </dl>
        {!model.scale.calibrated && (
          <p className="warn">
            ⚠ Track is uncalibrated, so units are raw pixels — speeds and lap times aren’t
            physical. Calibrate in Build → Calibrate for real numbers.
          </p>
        )}
        <p className="hint">
          Minimum-curvature line, KA100-class point-mass model (μ {kart.mu}). True optimal
          control arrives in Phase 7.
        </p>

        <h3 className="section-title">Corners</h3>
        {corners.length === 0 ? (
          <p className="hint">No corners detected — this track is effectively flat-out.</p>
        ) : (
          <div className="corner-list" onMouseLeave={() => setHoverCorner(null)}>
            <div className="corner-row corner-head">
              <span />
              <span>Entry</span>
              <span>Apex</span>
              <span>Exit</span>
              <span>Brake</span>
            </div>
            {corners.map((c: Corner) => (
              <div
                key={c.number}
                className={`corner-row ${hoverCorner === c.number ? "hot" : ""}`}
                onMouseEnter={() => setHoverCorner(c.number)}
              >
                <span className="corner-num">T{c.number}</span>
                <span className="num">{kmh(c.entrySpeed)}</span>
                <span className="num">{kmh(c.apexSpeed)}</span>
                <span className="num">{kmh(c.exitSpeed)}</span>
                <span className="num">
                  {c.brakingDistance === null ? "—" : `${Math.round(c.brakingDistance)}m`}
                </span>
              </div>
            ))}
            <p className="hint table-note">Speeds in km/h · brake = braking distance before entry</p>
          </div>
        )}

        <h3 className="section-title">Coaching</h3>
        <button
          className={showDemo ? "" : "primary"}
          onClick={() => setShowDemo((v) => !v)}
        >
          {showDemo ? "Hide demo comparison" : "Compare a demo driver lap"}
        </button>
        {report && (
          <div className="coaching">
            <p className="coaching-headline">
              Demo lap {fmtLap(report.drivenLapTime)} ·{" "}
              <b className="loss">+{report.totalTimeLoss.toFixed(2)}s</b> vs optimal
            </p>
            <ul className="coaching-list">
              {report.messages.map((msg, i) => (
                <li
                  key={i}
                  onMouseEnter={() => setHoverCorner(msg.corner)}
                  onMouseLeave={() => setHoverCorner(null)}
                >
                  {msg.text}
                </li>
              ))}
            </ul>
            <p className="hint">
              Synthetic driver for now — Phase 3 adds real driving, then this coaches your own
              laps.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

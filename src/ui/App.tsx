import { useEffect, useMemo, useRef, useState } from "react";
import { AnalyzeView } from "./AnalyzeView";
import { CanvasEditor } from "./CanvasEditor";
import { DriveView } from "./DriveView";
import { downloadText, imageDataFromImage, loadImageFromFile, readTextFile } from "./files";
import {
  DEFAULT_EXTRACTION,
  buildCenterline,
  extractContours,
  type ExtractedContour,
  type ExtractionParams,
} from "../track/extraction";
import { nearestOnPolyline, nearestVertex } from "../track/geometry";
import { parseTrack, serializeTrack } from "../track/serialization";
import {
  catmullRomClosed,
  polylineLength,
  resampleClosed,
  signedArea,
  smoothClosed,
} from "../track/spline";
import {
  SURFACE_TYPES,
  type SurfaceType,
  type TrackModel,
  type Vec2,
} from "../track/types";

type Stage = "upload" | "extract" | "calibrate" | "edit" | "startfinish" | "export";

const STAGES: { id: Stage; label: string; hint: string }[] = [
  { id: "upload", label: "Upload", hint: "Load a track image or an existing track JSON" },
  { id: "extract", label: "Extract", hint: "Detect boundaries, or draw the centerline by hand" },
  { id: "calibrate", label: "Calibrate", hint: "Mark a known real-world distance" },
  { id: "edit", label: "Edit", hint: "Drag points, adjust widths and surfaces" },
  { id: "startfinish", label: "Start / Finish", hint: "Place the line and set direction" },
  { id: "export", label: "Export", hint: "Save the track as JSON" },
];

export function App() {
  const [mode, setMode] = useState<"build" | "analyze" | "drive">("build");
  const [stage, setStage] = useState<Stage>("upload");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [image, setImage] = useState<HTMLImageElement | null>(null);

  // extraction
  const [params, setParams] = useState<ExtractionParams>(DEFAULT_EXTRACTION);
  const [contours, setContours] = useState<ExtractedContour[]>([]);
  const [selectedContours, setSelectedContours] = useState<number[]>([]);
  const [manualMode, setManualMode] = useState(false);
  const [manualPoints, setManualPoints] = useState<Vec2[]>([]);
  const extractionRan = useRef(false);

  // track being edited (image-pixel space)
  const [centerline, setCenterline] = useState<Vec2[]>([]);
  const [leftW, setLeftW] = useState<number[]>([]);
  const [rightW, setRightW] = useState<number[]>([]);
  const [surfaces, setSurfaces] = useState<SurfaceType[]>([]);
  const [selectedPoint, setSelectedPoint] = useState<number | null>(null);
  const [startIdx, setStartIdx] = useState<number | null>(null);

  // calibration
  const [calibPts, setCalibPts] = useState<Vec2[]>([]);
  const [calibInput, setCalibInput] = useState("50");
  const [mpp, setMpp] = useState<number | null>(null);

  const [trackName, setTrackName] = useState("My Track");
  const [resampleN, setResampleN] = useState(48);

  const hasTrack = centerline.length >= 3;
  const m = mpp ?? 1;
  const unit = mpp !== null ? "m" : "px";

  const clickTol = useMemo(() => {
    const dim = image ? Math.max(image.naturalWidth, image.naturalHeight) : 1000;
    return Math.max(8, dim * 0.012);
  }, [image]);

  const trackLength = useMemo(() => {
    if (!hasTrack) return null;
    return polylineLength(catmullRomClosed(centerline, 12), true) * m;
  }, [centerline, hasTrack, m]);

  const direction: "cw" | "ccw" = useMemo(
    () => (hasTrack && signedArea(centerline) > 0 ? "cw" : "ccw"),
    [centerline, hasTrack]
  );

  // ---------- upload ----------

  async function onImageFile(file: File) {
    setError(null);
    try {
      const img = await loadImageFromFile(file);
      setImage(img);
      setContours([]);
      setSelectedContours([]);
      setCenterline([]);
      setLeftW([]);
      setRightW([]);
      setSurfaces([]);
      setStartIdx(null);
      setCalibPts([]);
      setMpp(null);
      setManualMode(false);
      setManualPoints([]);
      extractionRan.current = false;
      setStage("extract");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function onTrackFile(file: File) {
    setError(null);
    try {
      const model = parseTrack(await readTextFile(file));
      const scale = model.scale.calibrated ? model.scale.metersPerPixel : 1;
      setCenterline(model.centerline.map((p) => ({ x: p.x / scale, y: p.y / scale })));
      setLeftW(model.centerline.map((p) => p.leftWidth / scale));
      setRightW(model.centerline.map((p) => p.rightWidth / scale));
      setSurfaces(model.centerline.map((p) => p.surface));
      setStartIdx(model.startFinishIndex);
      setMpp(model.scale.calibrated ? model.scale.metersPerPixel : null);
      setTrackName(model.name);
      setImage(null);
      setContours([]);
      setSelectedContours([]);
      setSelectedPoint(null);
      setStage("edit");
    } catch (e) {
      setError(`Could not load track: ${(e as Error).message}`);
    }
  }

  // ---------- extraction ----------

  async function runExtraction() {
    if (!image) return;
    setBusy("Detecting track boundaries… (first run loads OpenCV, ~10MB)");
    setError(null);
    try {
      const { data, scale } = imageDataFromImage(image);
      const raw = await extractContours(data, params);
      const scaled = raw.map((c) => ({
        length: c.length / scale,
        points: c.points.map((p) => ({ x: p.x / scale, y: p.y / scale })),
      }));
      setContours(scaled);
      setSelectedContours([]);
      if (scaled.length === 0) {
        setError("No boundaries found — lower the edge thresholds, or draw the centerline manually.");
      }
    } catch (e) {
      setError(`Extraction failed: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    if (stage === "extract" && image && !manualMode && !extractionRan.current) {
      extractionRan.current = true;
      void runExtraction();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, image, manualMode]);

  function adoptCenterline(center: Vec2[], half: number[]) {
    setCenterline(center);
    setLeftW(half.slice());
    setRightW(half.slice());
    setSurfaces(center.map(() => "tarmac"));
    setSelectedPoint(null);
    setStartIdx(null);
    setStage("calibrate");
  }

  function buildFromSelection() {
    const [a, b] = selectedContours;
    if (a === undefined || b === undefined) return;
    const res = buildCenterline(contours[a].points, contours[b].points, 48);
    adoptCenterline(res.center, res.halfWidth);
  }

  function closeManualLoop() {
    if (manualPoints.length < 3) return;
    const dim = image ? Math.max(image.naturalWidth, image.naturalHeight) : 1000;
    const defaultHalf = dim * 0.02;
    adoptCenterline(manualPoints, manualPoints.map(() => defaultHalf));
    setManualPoints([]);
    setManualMode(false);
  }

  // ---------- edit ----------

  function movePoint(index: number, p: Vec2) {
    if (stage === "extract" && manualMode) {
      setManualPoints((prev) => prev.map((q, i) => (i === index ? p : q)));
    } else if (stage === "edit") {
      setCenterline((prev) => prev.map((q, i) => (i === index ? p : q)));
    }
  }

  function insertPoint(p: Vec2) {
    if (stage !== "edit" || !hasTrack) return;
    const hit = nearestOnPolyline(p, centerline, true);
    if (hit.dist > clickTol * 2) return;
    const i = hit.segIndex;
    const j = (i + 1) % centerline.length;
    const at = i + 1;
    setCenterline((prev) => [...prev.slice(0, at), p, ...prev.slice(at)]);
    setLeftW((prev) => [...prev.slice(0, at), (prev[i] + prev[j]) / 2, ...prev.slice(at)]);
    setRightW((prev) => [...prev.slice(0, at), (prev[i] + prev[j]) / 2, ...prev.slice(at)]);
    setSurfaces((prev) => [...prev.slice(0, at), prev[i], ...prev.slice(at)]);
    setSelectedPoint(at);
    if (startIdx !== null && startIdx >= at) setStartIdx(startIdx + 1);
  }

  function deleteSelected() {
    if (selectedPoint === null || centerline.length <= 3) return;
    const at = selectedPoint;
    setCenterline((prev) => prev.filter((_, i) => i !== at));
    setLeftW((prev) => prev.filter((_, i) => i !== at));
    setRightW((prev) => prev.filter((_, i) => i !== at));
    setSurfaces((prev) => prev.filter((_, i) => i !== at));
    setSelectedPoint(null);
    if (startIdx !== null) {
      if (startIdx === at) setStartIdx(null);
      else if (startIdx > at) setStartIdx(startIdx - 1);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (stage === "edit" && (e.key === "Delete" || e.key === "Backspace")) {
        const target = e.target as HTMLElement;
        if (target.tagName === "INPUT" || target.tagName === "SELECT") return;
        e.preventDefault();
        deleteSelected();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, selectedPoint, centerline.length, startIdx]);

  function smoothTrack() {
    setCenterline((prev) => smoothClosed(prev, 1));
  }

  function resampleTrack(n: number) {
    if (!hasTrack || n < 3) return;
    const sampled = catmullRomClosed(centerline, 12);
    const pts = resampleClosed(sampled, n);
    const newL: number[] = [];
    const newR: number[] = [];
    const newS: SurfaceType[] = [];
    for (const p of pts) {
      const i = nearestVertex(p, centerline)!;
      newL.push(leftW[i]);
      newR.push(rightW[i]);
      newS.push(surfaces[i]);
    }
    const newStart = startIdx !== null ? nearestVertex(centerline[startIdx], pts) : null;
    setCenterline(pts);
    setLeftW(newL);
    setRightW(newR);
    setSurfaces(newS);
    setSelectedPoint(null);
    setStartIdx(newStart);
  }

  function setWidth(side: "left" | "right", meters: number) {
    if (selectedPoint === null || !(meters > 0)) return;
    const px = meters / m;
    const set = side === "left" ? setLeftW : setRightW;
    set((prev) => prev.map((w, i) => (i === selectedPoint ? px : w)));
  }

  function applyWidthAll(meters: number) {
    if (!(meters > 0)) return;
    const px = meters / m;
    setLeftW((prev) => prev.map(() => px));
    setRightW((prev) => prev.map(() => px));
  }

  function reverseDirection() {
    const n = centerline.length;
    setCenterline((prev) => [...prev].reverse());
    const l = leftW;
    setLeftW([...rightW].reverse());
    setRightW([...l].reverse());
    // surfaces belong to the segment STARTING at each point; after reversal
    // the segment starting at new point j is the old segment n-2-j, which is
    // the plain-reversed array rotated left by one
    setSurfaces((prev) => {
      const rev = [...prev].reverse();
      rev.push(rev.shift()!);
      return rev;
    });
    if (startIdx !== null) setStartIdx(n - 1 - startIdx);
    if (selectedPoint !== null) setSelectedPoint(n - 1 - selectedPoint);
  }

  // ---------- export ----------

  function buildModel(): TrackModel {
    return {
      formatVersion: 1,
      name: trackName.trim() || "Untitled Track",
      createdAt: new Date().toISOString(),
      units: "meters",
      closed: true,
      direction,
      startFinishIndex: startIdx ?? 0,
      scale: { metersPerPixel: m, calibrated: mpp !== null },
      image: image ? { width: image.naturalWidth, height: image.naturalHeight } : undefined,
      centerline: centerline.map((p, i) => ({
        x: p.x * m,
        y: p.y * m,
        leftWidth: leftW[i] * m,
        rightWidth: rightW[i] * m,
        surface: surfaces[i],
      })),
    };
  }

  const analyzeModel = useMemo(
    () => (hasTrack ? buildModel() : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [centerline, leftW, rightW, surfaces, startIdx, m, mpp, trackName, direction, hasTrack, image]
  );

  function exportTrack() {
    const model = buildModel();
    const slug = model.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "track";
    downloadText(`${slug}.json`, serializeTrack(model));
  }

  // ---------- canvas interaction ----------

  function onClickImage(p: Vec2) {
    setError(null);
    switch (stage) {
      case "extract": {
        if (manualMode) {
          setManualPoints((prev) => [...prev, p]);
          return;
        }
        let best: number | null = null;
        let bestD = clickTol;
        contours.forEach((c, i) => {
          const d = nearestOnPolyline(p, c.points, true).dist;
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        });
        if (best === null) return;
        setSelectedContours((prev) => {
          if (prev.includes(best!)) return prev.filter((i) => i !== best);
          return prev.length >= 2 ? [prev[1], best!] : [...prev, best!];
        });
        return;
      }
      case "calibrate":
        setCalibPts((prev) => (prev.length >= 2 ? [p] : [...prev, p]));
        return;
      case "edit":
        setSelectedPoint(nearestVertex(p, centerline, clickTol));
        return;
      case "startfinish": {
        const i = nearestVertex(p, centerline, clickTol * 4);
        if (i !== null) setStartIdx(i);
        return;
      }
      default:
        return;
    }
  }

  function hitTestPoint(p: Vec2, tol: number): number | null {
    if (stage === "edit") return nearestVertex(p, centerline, tol);
    if (stage === "extract" && manualMode) return nearestVertex(p, manualPoints, tol);
    return null;
  }

  function applyCalibration() {
    const meters = parseFloat(calibInput);
    if (calibPts.length !== 2 || !(meters > 0)) return;
    const px = Math.hypot(calibPts[1].x - calibPts[0].x, calibPts[1].y - calibPts[0].y);
    if (px < 2) return;
    setMpp(meters / px);
  }

  const scene = useMemo(
    () => ({
      image,
      contours: stage === "extract" && !manualMode ? contours : [],
      selectedContours,
      centerline,
      leftWidth: leftW,
      rightWidth: rightW,
      showBoundaries: stage !== "extract",
      showControlPoints: stage === "edit",
      selectedPoint: stage === "edit" ? selectedPoint : null,
      startFinishIndex: startIdx,
      calibrationPoints: stage === "calibrate" ? calibPts : [],
      manualPoints: stage === "extract" && manualMode ? manualPoints : [],
    }),
    [image, contours, selectedContours, centerline, leftW, rightW, selectedPoint, startIdx, calibPts, manualPoints, manualMode, stage]
  );

  const stageReachable = (s: Stage): boolean => {
    switch (s) {
      case "upload":
        return true;
      case "extract":
        return image !== null;
      case "calibrate":
      case "edit":
      case "startfinish":
      case "export":
        return hasTrack || (s === "calibrate" && image !== null);
    }
  };

  // ---------- panels ----------

  function renderPanel() {
    switch (stage) {
      case "upload":
        return (
          <>
            <h2>Upload</h2>
            <p className="hint">
              Load a top-down track image — satellite screenshot, photo, or hand-drawn map.
            </p>
            <label className="file-button">
              Choose image…
              <input
                type="file"
                accept="image/*"
                onChange={(e) => e.target.files?.[0] && void onImageFile(e.target.files[0])}
              />
            </label>
            <hr />
            <p className="hint">Or continue working on a saved track.</p>
            <label className="file-button secondary">
              Load track JSON…
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => e.target.files?.[0] && void onTrackFile(e.target.files[0])}
              />
            </label>
          </>
        );

      case "extract":
        return (
          <>
            <h2>Extract boundaries</h2>
            {!manualMode ? (
              <>
                <p className="hint">
                  Click the <b>outer</b> and <b>inner</b> track boundary contours (2 selections).
                  Tune the sliders and re-detect if the edges look wrong.
                </p>
                <Slider label="Blur" min={1} max={15} step={2} value={params.blur} onChange={(v) => setParams({ ...params, blur: v })} />
                <Slider label="Edge low" min={10} max={200} step={5} value={params.cannyLow} onChange={(v) => setParams({ ...params, cannyLow: v })} />
                <Slider label="Edge high" min={40} max={400} step={5} value={params.cannyHigh} onChange={(v) => setParams({ ...params, cannyHigh: v })} />
                <Slider label="Gap closing" min={0} max={8} step={1} value={params.dilate} onChange={(v) => setParams({ ...params, dilate: v })} />
                <Slider label="Min length" min={50} max={2000} step={50} value={params.minLength} onChange={(v) => setParams({ ...params, minLength: v })} />
                <button onClick={() => void runExtraction()}>Re-detect</button>
                <button
                  className="primary"
                  disabled={selectedContours.length !== 2}
                  onClick={buildFromSelection}
                >
                  Build centerline from selection
                </button>
                <hr />
                <button className="secondary" onClick={() => setManualMode(true)}>
                  Draw centerline manually instead
                </button>
              </>
            ) : (
              <>
                <p className="hint">
                  Click around the track to place centerline points in driving order. Drag to
                  adjust. Close the loop when done.
                </p>
                <button className="primary" disabled={manualPoints.length < 3} onClick={closeManualLoop}>
                  Close loop & continue ({manualPoints.length} points)
                </button>
                <button onClick={() => setManualPoints((prev) => prev.slice(0, -1))} disabled={manualPoints.length === 0}>
                  Undo last point
                </button>
                <button className="secondary" onClick={() => { setManualMode(false); setManualPoints([]); }}>
                  Back to auto-detect
                </button>
              </>
            )}
          </>
        );

      case "calibrate":
        return (
          <>
            <h2>Calibrate scale</h2>
            <p className="hint">
              Click two points a known real-world distance apart (e.g. the main straight, a
              measured wall), then enter the distance.
            </p>
            <div className="row">
              <label>Distance (m)</label>
              <input
                type="number"
                min={1}
                value={calibInput}
                onChange={(e) => setCalibInput(e.target.value)}
              />
            </div>
            <p className="hint">{calibPts.length}/2 points placed{calibPts.length === 2 ? " — ready" : ""}.</p>
            <button className="primary" disabled={calibPts.length !== 2} onClick={applyCalibration}>
              Apply scale
            </button>
            {mpp !== null && (
              <p className="ok">
                ✓ {mpp.toFixed(4)} m/px
                {trackLength !== null && <> · track ≈ {trackLength.toFixed(0)} m</>}
              </p>
            )}
            <hr />
            <button disabled={!hasTrack} onClick={() => setStage("edit")}>
              {mpp !== null ? "Continue to Edit" : "Skip (keep pixel units)"}
            </button>
          </>
        );

      case "edit":
        return (
          <>
            <h2>Edit track</h2>
            <p className="hint">
              Drag control points. Click to select; double-click a segment to insert a point;
              Delete removes the selected point.
            </p>
            {selectedPoint !== null ? (
              <div className="point-editor">
                <h3>Point {selectedPoint}</h3>
                <div className="row">
                  <label>Left width ({unit})</label>
                  <input
                    type="number"
                    step={0.5}
                    min={0.1}
                    value={round2(leftW[selectedPoint] * m)}
                    onChange={(e) => setWidth("left", parseFloat(e.target.value))}
                  />
                </div>
                <div className="row">
                  <label>Right width ({unit})</label>
                  <input
                    type="number"
                    step={0.5}
                    min={0.1}
                    value={round2(rightW[selectedPoint] * m)}
                    onChange={(e) => setWidth("right", parseFloat(e.target.value))}
                  />
                </div>
                <div className="row">
                  <label>Surface</label>
                  <select
                    value={surfaces[selectedPoint]}
                    onChange={(e) =>
                      setSurfaces((prev) =>
                        prev.map((sf, i) => (i === selectedPoint ? (e.target.value as SurfaceType) : sf))
                      )
                    }
                  >
                    {SURFACE_TYPES.map((sf) => (
                      <option key={sf} value={sf}>{sf}</option>
                    ))}
                  </select>
                </div>
                <button onClick={deleteSelected} disabled={centerline.length <= 3}>
                  Delete point
                </button>
              </div>
            ) : (
              <p className="hint">No point selected.</p>
            )}
            <hr />
            <button onClick={smoothTrack}>Smooth centerline</button>
            <div className="row">
              <label>Points</label>
              <input
                type="number"
                min={8}
                max={200}
                value={resampleN}
                onChange={(e) => setResampleN(parseInt(e.target.value) || 48)}
              />
              <button onClick={() => resampleTrack(resampleN)}>Resample</button>
            </div>
            <WidthAll unit={unit} onApply={applyWidthAll} />
            <hr />
            <button className="primary" onClick={() => setStage("startfinish")}>
              Continue to Start/Finish
            </button>
          </>
        );

      case "startfinish":
        return (
          <>
            <h2>Start / Finish</h2>
            <p className="hint">Click the centerline where the start/finish line should cross.</p>
            <p className="hint">
              Direction: <b>{direction === "cw" ? "clockwise" : "counter-clockwise"}</b>
              {startIdx !== null ? ` · line at point ${startIdx}` : " · no line placed yet"}
            </p>
            <button onClick={reverseDirection}>Reverse direction</button>
            <hr />
            <button className="primary" disabled={startIdx === null} onClick={() => setStage("export")}>
              Continue to Export
            </button>
          </>
        );

      case "export":
        return (
          <>
            <h2>Export</h2>
            <div className="row">
              <label>Name</label>
              <input value={trackName} onChange={(e) => setTrackName(e.target.value)} />
            </div>
            <ul className="summary">
              <li>{centerline.length} centerline points</li>
              <li>
                Length ≈ {trackLength?.toFixed(0)} {unit}
              </li>
              <li>Direction: {direction}</li>
              <li>
                Scale: {mpp !== null ? `${mpp.toFixed(4)} m/px (calibrated)` : "uncalibrated (pixel units)"}
              </li>
              <li>Start/finish at point {startIdx ?? 0}</li>
            </ul>
            {mpp === null && <p className="warn">⚠ Not calibrated — coordinates will be raw pixels.</p>}
            <button className="primary" onClick={exportTrack}>
              Save track JSON
            </button>
            <hr />
            <button onClick={() => setMode("analyze")}>Analyze racing line →</button>
          </>
        );
    }
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <h1>
          Kart<span>Lab</span>
        </h1>
        <p className="tagline">Track Builder</p>
        <nav>
          <p className="nav-group">Build</p>
          {STAGES.map((s, i) => (
            <button
              key={s.id}
              className={`step ${mode === "build" && stage === s.id ? "active" : ""}`}
              disabled={!stageReachable(s.id)}
              onClick={() => {
                setMode("build");
                setStage(s.id);
              }}
            >
              <span className="step-num">{i + 1}</span>
              {s.label}
            </button>
          ))}
          <p className="nav-group">Analyze</p>
          <button
            className={`step ${mode === "analyze" ? "active" : ""}`}
            disabled={!hasTrack}
            title={hasTrack ? undefined : "Build or load a track first"}
            onClick={() => setMode("analyze")}
          >
            <span className="step-num">◈</span>
            Racing Line
          </button>
          <button
            className={`step ${mode === "drive" ? "active" : ""}`}
            disabled={!hasTrack}
            title={hasTrack ? undefined : "Build or load a track first"}
            onClick={() => setMode("drive")}
          >
            <span className="step-num">▶</span>
            Drive
          </button>
        </nav>
        <div className="sidebar-footer">
          {trackLength !== null && (
            <>
              {trackLength.toFixed(0)} {unit} · {centerline.length} pts
            </>
          )}
        </div>
      </aside>

      {mode === "drive" && analyzeModel ? (
        <DriveView model={analyzeModel} />
      ) : mode === "analyze" && analyzeModel ? (
        <AnalyzeView model={analyzeModel} image={image} metersPerPixel={m} />
      ) : (
        <>
          <main className="canvas-area">
            <CanvasEditor
              scene={scene}
              onClickImage={onClickImage}
              onDoubleClickImage={insertPoint}
              hitTestPoint={hitTestPoint}
              onMovePoint={movePoint}
              cursor={stage === "calibrate" || (stage === "extract" && manualMode) ? "crosshair" : "default"}
            />
            {busy && <div className="busy">{busy}</div>}
          </main>

          <section className="panel">
            {renderPanel()}
            {error && <p className="error">{error}</p>}
          </section>
        </>
      )}
    </div>
  );
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function Slider(props: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="row">
      <label>{props.label}</label>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
      <span className="val">{props.value}</span>
    </div>
  );
}

function WidthAll({ unit, onApply }: { unit: string; onApply: (v: number) => void }) {
  const [val, setVal] = useState("8");
  return (
    <div className="row">
      <label>Width all ({unit})</label>
      <input type="number" min={0.1} step={0.5} value={val} onChange={(e) => setVal(e.target.value)} />
      <button onClick={() => onApply(parseFloat(val))}>Apply</button>
    </div>
  );
}

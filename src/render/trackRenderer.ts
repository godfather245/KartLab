import { catmullRomClosed, leftNormalsClosed } from "../track/spline";
import type { ExtractedContour } from "../track/extraction";
import type { Vec2 } from "../track/types";
import type { PhaseKind } from "../optimizer/speedProfile";

export const PHASE_COLORS: Record<PhaseKind, string> = {
  brake: "#ff4d5e",
  corner: "#ffd23d",
  throttle: "#2ed17e",
};

/** Screen = image * scale + offset. */
export interface ViewTransform {
  scale: number;
  x: number;
  y: number;
}

export function imageToScreen(v: ViewTransform, p: Vec2): Vec2 {
  return { x: p.x * v.scale + v.x, y: p.y * v.scale + v.y };
}

export function screenToImage(v: ViewTransform, p: Vec2): Vec2 {
  return { x: (p.x - v.x) / v.scale, y: (p.y - v.y) / v.scale };
}

export interface AnalysisOverlay {
  /** racing line points, image pixels */
  linePx: Vec2[];
  /** phase of the segment starting at each line point */
  phase: PhaseKind[];
  corners: { number: number; labelPx: Vec2 }[];
  hoverIdx: number | null;
  hoverCorner: number | null;
}

export interface SceneState {
  image: HTMLImageElement | null;
  contours: ExtractedContour[];
  selectedContours: number[];
  /** centerline control points, image pixels */
  centerline: Vec2[];
  leftWidth: number[]; // px
  rightWidth: number[]; // px
  showBoundaries: boolean;
  showControlPoints: boolean;
  selectedPoint: number | null;
  startFinishIndex: number | null;
  calibrationPoints: Vec2[];
  /** in-progress manual centerline */
  manualPoints: Vec2[];
  /** racing-line analysis overlay (Analyze view) */
  analysis?: AnalysisOverlay | null;
}

const SAMPLES_PER_SEGMENT = 12;

export function drawScene(canvas: HTMLCanvasElement, view: ViewTransform, s: SceneState): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#14161a";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (s.image) {
    ctx.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
    ctx.imageSmoothingEnabled = view.scale < 3;
    if (s.analysis) ctx.globalAlpha = 0.28;
    ctx.drawImage(s.image, 0, 0);
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  // candidate contours
  s.contours.forEach((c, i) => {
    const sel = s.selectedContours.indexOf(i);
    strokePolyline(ctx, view, c.points, true, {
      color: sel === -1 ? "rgba(160,160,160,0.55)" : sel === 0 ? "#4da3ff" : "#38d996",
      width: sel === -1 ? 1.5 : 3,
    });
  });

  // in-progress manual centerline
  if (s.manualPoints.length > 0) {
    strokePolyline(ctx, view, s.manualPoints, false, { color: "#f5cd42", width: 2 });
    drawHandles(ctx, view, s.manualPoints, null, "#f5cd42");
  }

  // centerline spline + boundaries (+ filled surface in analyze mode)
  if (s.centerline.length >= 3) {
    const sampled = catmullRomClosed(s.centerline, SAMPLES_PER_SEGMENT);
    if (s.showBoundaries && s.leftWidth.length === s.centerline.length) {
      const normals = leftNormalsClosed(sampled);
      const left: Vec2[] = [];
      const right: Vec2[] = [];
      for (let i = 0; i < sampled.length; i++) {
        const ci = Math.floor(i / SAMPLES_PER_SEGMENT);
        const t = (i % SAMPLES_PER_SEGMENT) / SAMPLES_PER_SEGMENT;
        const n = s.centerline.length;
        const lw = lerp(s.leftWidth[ci % n], s.leftWidth[(ci + 1) % n], t);
        const rw = lerp(s.rightWidth[ci % n], s.rightWidth[(ci + 1) % n], t);
        left.push({ x: sampled[i].x + normals[i].x * lw, y: sampled[i].y + normals[i].y * lw });
        right.push({ x: sampled[i].x - normals[i].x * rw, y: sampled[i].y - normals[i].y * rw });
      }
      if (s.analysis) {
        fillSurface(ctx, view, left, right);
        strokePolyline(ctx, view, left, true, { color: "#454c58", width: 1.5 });
        strokePolyline(ctx, view, right, true, { color: "#454c58", width: 1.5 });
      } else {
        strokePolyline(ctx, view, left, true, { color: "#ff9f43", width: 2 });
        strokePolyline(ctx, view, right, true, { color: "#17c0eb", width: 2 });
      }
    }
    if (!s.analysis) {
      strokePolyline(ctx, view, sampled, true, { color: "#ffffff", width: 2 });
    }

    if (s.startFinishIndex !== null && s.startFinishIndex < s.centerline.length) {
      drawStartFinish(ctx, view, s, s.startFinishIndex);
    }
    if (s.showControlPoints) {
      drawHandles(ctx, view, s.centerline, s.selectedPoint, "#ffffff");
    }
  }

  if (s.analysis) drawAnalysis(ctx, view, s.analysis);

  // calibration line
  if (s.calibrationPoints.length > 0) {
    const pts = s.calibrationPoints.map((p) => imageToScreen(view, p));
    ctx.strokeStyle = "#f5cd42";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    if (pts.length === 2) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = "#f5cd42";
      ctx.fill();
    }
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function fillSurface(
  ctx: CanvasRenderingContext2D,
  view: ViewTransform,
  left: Vec2[],
  right: Vec2[]
): void {
  ctx.fillStyle = "#23272e";
  ctx.beginPath();
  const l0 = imageToScreen(view, left[0]);
  ctx.moveTo(l0.x, l0.y);
  for (let i = 1; i < left.length; i++) {
    const p = imageToScreen(view, left[i]);
    ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  const r0 = imageToScreen(view, right[right.length - 1]);
  ctx.moveTo(r0.x, r0.y);
  for (let i = right.length - 2; i >= 0; i--) {
    const p = imageToScreen(view, right[i]);
    ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  ctx.fill("evenodd");
}

function drawAnalysis(
  ctx: CanvasRenderingContext2D,
  view: ViewTransform,
  a: AnalysisOverlay
): void {
  const n = a.linePx.length;
  if (n < 3) return;

  // racing line, colored by phase: group contiguous same-phase runs
  ctx.lineCap = "round";
  let runStart = 0;
  for (let i = 1; i <= n; i++) {
    const wrapped = i === n;
    if (wrapped || a.phase[i] !== a.phase[runStart]) {
      ctx.strokeStyle = PHASE_COLORS[a.phase[runStart]];
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      const p0 = imageToScreen(view, a.linePx[runStart]);
      ctx.moveTo(p0.x, p0.y);
      for (let j = runStart + 1; j <= i; j++) {
        const p = imageToScreen(view, a.linePx[j % n]);
        ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      runStart = i;
    }
  }

  // corner markers
  for (const c of a.corners) {
    const p = imageToScreen(view, c.labelPx);
    const hot = a.hoverCorner === c.number;
    ctx.beginPath();
    ctx.arc(p.x, p.y, hot ? 13 : 11, 0, Math.PI * 2);
    ctx.fillStyle = hot ? "#e10600" : "#14161a";
    ctx.fill();
    ctx.strokeStyle = hot ? "#ffffff" : "#9aa2ad";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = "600 11px -apple-system, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(c.number), p.x, p.y + 0.5);
  }

  // hover marker synced with the speed graph
  if (a.hoverIdx !== null && a.hoverIdx >= 0 && a.hoverIdx < n) {
    const p = imageToScreen(view, a.linePx[a.hoverIdx]);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  }
}

function strokePolyline(
  ctx: CanvasRenderingContext2D,
  view: ViewTransform,
  points: Vec2[],
  closed: boolean,
  style: { color: string; width: number }
): void {
  if (points.length < 2) return;
  ctx.strokeStyle = style.color;
  ctx.lineWidth = style.width;
  ctx.lineJoin = "round";
  ctx.beginPath();
  const p0 = imageToScreen(view, points[0]);
  ctx.moveTo(p0.x, p0.y);
  for (let i = 1; i < points.length; i++) {
    const p = imageToScreen(view, points[i]);
    ctx.lineTo(p.x, p.y);
  }
  if (closed) ctx.closePath();
  ctx.stroke();
}

function drawHandles(
  ctx: CanvasRenderingContext2D,
  view: ViewTransform,
  points: Vec2[],
  selected: number | null,
  color: string
): void {
  points.forEach((p, i) => {
    const sp = imageToScreen(view, p);
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, i === selected ? 7 : 4.5, 0, Math.PI * 2);
    ctx.fillStyle = i === selected ? "#ff5e57" : color;
    ctx.fill();
    ctx.strokeStyle = "#14161a";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  });
}

function drawStartFinish(
  ctx: CanvasRenderingContext2D,
  view: ViewTransform,
  s: SceneState,
  idx: number
): void {
  const n = s.centerline.length;
  const p = s.centerline[idx];
  const prev = s.centerline[(idx - 1 + n) % n];
  const next = s.centerline[(idx + 1) % n];
  let tx = next.x - prev.x;
  let ty = next.y - prev.y;
  const len = Math.hypot(tx, ty) || 1;
  tx /= len;
  ty /= len;
  const nx = ty; // left normal (y-down)
  const ny = -tx;
  const lw = s.leftWidth[idx] ?? 20;
  const rw = s.rightWidth[idx] ?? 20;

  const a = imageToScreen(view, { x: p.x + nx * lw, y: p.y + ny * lw });
  const b = imageToScreen(view, { x: p.x - nx * rw, y: p.y - ny * rw });
  ctx.lineCap = "butt";
  ctx.strokeStyle = "#000000";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.strokeStyle = "#ffffff";
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.setLineDash([]);

  // direction arrow
  const tip = imageToScreen(view, { x: p.x + tx * (lw + rw), y: p.y + ty * (lw + rw) });
  const base = imageToScreen(view, p);
  const ang = Math.atan2(tip.y - base.y, tip.x - base.x);
  ctx.strokeStyle = "#ff5e57";
  ctx.fillStyle = "#ff5e57";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(base.x, base.y);
  ctx.lineTo(tip.x, tip.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.lineTo(tip.x - 12 * Math.cos(ang - 0.5), tip.y - 12 * Math.sin(ang - 0.5));
  ctx.lineTo(tip.x - 12 * Math.cos(ang + 0.5), tip.y - 12 * Math.sin(ang + 0.5));
  ctx.closePath();
  ctx.fill();
}

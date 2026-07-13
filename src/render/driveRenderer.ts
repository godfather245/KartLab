import type { TrackAnalysis } from "../optimizer";
import type { KartState } from "../physics/types";
import { PHASE_COLORS } from "./trackRenderer";

/**
 * Drive-view rendering. Works directly in track meters with a fit-to-canvas
 * transform. The static track layer renders once to an offscreen canvas;
 * per-frame work is one blit plus the karts.
 */

export interface DriveView {
  scale: number;
  x: number;
  y: number;
}

export function fitTrack(analysis: TrackAnalysis, w: number, h: number): DriveView {
  const { track } = analysis;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (let i = 0; i < track.points.length; i++) {
    const margin = Math.max(track.leftW[i], track.rightW[i]) + 6;
    minX = Math.min(minX, track.points[i].x - margin);
    minY = Math.min(minY, track.points[i].y - margin);
    maxX = Math.max(maxX, track.points[i].x + margin);
    maxY = Math.max(maxY, track.points[i].y + margin);
  }
  const scale = Math.min(w / (maxX - minX), h / (maxY - minY));
  return {
    scale,
    x: (w - (minX + maxX) * scale) / 2,
    y: (h - (minY + maxY) * scale) / 2,
  };
}

export function renderStaticTrack(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  analysis: TrackAnalysis,
  view: DriveView,
  showLine: boolean
): void {
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  const { track, line, profile } = analysis;
  const n = track.points.length;
  const sx = (mx: number) => mx * view.scale + view.x;
  const sy = (my: number) => my * view.scale + view.y;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#161a15";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const left = track.points.map((p, i) => ({
    x: p.x + track.normals[i].x * track.leftW[i],
    y: p.y + track.normals[i].y * track.leftW[i],
  }));
  const right = track.points.map((p, i) => ({
    x: p.x - track.normals[i].x * track.rightW[i],
    y: p.y - track.normals[i].y * track.rightW[i],
  }));

  // grass apron
  ctx.fillStyle = "#24301f";
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const p = left[i % n];
    const ox = p.x + (p.x - track.points[i % n].x) * 1.2;
    const oy = p.y + (p.y - track.points[i % n].y) * 1.2;
    i === 0 ? ctx.moveTo(sx(ox), sy(oy)) : ctx.lineTo(sx(ox), sy(oy));
  }
  ctx.closePath();
  ctx.fill();

  // tarmac surface (left loop forward + right loop reversed, evenodd)
  ctx.fillStyle = "#2b2f36";
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const p = left[i % n];
    i === 0 ? ctx.moveTo(sx(p.x), sy(p.y)) : ctx.lineTo(sx(p.x), sy(p.y));
  }
  ctx.closePath();
  for (let i = n; i >= 0; i--) {
    const p = right[i % n];
    i === n ? ctx.moveTo(sx(p.x), sy(p.y)) : ctx.lineTo(sx(p.x), sy(p.y));
  }
  ctx.closePath();
  ctx.fill("evenodd");

  // edge lines
  ctx.strokeStyle = "#e8eaed";
  ctx.lineWidth = 1.5;
  for (const edge of [left, right]) {
    ctx.beginPath();
    for (let i = 0; i <= n; i++) {
      const p = edge[i % n];
      i === 0 ? ctx.moveTo(sx(p.x), sy(p.y)) : ctx.lineTo(sx(p.x), sy(p.y));
    }
    ctx.stroke();
  }

  // racing line, phase-colored
  if (showLine) {
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 2;
    let runStart = 0;
    for (let i = 1; i <= n; i++) {
      if (i === n || profile.phase[i] !== profile.phase[runStart]) {
        ctx.strokeStyle = PHASE_COLORS[profile.phase[runStart]];
        ctx.beginPath();
        ctx.moveTo(sx(line.points[runStart].x), sy(line.points[runStart].y));
        for (let j = runStart + 1; j <= i; j++) {
          ctx.lineTo(sx(line.points[j % n].x), sy(line.points[j % n].y));
        }
        ctx.stroke();
        runStart = i;
      }
    }
    ctx.globalAlpha = 1;
  }

  // start/finish line
  const p0 = track.points[0];
  const nrm = track.normals[0];
  const a = { x: p0.x + nrm.x * track.leftW[0], y: p0.y + nrm.y * track.leftW[0] };
  const b = { x: p0.x - nrm.x * track.rightW[0], y: p0.y - nrm.y * track.rightW[0] };
  ctx.strokeStyle = "#000";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(sx(a.x), sy(a.y));
  ctx.lineTo(sx(b.x), sy(b.y));
  ctx.stroke();
  ctx.strokeStyle = "#fff";
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(sx(a.x), sy(a.y));
  ctx.lineTo(sx(b.x), sy(b.y));
  ctx.stroke();
  ctx.setLineDash([]);
}

export function drawKart(
  ctx: CanvasRenderingContext2D,
  view: DriveView,
  state: KartState,
  color: string,
  offTrack: boolean
): void {
  const px = state.x * view.scale + view.x;
  const py = state.y * view.scale + view.y;
  // physical kart ≈ 1.9 × 1.35 m; draw ≥ a minimum screen size for visibility
  const len = Math.max(1.9 * view.scale, 12);
  const wid = Math.max(1.35 * view.scale, 8.5);

  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(state.yaw);
  ctx.globalAlpha = offTrack ? 0.75 : 1;
  ctx.fillStyle = color;
  ctx.strokeStyle = "#0d0f12";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(-len / 2, -wid / 2, len, wid, 2.5);
  ctx.fill();
  ctx.stroke();
  // nose marker
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(len / 2, 0);
  ctx.lineTo(len / 2 - 4.5, -wid / 4);
  ctx.lineTo(len / 2 - 4.5, wid / 4);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

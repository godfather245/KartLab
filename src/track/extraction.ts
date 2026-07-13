import { loadCv } from "./cvLoader";
import { nearestOnPolyline } from "./geometry";
import {
  polylineLength,
  resampleClosed,
  smoothClosed,
  smoothCyclicValues,
} from "./spline";
import type { Vec2 } from "./types";

export interface ExtractionParams {
  /** Gaussian blur kernel (odd; 1 = off) */
  blur: number;
  cannyLow: number;
  cannyHigh: number;
  /** dilation kernel (0 = off) — closes small gaps in edges */
  dilate: number;
  /** discard contours shorter than this (pixels) */
  minLength: number;
}

export const DEFAULT_EXTRACTION: ExtractionParams = {
  blur: 5,
  cannyLow: 60,
  cannyHigh: 140,
  dilate: 2,
  minLength: 200,
};

export interface ExtractedContour {
  points: Vec2[];
  length: number;
}

const MAX_CONTOURS = 12;

/**
 * Edge detection + contour extraction. Returns the longest contours,
 * sorted by perimeter descending, for the user to pick from.
 */
export async function extractContours(
  imageData: ImageData,
  params: ExtractionParams
): Promise<ExtractedContour[]> {
  const cv = await loadCv();
  const src = cv.matFromImageData(imageData);
  const gray = new cv.Mat();
  const edges = new cv.Mat();
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    const blur = Math.max(1, params.blur | 1); // force odd
    if (blur > 1) cv.GaussianBlur(gray, gray, new cv.Size(blur, blur), 0);
    cv.Canny(gray, edges, params.cannyLow, params.cannyHigh);
    if (params.dilate > 0) {
      const kernel = cv.getStructuringElement(
        cv.MORPH_ELLIPSE,
        new cv.Size(params.dilate + 1, params.dilate + 1)
      );
      cv.dilate(edges, edges, kernel);
      kernel.delete();
    }
    cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

    const result: ExtractedContour[] = [];
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const length = cv.arcLength(c, true);
      if (length >= params.minLength) {
        const data = c.data32S as Int32Array;
        const points: Vec2[] = [];
        for (let j = 0; j < data.length; j += 2) {
          points.push({ x: data[j], y: data[j + 1] });
        }
        if (points.length >= 3) result.push({ points, length });
      }
      c.delete();
    }
    result.sort((a, b) => b.length - a.length);
    return result.slice(0, MAX_CONTOURS);
  } finally {
    src.delete();
    gray.delete();
    edges.delete();
    contours.delete();
    hierarchy.delete();
  }
}

export interface CenterlineResult {
  /** centerline control points (pixels) */
  center: Vec2[];
  /** half-width at each control point (pixels) */
  halfWidth: number[];
}

/**
 * Build a centerline from two selected boundary contours (order-independent:
 * the longer one is treated as the outer boundary). For each sample along the
 * inner boundary, the midpoint to the nearest outer point becomes a centerline
 * control point and half the distance becomes the local track half-width.
 */
export function buildCenterline(a: Vec2[], b: Vec2[], numPoints = 48): CenterlineResult {
  const aLonger = polylineLength(a, true) >= polylineLength(b, true);
  const outer = aLonger ? a : b;
  const inner = aLonger ? b : a;

  const innerR = resampleClosed(inner, numPoints);
  const outerR = resampleClosed(outer, Math.max(numPoints * 4, 200));

  const center: Vec2[] = [];
  const halfWidth: number[] = [];
  for (const p of innerR) {
    const hit = nearestOnPolyline(p, outerR, true);
    center.push({ x: (p.x + hit.point.x) / 2, y: (p.y + hit.point.y) / 2 });
    halfWidth.push(hit.dist / 2);
  }
  return {
    center: smoothClosed(center, 2),
    halfWidth: smoothCyclicValues(halfWidth, 2),
  };
}

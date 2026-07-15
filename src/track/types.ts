/**
 * The Track Model — KartLab's core data model.
 *
 * Every downstream module (physics, optimizer, coaching, telemetry, ai)
 * consumes this. It is the shareable track file format, serialized as JSON.
 *
 * Conventions:
 * - Units are meters. Coordinates use the source image's frame: origin at the
 *   image top-left, x to the right, y DOWN (screen convention).
 * - `centerline` is an ordered, closed loop of control points for a
 *   Catmull-Rom spline. The point order IS the direction of travel.
 * - Widths are measured perpendicular from the centerline: `leftWidth` toward
 *   the driver's left in the direction of travel, `rightWidth` toward the
 *   driver's right. left/right boundary = centerline ± width along the normal.
 * - `startFinishIndex` is the index of the centerline control point where the
 *   start/finish line crosses the track.
 */

export interface Vec2 {
  x: number;
  y: number;
}

export type SurfaceType = "tarmac" | "kerb" | "grass" | "gravel";

export const SURFACE_TYPES: SurfaceType[] = ["tarmac", "kerb", "grass", "gravel"];

export interface CenterlinePoint {
  /** meters, image frame (x right, y down) */
  x: number;
  y: number;
  /** meters from centerline to the left track edge (driver's left) */
  leftWidth: number;
  /** meters from centerline to the right track edge (driver's right) */
  rightWidth: number;
  /** surface of the segment starting at this point */
  surface: SurfaceType;
  /**
   * optional elevation, meters above the track datum. Cosmetic for the 3D
   * view in v1 (physics stays 2D); real DEM import arrives in Phase 6.
   */
  elevation?: number;
}

export interface TrackModel {
  formatVersion: 1;
  name: string;
  /** ISO 8601 timestamp */
  createdAt: string;
  units: "meters";
  /** circuits are closed loops in v1 */
  closed: true;
  /** informational; the centerline point order is authoritative */
  direction: "cw" | "ccw";
  /** index into `centerline` where the lap starts/ends */
  startFinishIndex: number;
  scale: {
    metersPerPixel: number;
    /** false when the user skipped calibration (coords are raw pixels) */
    calibrated: boolean;
  };
  /** source image size in pixels, if the track came from an image */
  image?: { width: number; height: number };
  centerline: CenterlinePoint[];
}

export const TRACK_FORMAT_VERSION = 1 as const;

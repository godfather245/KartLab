import {
  SURFACE_TYPES,
  TRACK_FORMAT_VERSION,
  type CenterlinePoint,
  type SurfaceType,
  type TrackModel,
} from "./types";

export function serializeTrack(model: TrackModel): string {
  return JSON.stringify(model, null, 2);
}

/** Parse and validate a track JSON string. Throws Error with a clear message. */
export function parseTrack(json: string): TrackModel {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error("Not valid JSON");
  }
  if (typeof raw !== "object" || raw === null) throw new Error("Track file must be a JSON object");
  const obj = raw as Record<string, unknown>;

  if (obj.formatVersion !== TRACK_FORMAT_VERSION) {
    throw new Error(`Unsupported formatVersion: ${String(obj.formatVersion)} (expected ${TRACK_FORMAT_VERSION})`);
  }
  if (!Array.isArray(obj.centerline) || obj.centerline.length < 3) {
    throw new Error("centerline must be an array of at least 3 points");
  }

  const scale = obj.scale as Record<string, unknown> | undefined;
  const metersPerPixel = typeof scale?.metersPerPixel === "number" ? scale.metersPerPixel : NaN;
  if (!Number.isFinite(metersPerPixel) || metersPerPixel <= 0) {
    throw new Error("scale.metersPerPixel must be a positive number");
  }

  const centerline: CenterlinePoint[] = obj.centerline.map((p, i) => {
    const pt = p as Record<string, unknown>;
    const x = pt.x;
    const y = pt.y;
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error(`centerline[${i}]: x and y must be finite numbers`);
    }
    const leftWidth = typeof pt.leftWidth === "number" && pt.leftWidth > 0 ? pt.leftWidth : NaN;
    const rightWidth = typeof pt.rightWidth === "number" && pt.rightWidth > 0 ? pt.rightWidth : NaN;
    if (!Number.isFinite(leftWidth) || !Number.isFinite(rightWidth)) {
      throw new Error(`centerline[${i}]: leftWidth and rightWidth must be positive numbers`);
    }
    const surface: SurfaceType = SURFACE_TYPES.includes(pt.surface as SurfaceType)
      ? (pt.surface as SurfaceType)
      : "tarmac";
    const out: CenterlinePoint = { x, y, leftWidth, rightWidth, surface };
    if (typeof pt.elevation === "number" && Number.isFinite(pt.elevation)) {
      out.elevation = pt.elevation;
    }
    return out;
  });

  const startFinishIndex =
    typeof obj.startFinishIndex === "number" &&
    Number.isInteger(obj.startFinishIndex) &&
    obj.startFinishIndex >= 0 &&
    obj.startFinishIndex < centerline.length
      ? obj.startFinishIndex
      : 0;

  const image = obj.image as Record<string, unknown> | undefined;

  return {
    formatVersion: TRACK_FORMAT_VERSION,
    name: typeof obj.name === "string" && obj.name.trim() !== "" ? obj.name : "Untitled Track",
    createdAt: typeof obj.createdAt === "string" ? obj.createdAt : new Date().toISOString(),
    units: "meters",
    closed: true,
    direction: obj.direction === "ccw" ? "ccw" : "cw",
    startFinishIndex,
    scale: { metersPerPixel, calibrated: scale?.calibrated === true },
    image:
      typeof image?.width === "number" && typeof image?.height === "number"
        ? { width: image.width, height: image.height }
        : undefined,
    centerline,
  };
}

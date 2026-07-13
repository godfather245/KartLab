import { describe, expect, it } from "vitest";
import { closestPointOnSegment, nearestOnPolyline, nearestVertex } from "../src/track/geometry";
import type { Vec2 } from "../src/track/types";

const square: Vec2[] = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

describe("closestPointOnSegment", () => {
  it("clamps to segment endpoints", () => {
    const { point, t } = closestPointOnSegment({ x: -5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 });
    expect(point).toEqual({ x: 0, y: 0 });
    expect(t).toBe(0);
  });

  it("projects onto the segment interior", () => {
    const { point } = closestPointOnSegment({ x: 4, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 });
    expect(point.x).toBeCloseTo(4);
    expect(point.y).toBeCloseTo(0);
  });
});

describe("nearestOnPolyline", () => {
  it("finds the nearest point including the closing edge", () => {
    // point just left of the closing edge (from {0,10} back to {0,0})
    const hit = nearestOnPolyline({ x: -2, y: 5 }, square, true);
    expect(hit.point.x).toBeCloseTo(0);
    expect(hit.point.y).toBeCloseTo(5);
    expect(hit.dist).toBeCloseTo(2);
    expect(hit.segIndex).toBe(3);
  });

  it("ignores the closing edge when open", () => {
    const hit = nearestOnPolyline({ x: -2, y: 5 }, square, false);
    expect(hit.segIndex).not.toBe(3);
    expect(hit.dist).toBeGreaterThan(2);
  });
});

describe("nearestVertex", () => {
  it("returns the closest vertex index", () => {
    expect(nearestVertex({ x: 9, y: 1 }, square)).toBe(1);
  });

  it("returns null beyond maxDist", () => {
    expect(nearestVertex({ x: 50, y: 50 }, square, 5)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import {
  catmullRomClosed,
  leftNormalsClosed,
  polylineLength,
  resampleClosed,
  signedArea,
  smoothClosed,
} from "../src/track/spline";
import type { Vec2 } from "../src/track/types";

const square: Vec2[] = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

describe("catmullRomClosed", () => {
  it("interpolates its control points", () => {
    const s = 8;
    const out = catmullRomClosed(square, s);
    expect(out).toHaveLength(square.length * s);
    square.forEach((p, i) => {
      expect(out[i * s].x).toBeCloseTo(p.x, 8);
      expect(out[i * s].y).toBeCloseTo(p.y, 8);
    });
  });

  it("returns input unchanged for degenerate control sets", () => {
    const two: Vec2[] = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
    expect(catmullRomClosed(two, 8)).toEqual(two);
  });
});

describe("polylineLength", () => {
  it("includes the closing edge when closed", () => {
    expect(polylineLength(square, true)).toBeCloseTo(40);
    expect(polylineLength(square, false)).toBeCloseTo(30);
  });
});

describe("resampleClosed", () => {
  it("produces n evenly spaced points on the loop", () => {
    const n = 20;
    const out = resampleClosed(square, n);
    expect(out).toHaveLength(n);
    const step = 40 / n;
    for (let i = 0; i < n; i++) {
      const a = out[i];
      const b = out[(i + 1) % n];
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(step, 5);
    }
  });

  it("starts at the first input point", () => {
    const out = resampleClosed(square, 8);
    expect(out[0]).toEqual({ x: 0, y: 0 });
  });
});

describe("signedArea", () => {
  it("is positive for screen-clockwise loops (y down)", () => {
    // square is ordered x+, y+ … which with y-down renders clockwise
    expect(signedArea(square)).toBeGreaterThan(0);
    expect(signedArea([...square].reverse())).toBeLessThan(0);
  });
});

describe("smoothClosed", () => {
  it("pulls points toward their neighbors and preserves count", () => {
    const spiky: Vec2[] = [
      { x: 0, y: 0 },
      { x: 5, y: 100 },
      { x: 10, y: 0 },
      { x: 5, y: -100 },
    ];
    const out = smoothClosed(spiky, 1);
    expect(out).toHaveLength(4);
    expect(Math.abs(out[1].y)).toBeLessThan(100);
  });
});

describe("leftNormalsClosed", () => {
  it("returns unit normals pointing left of travel (y-down)", () => {
    // traveling +x along the bottom edge of the square: left is -y (up on screen)
    const dense = resampleClosed(square, 40);
    const normals = leftNormalsClosed(dense);
    expect(normals).toHaveLength(40);
    for (const n of normals) {
      expect(Math.hypot(n.x, n.y)).toBeCloseTo(1, 6);
    }
    // dense[1] travels along +x (top edge, y=0): left normal should point -y
    expect(normals[1].y).toBeLessThan(0);
  });
});

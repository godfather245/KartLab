import { describe, expect, it } from "vitest";
import {
  analyzeTrack,
  curvatureClosed,
  DEFAULT_KART,
  solveSpeedProfile,
} from "../src/optimizer";
import type { CenterlinePoint, TrackModel } from "../src/track/types";

/**
 * Stadium test track: two 60m straights joined by 20m-radius 180° turns,
 * 4m of track each side of the centerline. Length = 120 + 2π·20 ≈ 245.7m.
 */
export function stadiumTrack(): TrackModel {
  const pts: CenterlinePoint[] = [];
  const add = (x: number, y: number) =>
    pts.push({ x, y, leftWidth: 4, rightWidth: 4, surface: "tarmac" });
  for (let x = 0; x < 60; x += 10) add(x, 20); // straight at y=+20
  for (let a = 90; a > -90; a -= 22.5) {
    add(60 + 20 * Math.cos((a * Math.PI) / 180), 20 * Math.sin((a * Math.PI) / 180));
  }
  for (let x = 60; x > 0; x -= 10) add(x, -20); // straight back at y=-20
  for (let a = 270; a > 90; a -= 22.5) {
    add(20 * Math.cos((a * Math.PI) / 180), 20 * Math.sin((a * Math.PI) / 180));
  }
  return {
    formatVersion: 1,
    name: "Stadium",
    createdAt: "2026-07-13T00:00:00.000Z",
    units: "meters",
    closed: true,
    direction: "cw",
    startFinishIndex: 0,
    scale: { metersPerPixel: 1, calibrated: true },
    centerline: pts,
  };
}

describe("curvatureClosed", () => {
  it("recovers 1/R on a circle", () => {
    const R = 20;
    const pts = Array.from({ length: 72 }, (_, i) => {
      const a = (i / 72) * Math.PI * 2;
      return { x: R * Math.cos(a), y: R * Math.sin(a) };
    });
    const k = curvatureClosed(pts);
    for (const ki of k) expect(Math.abs(Math.abs(ki) - 1 / R)).toBeLessThan(0.002);
  });

  it("is zero on a straight-dominated polygon edge midpoints", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    const k = curvatureClosed(pts);
    expect(Math.abs(k[1])).toBeLessThan(1e-9); // collinear point
  });
});

describe("solveSpeedProfile", () => {
  it("holds the cornering limit on a constant-radius circle", () => {
    const R = 20;
    const n = 100;
    const length = 2 * Math.PI * R;
    const line = {
      curvature: new Array(n).fill(1 / R),
      s: Array.from({ length: n }, (_, i) => (i / n) * length),
      length,
    };
    const p = solveSpeedProfile(line, DEFAULT_KART);
    const vExpect = Math.min(
      DEFAULT_KART.topSpeedMs,
      Math.sqrt(DEFAULT_KART.mu * 9.81 * R)
    );
    for (const v of p.v) expect(Math.abs(v - vExpect)).toBeLessThan(0.05);
    expect(p.lapTime).toBeCloseTo(length / vExpect, 1);
  });
});

describe("analyzeTrack on the stadium", () => {
  const analysis = analyzeTrack(stadiumTrack());
  const { line, profile, corners, track } = analysis;

  it("keeps the racing line inside the track", () => {
    for (let i = 0; i < line.offsets.length; i++) {
      expect(line.offsets[i]).toBeLessThanOrEqual(track.leftW[i] - 0.75);
      expect(line.offsets[i]).toBeGreaterThanOrEqual(-(track.rightW[i] - 0.75));
    }
  });

  it("produces a smooth line (no notches from an unstable solve)", () => {
    const n = line.offsets.length;
    for (let i = 0; i < n; i++) {
      const jump = Math.abs(line.offsets[(i + 1) % n] - line.offsets[i]);
      expect(jump).toBeLessThan(1.5);
    }
    // a wiggly line is longer; the true line can never exceed the outer edge
    // (whichever side that is for this track's driving direction)
    const edgeLen = (sign: 1 | -1) => {
      const edge = track.points.map((p, i) => ({
        x: p.x + sign * track.normals[i].x * (sign > 0 ? track.leftW[i] : track.rightW[i]),
        y: p.y + sign * track.normals[i].y * (sign > 0 ? track.leftW[i] : track.rightW[i]),
      }));
      let len = 0;
      for (let i = 0; i < n; i++) {
        const b = edge[(i + 1) % n];
        len += Math.hypot(b.x - edge[i].x, b.y - edge[i].y);
      }
      return len;
    };
    expect(line.length).toBeLessThan(Math.max(edgeLen(1), edgeLen(-1)));
  });

  it("uses the track width to open the corners", () => {
    const maxLineK = Math.max(...line.curvature.map(Math.abs));
    const maxCenterK = Math.max(...curvatureClosed(track.points).map(Math.abs));
    expect(maxLineK).toBeLessThan(maxCenterK);
    expect(Math.max(...line.offsets.map(Math.abs))).toBeGreaterThan(1); // actually moved
  });

  it("produces a physically plausible speed profile", () => {
    for (const v of profile.v) {
      expect(v).toBeGreaterThan(3);
      expect(v).toBeLessThanOrEqual(DEFAULT_KART.topSpeedMs + 1e-6);
    }
    expect(profile.lapTime).toBeGreaterThan(8);
    expect(profile.lapTime).toBeLessThan(30);
    expect(profile.phase).toContain("brake");
    expect(profile.phase).toContain("throttle");
    expect(profile.phase).toContain("corner");
  });

  it("detects exactly the two 180° corners with sensible data", () => {
    expect(corners).toHaveLength(2);
    for (const c of corners) {
      expect(c.minRadius).toBeGreaterThan(15);
      expect(c.minRadius).toBeLessThan(45);
      expect(c.apexSpeed).toBeLessThan(c.entrySpeed + 1);
      expect(c.apexSpeed).toBeGreaterThan(10);
      expect(c.brakingDistance).not.toBeNull();
      expect(c.brakingDistance!).toBeGreaterThan(3);
      expect(c.lengthM).toBeGreaterThan(30);
    }
    expect(corners[0].number).toBe(1);
    expect(corners[1].number).toBe(2);
  });
});

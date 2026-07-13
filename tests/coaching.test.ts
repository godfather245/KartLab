import { describe, expect, it } from "vitest";
import { compareLaps, demoDrivenLap } from "../src/coaching";
import { analyzeTrack } from "../src/optimizer";
import { stadiumTrack } from "./optimizer.test";

describe("coaching pipeline on the stadium track", () => {
  const { line, profile, corners, kart } = analyzeTrack(stadiumTrack());
  const driven = demoDrivenLap(line, corners, kart, 42);
  const report = compareLaps(line, corners, profile, driven);

  it("demo lap is slower than optimal everywhere it matters", () => {
    expect(driven.lapTime).toBeGreaterThan(profile.lapTime);
    const slower = driven.v.filter((v, i) => v <= profile.v[i] + 1e-6).length;
    expect(slower / driven.v.length).toBeGreaterThan(0.9);
  });

  it("is deterministic for a given seed", () => {
    const again = demoDrivenLap(line, corners, kart, 42);
    expect(again.lapTime).toBe(driven.lapTime);
  });

  it("reports positive total time loss matching lap times", () => {
    expect(report.totalTimeLoss).toBeGreaterThan(0.1);
    expect(report.totalTimeLoss).toBeCloseTo(driven.lapTime - profile.lapTime, 6);
  });

  it("produces per-corner messages with time costs", () => {
    expect(report.messages.length).toBeGreaterThan(0);
    expect(report.messages.length).toBeLessThanOrEqual(5);
    for (const msg of report.messages) {
      expect(msg.timeCost).toBeGreaterThan(0);
      expect(msg.text).toMatch(/T\d/);
      expect([1, 2]).toContain(msg.corner);
    }
    // sorted by cost descending
    const costs = report.messages.map((msg) => msg.timeCost);
    expect([...costs].sort((a, b) => b - a)).toEqual(costs);
  });
});

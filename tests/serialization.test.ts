import { describe, expect, it } from "vitest";
import { parseTrack, serializeTrack } from "../src/track/serialization";
import type { TrackModel } from "../src/track/types";

function sampleTrack(): TrackModel {
  return {
    formatVersion: 1,
    name: "Test Circuit",
    createdAt: "2026-07-13T00:00:00.000Z",
    units: "meters",
    closed: true,
    direction: "cw",
    startFinishIndex: 1,
    scale: { metersPerPixel: 0.25, calibrated: true },
    image: { width: 1200, height: 800 },
    centerline: [
      { x: 10, y: 10, leftWidth: 4, rightWidth: 4, surface: "tarmac" },
      { x: 50, y: 10, leftWidth: 4, rightWidth: 5, surface: "tarmac" },
      { x: 50, y: 40, leftWidth: 3.5, rightWidth: 4, surface: "kerb" },
      { x: 10, y: 40, leftWidth: 4, rightWidth: 4, surface: "tarmac" },
    ],
  };
}

describe("serializeTrack / parseTrack", () => {
  it("round-trips a track model", () => {
    const model = sampleTrack();
    expect(parseTrack(serializeTrack(model))).toEqual(model);
  });

  it("rejects non-JSON", () => {
    expect(() => parseTrack("not json {")).toThrow(/valid JSON/i);
  });

  it("rejects unsupported format versions", () => {
    const bad = { ...sampleTrack(), formatVersion: 99 };
    expect(() => parseTrack(JSON.stringify(bad))).toThrow(/formatVersion/);
  });

  it("rejects short centerlines", () => {
    const bad = { ...sampleTrack(), centerline: sampleTrack().centerline.slice(0, 2) };
    expect(() => parseTrack(JSON.stringify(bad))).toThrow(/at least 3/);
  });

  it("rejects missing or non-positive scale", () => {
    const bad = { ...sampleTrack(), scale: { metersPerPixel: 0, calibrated: true } };
    expect(() => parseTrack(JSON.stringify(bad))).toThrow(/metersPerPixel/);
  });

  it("rejects points with bad widths", () => {
    const model = sampleTrack();
    (model.centerline[2] as { leftWidth: number }).leftWidth = -1;
    expect(() => parseTrack(JSON.stringify(model))).toThrow(/centerline\[2\]/);
  });

  it("defaults unknown surfaces to tarmac and clamps bad start index", () => {
    const raw = JSON.parse(serializeTrack(sampleTrack()));
    raw.centerline[0].surface = "lava";
    raw.startFinishIndex = 999;
    const parsed = parseTrack(JSON.stringify(raw));
    expect(parsed.centerline[0].surface).toBe("tarmac");
    expect(parsed.startFinishIndex).toBe(0);
  });
});

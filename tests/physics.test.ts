import { describe, expect, it } from "vitest";
import { createAiDriver } from "../src/ai";
import { analyzeTrack } from "../src/optimizer";
import {
  ENGINE_CLASSES,
  PHYSICS_DT,
  Simulation,
  TARMAC,
  autoShift,
  createKartState,
  defaultKart,
  parseKart,
  rpmAtSpeed,
  serializeKart,
  stepKart,
  torqueAt,
} from "../src/physics";
import { stadiumTrack } from "./optimizer.test";

describe("engine model", () => {
  it("interpolates torque and cuts at the rev limiter", () => {
    const ka = ENGINE_CLASSES.ka100;
    expect(torqueAt(ka, 9500)).toBeCloseTo(12.3);
    expect(torqueAt(ka, 10250)).toBeGreaterThan(12.0);
    expect(torqueAt(ka, 10250)).toBeLessThan(12.3);
    expect(torqueAt(ka, 16500)).toBe(0);
  });

  it("computes rpm from speed and gearing", () => {
    const spec = defaultKart("ka100");
    // 76/10 → ratio 7.6; at 25 m/s: 25/0.139*7.6 rad/s → rpm
    const expected = ((25 / spec.wheelRadius) * 7.6 * 60) / (2 * Math.PI);
    expect(rpmAtSpeed(spec, 0, 25)).toBeCloseTo(expected, 0);
  });

  it("shifter kart upshifts as speed rises", () => {
    const kz = defaultKart("kz125");
    expect(autoShift(kz, 5)).toBe(0);
    expect(autoShift(kz, 35)).toBeGreaterThan(3);
  });
});

describe("kart dynamics", () => {
  const spec = defaultKart("ka100");

  function drive(seconds: number, inputs: { throttle: number; brake: number; steer: number }) {
    let s = createKartState(0, 0, 0);
    for (let i = 0; i < seconds / PHYSICS_DT; i++) {
      s = stepKart(s, spec, inputs, TARMAC, PHYSICS_DT);
    }
    return s;
  }

  it("accelerates to believable KA100 speeds", () => {
    // ~18hp pushing 165kg: 0-60 km/h in ~4s, gearing-limited top ~107 km/h
    const after4 = drive(4, { throttle: 1, brake: 0, steer: 0 });
    expect(after4.vx).toBeGreaterThan(10);
    const after15 = drive(15, { throttle: 1, brake: 0, steer: 0 });
    expect(after15.vx).toBeGreaterThan(24); // ~87+ km/h
    expect(after15.vx).toBeLessThan(34); // < ~120 km/h, gearing-limited
    expect(after15.y).toBeCloseTo(0, 1); // tracks straight
  });

  it("brakes to a stop and never reverses", () => {
    let s = drive(8, { throttle: 1, brake: 0, steer: 0 });
    for (let i = 0; i < 6 / PHYSICS_DT; i++) {
      s = stepKart(s, spec, { throttle: 0, brake: 1, steer: 0 }, TARMAC, PHYSICS_DT);
    }
    expect(s.vx).toBe(0);
  });

  it("turns the direction it steers and reaches a stable yaw rate", () => {
    let s = drive(5, { throttle: 1, brake: 0, steer: 0 });
    const rates: number[] = [];
    for (let i = 0; i < 3 / PHYSICS_DT; i++) {
      s = stepKart(s, spec, { throttle: 0.35, brake: 0, steer: 0.1 }, TARMAC, PHYSICS_DT);
      rates.push(s.yawRate);
    }
    expect(s.yawRate).toBeGreaterThan(0.05); // +steer → +yaw (right/clockwise)
    const tail = rates.slice(-60);
    const spread = Math.max(...tail) - Math.min(...tail);
    expect(spread).toBeLessThan(0.2); // settled, not oscillating
    expect(Number.isFinite(s.vy)).toBe(true);
  });

  it("locked-axle scrub resists rotation more with less steering", () => {
    const base = createKartState(0, 0, 0);
    let free = { ...base, vx: 15, yawRate: 0.8 };
    let jacked = { ...base, vx: 15, yawRate: 0.8 };
    for (let i = 0; i < 30; i++) {
      free = stepKart(free, spec, { throttle: 0.3, brake: 0, steer: 0 }, TARMAC, PHYSICS_DT);
      jacked = stepKart(jacked, spec, { throttle: 0.3, brake: 0, steer: 0.4 }, TARMAC, PHYSICS_DT);
    }
    // with no steering the axle scrub kills the rotation faster than when
    // steering (weight jacking frees the inside rear)
    expect(free.yawRate).toBeLessThan(jacked.yawRate);
  });

  it("is deterministic", () => {
    const run = () => {
      let s = createKartState(0, 0, 0);
      for (let i = 0; i < 1000; i++) {
        s = stepKart(
          s,
          spec,
          { throttle: 0.8, brake: i > 600 ? 0.5 : 0, steer: Math.sin(i / 60) * 0.2 },
          TARMAC,
          PHYSICS_DT
        );
      }
      return s;
    };
    expect(run()).toEqual(run());
  });
});

describe("kart presets", () => {
  it("round-trips through JSON", () => {
    const spec = { ...defaultKart("rotaxMax"), massKg: 172, mu: 1.5, rearSprocket: 68 };
    const parsed = parseKart(serializeKart(spec));
    expect(parsed.massKg).toBe(172);
    expect(parsed.mu).toBe(1.5);
    expect(parsed.rearSprocket).toBe(68);
  });

  it("rejects foreign JSON and clamps silly values", () => {
    expect(() => parseKart('{"a":1}')).toThrow(/kart preset/);
    const doctored = JSON.parse(serializeKart(defaultKart("ka100")));
    doctored.massKg = 9999;
    const parsed = parseKart(JSON.stringify(doctored));
    expect(parsed.massKg).toBe(defaultKart("ka100").massKg);
  });
});

describe("AI driver on the stadium track", () => {
  it("laps at believable speed without leaving the track much", () => {
    const analysis = analyzeTrack(stadiumTrack());
    const sim = new Simulation(analysis);
    const spec = defaultKart("ka100");
    const ai = createAiDriver(analysis.line, analysis.profile, spec);
    const kart = sim.addKart("ai", spec, ai, 0);

    let offTrackSteps = 0;
    let steps = 0;
    const maxSteps = 90 / PHYSICS_DT;
    while (kart.lapCount < 2 && steps < maxSteps) {
      sim.step();
      if (kart.offTrack) offTrackSteps++;
      steps++;
    }

    expect(kart.lapCount).toBeGreaterThanOrEqual(2);
    // flying lap should be within striking distance of the ideal profile
    expect(kart.bestLap).not.toBeNull();
    expect(kart.bestLap!).toBeGreaterThan(analysis.profile.lapTime * 0.9);
    expect(kart.bestLap!).toBeLessThan(analysis.profile.lapTime * 1.6);
    expect(offTrackSteps / steps).toBeLessThan(0.08);
  });

  it("doesn't count a lap unless the kart actually went around (cut guard)", () => {
    const analysis = analyzeTrack(stadiumTrack());
    const sim = new Simulation(analysis);
    const kart = sim.addKart("p", defaultKart("ka100"), null, 0);
    const n = analysis.line.points.length;
    const place = (idx: number) => {
      kart.state.x = analysis.line.points[idx].x;
      kart.state.y = analysis.line.points[idx].y;
      kart.nearestIdx = idx;
    };

    // opening crossing arms the timer but scores nothing
    place(n - 2);
    sim.step();
    place(2);
    sim.step();
    expect(kart.lapStartTime).not.toBeNull();
    expect(kart.lapCount).toBe(0);

    // dart back across the line without going around → still no lap
    place(n - 2);
    sim.step();
    place(2);
    sim.step();
    expect(kart.lapCount).toBe(0);

    // go around properly → the lap counts
    for (let i = 8; i < n; i += 6) {
      place(i);
      sim.step();
    }
    place(2);
    sim.step();
    expect(kart.lapCount).toBe(1);
  });

  it("simulation is deterministic end-to-end", () => {
    const run = () => {
      const analysis = analyzeTrack(stadiumTrack());
      const sim = new Simulation(analysis);
      const spec = defaultKart("x30");
      sim.addKart("ai", spec, createAiDriver(analysis.line, analysis.profile, spec), 0);
      for (let i = 0; i < 2000; i++) sim.step();
      return sim.karts[0].state;
    };
    expect(run()).toEqual(run());
  });
});

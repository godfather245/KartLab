import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { analyzeTrack } from "../src/optimizer";
import { Simulation, defaultKart } from "../src/physics";
import { CameraRig } from "../src/render3d/cameras";
import { buildKartVisual } from "../src/render3d/kartModel";
import { buildTrackScene } from "../src/render3d/trackMesh";
import { stadiumTrack } from "./optimizer.test";

// node has no DOM: canvas-backed textures (checker strip, corner boards,
// blob shadows) are skipped by the builders; geometry must still be complete

const model = stadiumTrack();
const analysis = analyzeTrack(model);
const n = analysis.track.points.length;

describe("buildTrackScene", () => {
  const scene = buildTrackScene(analysis, model);

  it("builds a closed road strip over every sample", () => {
    const road = scene.group.getObjectByName("road") as THREE.Mesh;
    expect(road).toBeTruthy();
    const geo = road.geometry as THREE.BufferGeometry;
    expect(geo.getAttribute("position").count).toBe((n + 1) * 2);
    expect(geo.getIndex()!.count).toBe(n * 6);
    // closed: first and last strip vertices coincide
    const pos = geo.getAttribute("position");
    expect(pos.getX(0)).toBeCloseTo(pos.getX(n * 2), 5);
    expect(pos.getZ(1)).toBeCloseTo(pos.getZ(n * 2 + 1), 5);
  });

  it("keeps the road at elevation 0 for a flat model", () => {
    expect(scene.elevation.every((e) => e === 0)).toBe(true);
  });

  it("places barrier instances along both edges", () => {
    const red = scene.group.getObjectByName("barriers-0") as THREE.InstancedMesh;
    const white = scene.group.getObjectByName("barriers-1") as THREE.InstancedMesh;
    expect(red.count + white.count).toBeGreaterThan(50);
  });

  it("toggles the racing-line ribbon", () => {
    const ribbon = scene.group.getObjectByName("racing-line")!;
    expect(ribbon.visible).toBe(true);
    scene.setLineVisible(false);
    expect(ribbon.visible).toBe(false);
    scene.setLineVisible(true);
  });

  it("uses per-point elevation when present", () => {
    const hilly = structuredClone(model);
    hilly.centerline.forEach((p, i) => (p.elevation = Math.sin(i / 4) * 2));
    const hillyScene = buildTrackScene(analyzeTrack(hilly), hilly);
    expect(Math.max(...hillyScene.elevation)).toBeGreaterThan(0.5);
    expect(Math.min(...hillyScene.elevation)).toBeLessThan(-0.5);
    hillyScene.dispose();
  });
});

describe("buildKartVisual", () => {
  it("has four spinning wheels and steering front pivots", () => {
    const vis = buildKartVisual("#e10600");
    const sim = new Simulation(analysis);
    const kart = sim.addKart("player", defaultKart("ka100"), null, 0);
    kart.state.vx = 10;
    kart.inputs.steer = 0.3;

    const pivots: THREE.Group[] = [];
    vis.group.traverse((o) => {
      if (o instanceof THREE.Group && o.children.some((c) => (c as THREE.Mesh).isMesh)) {
        pivots.push(o);
      }
    });
    vis.update(kart, 1 / 60);
    // front pivots steer with the input
    const steered = pivots.filter((p) => Math.abs(p.rotation.y + 0.3) < 1e-6);
    expect(steered.length).toBe(2);
    vis.dispose();
  });
});

describe("CameraRig", () => {
  it("chase camera sits behind the kart and widens FOV with speed", () => {
    const scene = buildTrackScene(analysis, model);
    const rig = new CameraRig(analysis, scene.elevation, 16 / 9);
    const pos = new THREE.Vector3(10, 0, 20);
    const yaw = 0.3;
    for (let i = 0; i < 120; i++) rig.update("chase", pos, yaw, 25, 1 / 60);
    const forward = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
    const rel = rig.camera.position.clone().sub(pos);
    expect(rel.dot(forward)).toBeLessThan(0); // behind
    expect(rig.camera.position.y).toBeGreaterThan(1); // above
    expect(rig.camera.fov).toBeGreaterThan(66); // sped-up FOV
    scene.dispose();
  });

  it("tv camera picks an elevated trackside point", () => {
    const scene = buildTrackScene(analysis, model);
    const rig = new CameraRig(analysis, scene.elevation, 16 / 9);
    rig.update("tv", new THREE.Vector3(0, 0, 20), 0, 15, 1 / 60);
    expect(rig.camera.position.y).toBeGreaterThan(5);
    scene.dispose();
  });
});

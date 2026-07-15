import * as THREE from "three";
import type { TrackAnalysis } from "../optimizer";
import type { SimKart } from "../physics";
import type { TrackModel } from "../track/types";
import { CameraRig, type CameraMode } from "./cameras";
import { buildKartVisual, type KartVisual } from "./kartModel";
import { buildTrackScene, type TrackScene } from "./trackMesh";

export type { CameraMode } from "./cameras";
export { CAMERA_MODES } from "./cameras";

const SKY = new THREE.Color("#9cc3e2");

/**
 * The 3D drive renderer: owns the WebGL context, scene graph, lighting and
 * camera rig. Purely a view over the deterministic 2D sim — it reads
 * KartState (x, y-down, yaw) each frame and never writes back.
 */
export class Drive3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private rig: CameraRig;
  private trackScene: TrackScene;
  private kartVisuals = new Map<string, KartVisual>();
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, analysis: TrackAnalysis, model: TrackModel) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene.background = SKY;
    this.scene.fog = new THREE.Fog(SKY, 140, 620);

    const hemi = new THREE.HemisphereLight("#cfe3f5", "#3e5230", 0.95);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight("#fff3dd", 1.5);
    sun.position.set(0.6, 1, 0.35).multiplyScalar(200);
    this.scene.add(sun);

    this.trackScene = buildTrackScene(analysis, model);
    this.scene.add(this.trackScene.group);
    this.rig = new CameraRig(analysis, this.trackScene.elevation, 16 / 9);
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false);
    this.rig.setAspect(width / Math.max(1, height));
  }

  setLineVisible(visible: boolean): void {
    this.trackScene.setLineVisible(visible);
  }

  private visualFor(kart: SimKart): KartVisual {
    let vis = this.kartVisuals.get(kart.id);
    if (!vis) {
      vis = buildKartVisual(kart.id === "player" ? "#e10600" : "#2f7bd9");
      this.kartVisuals.set(kart.id, vis);
      this.scene.add(vis.group);
    }
    return vis;
  }

  update(karts: SimKart[], playerId: string, mode: CameraMode, dt: number): void {
    if (this.disposed) return;
    const elev = this.trackScene.elevation;
    let player: SimKart | null = null;
    for (const kart of karts) {
      const vis = this.visualFor(kart);
      const y = elev[kart.nearestIdx] ?? 0;
      vis.group.position.set(kart.state.x, y, kart.state.y);
      vis.group.rotation.y = -kart.state.yaw;
      vis.update(kart, dt);
      if (kart.id === playerId) player = kart;
    }
    const focus = player ?? karts[0];
    if (focus) {
      const y = elev[focus.nearestIdx] ?? 0;
      this.rig.update(
        mode,
        new THREE.Vector3(focus.state.x, y, focus.state.y),
        focus.state.yaw,
        focus.state.vx,
        dt
      );
    }
    this.renderer.render(this.scene, this.rig.camera);
  }

  dispose(): void {
    this.disposed = true;
    for (const vis of this.kartVisuals.values()) vis.dispose();
    this.trackScene.dispose();
    this.renderer.dispose();
  }
}

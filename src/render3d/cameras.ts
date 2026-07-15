import * as THREE from "three";
import type { TrackAnalysis } from "../optimizer";

export type CameraMode = "chase" | "cockpit" | "tv";

export const CAMERA_MODES: CameraMode[] = ["chase", "cockpit", "tv"];

/**
 * Camera rig for the drive view. Chase cam damps toward a point behind the
 * kart with speed-based FOV; cockpit locks to the driver's head; TV hops
 * between elevated trackside points (with hysteresis so it doesn't flicker
 * at boundaries).
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  private tvPoints: THREE.Vector3[] = [];
  private tvIdx = 0;
  private chasePos = new THREE.Vector3();
  private initialized = false;

  constructor(analysis: TrackAnalysis, elevation: number[], aspect: number) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.1, 900);
    const { track, line } = analysis;
    const n = track.points.length;
    const every = Math.max(8, Math.round(n / Math.max(3, Math.round(line.length / 75))));
    for (let i = 0; i < n; i += every) {
      const p = track.points[i];
      const nn = track.normals[i];
      const w = Math.max(track.leftW[i], track.rightW[i]) + 11;
      this.tvPoints.push(new THREE.Vector3(p.x + nn.x * w, elevation[i] + 7, p.y + nn.y * w));
    }
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update(
    mode: CameraMode,
    kartPos: THREE.Vector3,
    yaw: number,
    speed: number,
    dt: number
  ): void {
    const forward = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
    let fov = 62;

    if (mode === "chase") {
      const desired = kartPos
        .clone()
        .addScaledVector(forward, -5.5)
        .add(new THREE.Vector3(0, 2.4, 0));
      if (!this.initialized) {
        this.chasePos.copy(desired);
        this.initialized = true;
      }
      // exponential damping, framerate-independent
      const k = 1 - Math.exp(-dt * 4.5);
      this.chasePos.lerp(desired, k);
      this.chasePos.y = Math.max(this.chasePos.y, kartPos.y + 0.6);
      this.camera.position.copy(this.chasePos);
      this.camera.lookAt(
        kartPos.clone().addScaledVector(forward, 4).add(new THREE.Vector3(0, 0.6, 0))
      );
      fov = Math.min(80, 62 + speed * 0.45);
    } else if (mode === "cockpit") {
      this.camera.position
        .copy(kartPos)
        .addScaledVector(forward, -0.1)
        .add(new THREE.Vector3(0, 0.95, 0));
      this.camera.lookAt(
        kartPos.clone().addScaledVector(forward, 12).add(new THREE.Vector3(0, 0.7, 0))
      );
      fov = Math.min(86, 70 + speed * 0.35);
      this.initialized = false;
    } else {
      // tv: nearest trackside point, sticky until clearly beaten
      let bestI = this.tvIdx;
      let bestD = this.tvPoints[this.tvIdx]?.distanceTo(kartPos) ?? Infinity;
      this.tvPoints.forEach((p, i) => {
        const d = p.distanceTo(kartPos);
        if (d < bestD * 0.72) {
          bestD = d;
          bestI = i;
        }
      });
      this.tvIdx = bestI;
      this.camera.position.copy(this.tvPoints[this.tvIdx]);
      this.camera.lookAt(kartPos.clone().add(new THREE.Vector3(0, 0.5, 0)));
      fov = 45;
      this.initialized = false;
    }

    if (Math.abs(this.camera.fov - fov) > 0.1) {
      this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 5);
      this.camera.updateProjectionMatrix();
    }
  }
}

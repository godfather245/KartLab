import * as THREE from "three";
import type { SimKart } from "../physics";

/**
 * Procedural low-poly racing kart — boxes and cylinders only, no assets.
 * Local frame: +X forward, +Y up (rotate the group by -yaw to face the
 * track-frame heading). Wheels spin with speed; the front pair steers; the
 * chassis takes cosmetic roll/pitch from the physics accelerations.
 */

export interface KartVisual {
  group: THREE.Group;
  update(kart: SimKart, dt: number): void;
  dispose(): void;
}

const hasDOM = typeof document !== "undefined";

export function buildKartVisual(color: string): KartVisual {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(d: T): T => {
    disposables.push(d);
    return d;
  };
  const bodyMat = keep(new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.15 }));
  const darkMat = keep(new THREE.MeshStandardMaterial({ color: "#17191d", roughness: 0.6 }));
  const tireMat = keep(new THREE.MeshStandardMaterial({ color: "#111214", roughness: 0.9 }));
  const driverMat = keep(new THREE.MeshStandardMaterial({ color: "#23262c", roughness: 0.7 }));
  const visorMat = keep(new THREE.MeshStandardMaterial({ color, roughness: 0.3 }));

  // chassis group takes cosmetic roll/pitch
  const chassis = new THREE.Group();
  chassis.name = "chassis";
  group.add(chassis);

  const floor = new THREE.Mesh(keep(new THREE.BoxGeometry(1.5, 0.06, 0.78)), darkMat);
  floor.position.y = 0.13;
  chassis.add(floor);

  const nose = new THREE.Mesh(keep(new THREE.BoxGeometry(0.42, 0.16, 0.5)), bodyMat);
  nose.position.set(0.86, 0.22, 0);
  chassis.add(nose);

  const frontBumper = new THREE.Mesh(keep(new THREE.BoxGeometry(0.1, 0.12, 0.95)), bodyMat);
  frontBumper.position.set(1.05, 0.17, 0);
  chassis.add(frontBumper);

  const sidePodL = new THREE.Mesh(keep(new THREE.BoxGeometry(0.95, 0.16, 0.16)), bodyMat);
  sidePodL.position.set(-0.05, 0.19, 0.52);
  chassis.add(sidePodL);
  const sidePodR = sidePodL.clone();
  sidePodR.position.z = -0.52;
  chassis.add(sidePodR);

  const rearBumper = new THREE.Mesh(keep(new THREE.BoxGeometry(0.1, 0.14, 0.9)), bodyMat);
  rearBumper.position.set(-0.85, 0.18, 0);
  chassis.add(rearBumper);

  const seat = new THREE.Mesh(keep(new THREE.BoxGeometry(0.42, 0.3, 0.44)), darkMat);
  seat.position.set(-0.28, 0.33, 0);
  chassis.add(seat);

  const engine = new THREE.Mesh(keep(new THREE.BoxGeometry(0.34, 0.26, 0.3)), darkMat);
  engine.position.set(-0.55, 0.3, 0.34);
  chassis.add(engine);

  // driver: torso + helmet
  const torso = new THREE.Mesh(keep(new THREE.BoxGeometry(0.34, 0.34, 0.4)), driverMat);
  torso.position.set(-0.2, 0.55, 0);
  torso.rotation.z = 0.25;
  chassis.add(torso);
  const helmet = new THREE.Mesh(keep(new THREE.SphereGeometry(0.16, 12, 10)), visorMat);
  helmet.position.set(-0.1, 0.78, 0);
  chassis.add(helmet);

  // steering wheel + column
  const column = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.02, 0.02, 0.42, 6)), darkMat);
  column.position.set(0.28, 0.42, 0);
  column.rotation.z = 1.0;
  chassis.add(column);
  const wheelRing = new THREE.Mesh(keep(new THREE.TorusGeometry(0.13, 0.028, 6, 14)), darkMat);
  wheelRing.name = "steering-wheel";
  wheelRing.position.set(0.44, 0.52, 0);
  wheelRing.rotation.y = Math.PI / 2;
  wheelRing.rotation.x = 0; // steer rotation applied around its local normal
  chassis.add(wheelRing);

  // wheels: front pair inside steer pivots
  const wheelGeo = keep(new THREE.CylinderGeometry(0.135, 0.135, 0.16, 14));
  const frontWheelGeo = keep(new THREE.CylinderGeometry(0.125, 0.125, 0.13, 14));
  const spinning: THREE.Mesh[] = [];
  const steerPivots: THREE.Group[] = [];
  const mkWheel = (
    x: number,
    z: number,
    front: boolean
  ): void => {
    const wheel = new THREE.Mesh(front ? frontWheelGeo : wheelGeo, tireMat);
    wheel.rotation.x = Math.PI / 2; // cylinder axis → Z (lateral)
    spinning.push(wheel);
    if (front) {
      const pivot = new THREE.Group();
      pivot.position.set(x, 0.135, z);
      pivot.add(wheel);
      steerPivots.push(pivot);
      group.add(pivot);
    } else {
      wheel.position.set(x, 0.135, z);
      group.add(wheel);
    }
  };
  mkWheel(0.62, 0.5, true);
  mkWheel(0.62, -0.5, true);
  mkWheel(-0.58, 0.55, false);
  mkWheel(-0.58, -0.55, false);

  // soft blob shadow
  let shadow: THREE.Mesh | null = null;
  if (hasDOM) {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext("2d")!;
    const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
    grad.addColorStop(0, "rgba(0,0,0,0.5)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    const tex = keep(new THREE.CanvasTexture(canvas));
    shadow = new THREE.Mesh(
      keep(new THREE.PlaneGeometry(2.6, 2.0)),
      keep(new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }))
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.02;
    group.add(shadow);
  }

  let spin = 0;

  return {
    group,
    update(kart: SimKart, dt: number) {
      const s = kart.state;
      spin += (s.vx / 0.135) * dt;
      for (const w of spinning) w.rotation.y = spin; // local Y after x-flip = rolling axis
      for (const p of steerPivots) p.rotation.y = -kart.inputs.steer;
      wheelRing.rotation.x = kart.inputs.steer * 2.2;
      // cosmetic roll (lateral g) and pitch (longitudinal), tiny angles
      const latG = s.vx * s.yawRate;
      chassis.rotation.x = THREE.MathUtils.clamp(latG * 0.006, -0.07, 0.07);
      const pitch = kart.inputs.brake > 0.2 ? 0.03 : kart.inputs.throttle > 0.5 ? -0.02 : 0;
      chassis.rotation.z += (pitch - chassis.rotation.z) * Math.min(1, dt * 8);
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

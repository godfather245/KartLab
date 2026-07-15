import * as THREE from "three";
import type { TrackAnalysis } from "../optimizer";
import { PHASE_COLORS } from "../render/trackRenderer";
import { nearestVertex } from "../track/geometry";
import { smoothCyclicValues } from "../track/spline";
import type { TrackModel } from "../track/types";

/**
 * Procedural 3D track scene built from the vector track model — no imported
 * assets. World mapping: track meters (x, y-down) → three.js (X, Z), Y up.
 * Elevation comes from the model's optional per-point data (flat default).
 *
 * Canvas-backed textures (checker, corner numbers) are skipped when no DOM
 * is available so the geometry stays testable in node.
 */

const hasDOM = typeof document !== "undefined";

export interface TrackScene {
  group: THREE.Group;
  /** elevation (Y) at each track sample index */
  elevation: number[];
  setLineVisible(visible: boolean): void;
  dispose(): void;
}

const ROAD_COLOR = new THREE.Color("#33383f");
const GRASS_COLOR = new THREE.Color("#4c7a3d");
const KERB_RED = new THREE.Color("#c23b2e");
const KERB_WHITE = new THREE.Color("#e8e5df");
const EDGE_WHITE = new THREE.Color("#d8d8d4");

export function buildTrackScene(analysis: TrackAnalysis, model: TrackModel): TrackScene {
  const { track, line, profile, corners } = analysis;
  const n = track.points.length;
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(d: T): T => {
    disposables.push(d);
    return d;
  };

  // ---- elevation per sample (nearest control point, smoothed) ----
  const ctrlElev = model.centerline.map((p) => p.elevation ?? 0);
  let elevation: number[];
  if (ctrlElev.some((e) => e !== 0)) {
    const raw = track.points.map((p) => {
      const ci = nearestVertex(p, model.centerline)!;
      return ctrlElev[ci];
    });
    elevation = smoothCyclicValues(raw, 6);
  } else {
    elevation = new Array<number>(n).fill(0);
  }
  const V = (i: number, side: "l" | "r" | "c", lift = 0): THREE.Vector3 => {
    const j = i % n;
    const p = track.points[j];
    const nn = track.normals[j];
    const w = side === "l" ? track.leftW[j] : side === "r" ? -track.rightW[j] : 0;
    return new THREE.Vector3(p.x + nn.x * w, elevation[j] + lift, p.y + nn.y * w);
  };

  // ---- ground plane ----
  const bbox = new THREE.Box3();
  for (let i = 0; i < n; i++) bbox.expandByPoint(V(i, "c"));
  const center = bbox.getCenter(new THREE.Vector3());
  const size = bbox.getSize(new THREE.Vector3());
  const groundRadius = Math.max(size.x, size.z) * 1.6 + 120;
  const ground = new THREE.Mesh(
    keep(new THREE.CircleGeometry(groundRadius, 48)),
    keep(new THREE.MeshStandardMaterial({ color: GRASS_COLOR, roughness: 1 }))
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(center.x, -0.05, center.z);
  group.add(ground);

  // ---- road surface: closed triangle strip between the boundaries ----
  {
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= n; i++) {
      const l = V(i, "l", 0.01);
      const r = V(i, "r", 0.01);
      positions.push(l.x, l.y, l.z, r.x, r.y, r.z);
      // subtle deterministic tone variation so the asphalt isn't a flat fill
      const t = 1 + 0.05 * Math.sin(i * 12.9898 + 4.1414);
      const c = ROAD_COLOR.clone().multiplyScalar(t);
      colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    for (let i = 0; i < n; i++) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const geo = keep(new THREE.BufferGeometry());
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const road = new THREE.Mesh(
      geo,
      keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }))
    );
    road.name = "road";
    group.add(road);
  }

  // ---- edge lines + corner kerbs (vertex-colored strips) ----
  const inCorner = new Array<boolean>(n).fill(false);
  for (const c of corners) {
    for (let i = c.entry; ; i = (i + 1) % n) {
      inCorner[i] = true;
      if (i === c.exit) break;
    }
  }
  for (const side of ["l", "r"] as const) {
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= n; i++) {
      const j = i % n;
      const outer = V(i, side, 0.02);
      const p = track.points[j];
      const inner = outer
        .clone()
        .lerp(new THREE.Vector3(p.x, outer.y, p.y), inCorner[j] ? 0.14 : 0.05);
      positions.push(outer.x, outer.y, outer.z, inner.x, inner.y, inner.z);
      const c = inCorner[j] ? (Math.floor(i / 2) % 2 === 0 ? KERB_RED : KERB_WHITE) : EDGE_WHITE;
      colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    for (let i = 0; i < n; i++) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const geo = keep(new THREE.BufferGeometry());
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const strip = new THREE.Mesh(
      geo,
      keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }))
    );
    strip.name = `edge-${side}`;
    group.add(strip);
  }

  // ---- start/finish checker strip ----
  if (hasDOM) {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 16;
    const ctx = canvas.getContext("2d")!;
    for (let x = 0; x < 8; x++) {
      for (let y = 0; y < 2; y++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? "#f2f2f2" : "#111";
        ctx.fillRect(x * 8, y * 8, 8, 8);
      }
    }
    const tex = keep(new THREE.CanvasTexture(canvas));
    tex.magFilter = THREE.NearestFilter;
    const l = V(0, "l", 0.025);
    const r = V(0, "r", 0.025);
    const l2 = V(1, "l", 0.025);
    const r2 = V(1, "r", 0.025);
    const geo = keep(new THREE.BufferGeometry());
    const mix = (a: THREE.Vector3, b: THREE.Vector3, t: number) => a.clone().lerp(b, t);
    const lb = mix(l, l2, 0.5);
    const rb = mix(r, r2, 0.5);
    geo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [l.x, l.y, l.z, r.x, r.y, r.z, lb.x, lb.y, lb.z, rb.x, rb.y, rb.z],
        3
      )
    );
    geo.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
    geo.setIndex([0, 1, 2, 1, 3, 2]);
    geo.computeVertexNormals();
    const strip = new THREE.Mesh(
      geo,
      keep(new THREE.MeshBasicMaterial({ map: tex }))
    );
    strip.name = "start-finish";
    group.add(strip);
  }

  // ---- barriers: alternating red/white instanced boxes along both edges ----
  {
    const boxGeo = keep(new THREE.BoxGeometry(3.4, 0.55, 0.35));
    const mats = [
      keep(new THREE.MeshStandardMaterial({ color: "#c0392b", roughness: 0.7 })),
      keep(new THREE.MeshStandardMaterial({ color: "#e8e5df", roughness: 0.7 })),
    ];
    const step = Math.max(1, Math.round(n / (line.length / 3.5)));
    const placements: { m: THREE.Matrix4; alt: number }[] = [];
    const tmp = new THREE.Object3D();
    for (const side of [1, -1]) {
      let alt = 0;
      for (let i = 0; i < n; i += step) {
        const j = i % n;
        const p = track.points[j];
        const nn = track.normals[j];
        const w = (side === 1 ? track.leftW[j] : track.rightW[j]) + 1.6;
        tmp.position.set(p.x + side * nn.x * w, elevation[j] + 0.27, p.y + side * nn.y * w);
        const q = track.points[(j + 1) % n];
        tmp.rotation.set(0, -Math.atan2(q.y - p.y, q.x - p.x), 0);
        tmp.updateMatrix();
        placements.push({ m: tmp.matrix.clone(), alt: alt++ % 2 });
      }
    }
    for (const alt of [0, 1]) {
      const items = placements.filter((pl) => pl.alt === alt);
      const inst = new THREE.InstancedMesh(boxGeo, mats[alt], items.length);
      items.forEach((pl, k) => inst.setMatrixAt(k, pl.m));
      inst.instanceMatrix.needsUpdate = true;
      inst.name = `barriers-${alt}`;
      group.add(inst);
    }
  }

  // ---- racing line ribbon, phase-colored ----
  const ribbon = (() => {
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const half = 0.22;
    for (let i = 0; i <= n; i++) {
      const j = i % n;
      const p = line.points[j];
      const nn = track.normals[j];
      const y = elevation[j] + 0.045;
      positions.push(p.x + nn.x * half, y, p.y + nn.y * half, p.x - nn.x * half, y, p.y - nn.y * half);
      const c = new THREE.Color(PHASE_COLORS[profile.phase[j]]);
      colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    for (let i = 0; i < n; i++) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const geo = keep(new THREE.BufferGeometry());
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    const mesh = new THREE.Mesh(
      geo,
      keep(
        new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85 })
      )
    );
    mesh.name = "racing-line";
    group.add(mesh);
    return mesh;
  })();

  // ---- corner number boards ----
  if (hasDOM) {
    for (const c of corners) {
      const canvas = document.createElement("canvas");
      canvas.width = 96;
      canvas.height = 96;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#c0392b";
      ctx.beginPath();
      ctx.arc(48, 48, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.font = "bold 52px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(c.number), 48, 51);
      const tex = keep(new THREE.CanvasTexture(canvas));
      const sprite = new THREE.Sprite(
        keep(new THREE.SpriteMaterial({ map: tex, depthTest: true }))
      );
      const j = c.apex;
      const outward = Math.sign(line.curvature[j]) || 1;
      const p = track.points[j];
      const nn = track.normals[j];
      const w = (outward > 0 ? track.leftW[j] : track.rightW[j]) + 3.2;
      const bx = p.x + outward * nn.x * w;
      const bz = p.y + outward * nn.y * w;
      sprite.position.set(bx, elevation[j] + 2.4, bz);
      sprite.scale.set(1.9, 1.9, 1);
      group.add(sprite);
      // pole so the board doesn't float
      const pole = new THREE.Mesh(
        keep(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6)),
        keep(new THREE.MeshStandardMaterial({ color: "#5c6570", roughness: 0.8 }))
      );
      pole.position.set(bx, elevation[j] + 0.8, bz);
      group.add(pole);
    }
  }

  return {
    group,
    elevation,
    setLineVisible(visible: boolean) {
      ribbon.visible = visible;
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

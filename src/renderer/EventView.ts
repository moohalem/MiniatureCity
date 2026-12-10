/**
 * Draws what city events put up: market stalls, the concert stage with speakers
 * and light poles, roadworks cones and barriers, and incident tape. Every prop is
 * a handful of instanced parts (boxes, cones, cylinders) that rise out of the
 * ground while an event sets up and sink back during teardown. Stage and stall
 * lights glow after dark. Reads simulation state only; rebuilt when the event
 * system changes and animated only while something is going up or coming down.
 */
import * as THREE from 'three';
import type { CityEvent, EventProp, EventSystem } from '../simulation/events/CityEvents';
import { STAGE_Y } from '../simulation/pedestrians/PedestrianSystem';

type Shape = 'box' | 'cone' | 'cyl' | 'lamp';

interface Part {
  shape: Shape;
  /** Local offset (x side, y up, z facing) and size. */
  ox: number;
  oy: number;
  oz: number;
  sx: number;
  sy: number;
  sz: number;
  color: readonly [number, number, number];
  /** Extra rotation about y (local). */
  ry?: number;
}

const CANOPY: readonly (readonly [number, number, number])[] = [
  [0.86, 0.22, 0.2],
  [0.2, 0.46, 0.74],
  [0.95, 0.72, 0.2],
  [0.28, 0.62, 0.42],
  [0.78, 0.36, 0.66],
];
const WOOD: readonly [number, number, number] = [0.55, 0.38, 0.24];
const DARK: readonly [number, number, number] = [0.09, 0.09, 0.1];
const METAL: readonly [number, number, number] = [0.42, 0.43, 0.45];
const ORANGE: readonly [number, number, number] = [0.98, 0.42, 0.08];
const WHITE: readonly [number, number, number] = [0.94, 0.94, 0.92];
const RED: readonly [number, number, number] = [0.85, 0.12, 0.1];
const TAPE: readonly [number, number, number] = [0.98, 0.84, 0.12];
const GOODS: readonly (readonly [number, number, number])[] = [
  [0.9, 0.3, 0.15],
  [0.95, 0.8, 0.25],
  [0.35, 0.65, 0.25],
  [0.6, 0.35, 0.2],
  [0.85, 0.85, 0.8],
];
const LAMPS: readonly (readonly [number, number, number])[] = [
  [1.0, 0.35, 0.75],
  [0.3, 0.75, 1.0],
  [1.0, 0.75, 0.3],
];

function partsFor(p: EventProp): Part[] {
  const B = (ox: number, oy: number, oz: number, sx: number, sy: number, sz: number, color: readonly [number, number, number], shape: Shape = 'box'): Part => ({ shape, ox, oy, oz, sx, sy, sz, color });
  switch (p.kind) {
    case 'stall': {
      const c = CANOPY[p.variant % CANOPY.length] as readonly [number, number, number];
      const out: Part[] = [
        B(0, 0, 0.35, 2.4, 1.0, 0.7, WOOD),
        B(0, 0.98, 0.35, 2.5, 0.06, 0.8, WHITE),
        B(0, 2.22, 0, 2.9, 0.1, 2.0, c),
        B(0, 2.32, 0, 1.0, 0.06, 2.0, WHITE),
        B(0, 0, -0.65, 2.2, 0.75, 0.5, WOOD),
        B(0, 2.0, 0.95, 2.9, 0.22, 0.06, c),
      ];
      for (const x of [-1.3, 1.3]) for (const z of [-0.85, 0.85]) out.push(B(x, 0, z, 0.07, 2.22, 0.07, METAL));
      for (let k = 0; k < 4; k++) out.push(B(-0.85 + k * 0.56, 1.01, 0.35 + (k % 2) * 0.12, 0.34, 0.18 + (k % 3) * 0.06, 0.3, GOODS[(p.variant + k) % GOODS.length] as readonly [number, number, number]));
      out.push(B(-0.9, 2.05, 0.98, 0.16, 0.16, 0.16, [1, 0.85, 0.55], 'lamp'), B(0.9, 2.05, 0.98, 0.16, 0.16, 0.16, [1, 0.85, 0.55], 'lamp'));
      return out;
    }
    case 'stage': {
      const deck = p.variant === 1 ? ([0.36, 0.22, 0.42] as const) : DARK;
      const top = STAGE_Y + 4.7;
      const out: Part[] = [
        B(0, 0, 0, 9, STAGE_Y, 5, deck),
        // the deck and a backdrop panel glow with the event lights: a lit stage after dark, a plain one by day
        B(0, STAGE_Y - 0.02, 0.2, 8.6, 0.04, 4.4, [0.13, 0.11, 0.09], 'lamp'),
        B(0, STAGE_Y, -2.35, 9, 4.6, 0.3, DARK),
        B(0, STAGE_Y + 0.4, -2.18, 8.2, 3.6, 0.04, p.variant === 1 ? [0.3, 0.12, 0.08] : [0.14, 0.07, 0.3], 'lamp'),
        B(0, top, 0, 9.6, 0.32, 5.4, METAL),
        B(0, top - 0.6, 2.55, 9.6, 0.5, 0.08, p.variant === 1 ? (CANOPY[2] as readonly [number, number, number]) : RED),
        B(0, 0, 3.0, 2.2, 0.4, 0.9, DARK),
      ];
      for (const x of [-4.6, 4.6]) for (const z of [-2.5, 2.5]) out.push(B(x, 0, z, 0.22, top, 0.22, METAL, 'cyl'));
      for (let k = 0; k < 6; k++) out.push(B(-3.75 + k * 1.5, top - 0.45, 2.3, 0.34, 0.34, 0.34, LAMPS[k % 3] as readonly [number, number, number], 'lamp'));
      return out;
    }
    case 'speaker':
      return [B(0, 0, 0, 1.0, 2.4, 0.9, DARK), B(0, 1.5, 0.46, 0.6, 0.6, 0.02, [0.25, 0.25, 0.27]), B(0, 0.6, 0.46, 0.7, 0.7, 0.02, [0.25, 0.25, 0.27])];
    case 'lightpole':
      return [B(0, 0, 0, 0.16, 6.2, 0.16, METAL, 'cyl'), B(0, 6.0, 0.15, 0.6, 0.3, 0.4, DARK), B(0, 6.0, 0.36, 0.42, 0.22, 0.04, [1, 0.95, 0.85], 'lamp')];
    case 'cone':
      return [B(0, 0, 0, 0.42, 0.05, 0.42, DARK), B(0, 0.05, 0, 0.36, 0.62, 0.36, ORANGE, 'cone'), B(0, 0.3, 0, 0.26, 0.1, 0.26, WHITE, 'cyl')];
    case 'barrier':
      return [
        B(-0.7, 0.62, 0, 0.8, 0.32, 0.08, RED),
        B(0, 0.62, 0, 0.6, 0.32, 0.08, WHITE),
        B(0.7, 0.62, 0, 0.8, 0.32, 0.08, RED),
        B(-1.05, 0, 0, 0.08, 0.95, 0.5, METAL),
        B(1.05, 0, 0, 0.08, 0.95, 0.5, METAL),
        B(1.05, 0.95, 0, 0.14, 0.14, 0.14, ORANGE, 'lamp'),
      ];
    case 'tape':
      return [B(0, 0, 0, 0.09, 1.05, 0.09, TAPE, 'cyl')];
  }
}

const CAP: Record<Shape, number> = { box: 4096, cone: 256, cyl: 1024, lamp: 1024 };

export class EventView {
  readonly group = new THREE.Group();
  private readonly meshes: Record<Shape, THREE.InstancedMesh>;
  private readonly lampMat: THREE.MeshBasicMaterial;
  private readonly owned: (THREE.BufferGeometry | THREE.Material)[] = [];
  private version = -1;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly c = new THREE.Color();
  private readonly up = new THREE.Vector3(0, 1, 0);
  /** Instances drawn last rebuild. */
  parts = 0;

  constructor(private readonly events: EventSystem) {
    this.group.name = 'events';
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const cone = new THREE.ConeGeometry(0.5, 1, 10).translate(0, 0.5, 0);
    const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 8).translate(0, 0.5, 0);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.05 });
    this.lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.owned.push(box, cone, cyl, mat, this.lampMat);
    const make = (geo: THREE.BufferGeometry, material: THREE.Material, n: number, name: string, shadow: boolean) => {
      const mesh = new THREE.InstancedMesh(geo, material, n);
      mesh.name = `event ${name}`;
      mesh.count = 0;
      mesh.castShadow = shadow;
      mesh.receiveShadow = shadow;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return mesh;
    };
    this.meshes = {
      box: make(box, mat, CAP.box, 'boxes', true),
      cone: make(cone, mat, CAP.cone, 'cones', true),
      cyl: make(cyl, mat, CAP.cyl, 'poles', true),
      lamp: make(box, this.lampMat, CAP.lamp, 'lights', false),
    };
  }

  setShadowCasting(on: boolean): void {
    for (const k of ['box', 'cone', 'cyl'] as const) this.meshes[k].castShadow = on;
  }

  /** `lights` 0..1: how strongly event lights glow (night, gloom). */
  update(lights: number): void {
    const evs = this.events.events;
    const moving = evs.some((e) => e.phase === 'setup' || e.phase === 'teardown');
    // lamps: dim by day, bright (bloom) at night
    this.lampMat.color.setScalar(0.55 + 2.6 * lights);
    if (!moving && this.version === this.events.version) return;
    this.version = this.events.version;
    const n: Record<Shape, number> = { box: 0, cone: 0, cyl: 0, lamp: 0 };
    for (const e of evs) {
      if (e.phase !== 'setup' && e.phase !== 'active' && e.phase !== 'teardown') continue;
      const k = e.kind === 'incident' ? (e.phase === 'setup' ? 0 : e.progress) : e.progress;
      if (k <= 0.001) continue;
      for (const pr of e.props) for (const part of partsFor(pr)) this.write(part, pr, k, n);
      if (e.kind === 'incident') this.writeTape(e, k, n);
    }
    let total = 0;
    for (const key of Object.keys(this.meshes) as Shape[]) {
      const mesh = this.meshes[key];
      mesh.count = n[key];
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      total += n[key];
    }
    this.parts = total;
  }

  private write(part: Part, pr: EventProp, k: number, n: Record<Shape, number>): void {
    const i = n[part.shape];
    if (i >= CAP[part.shape]) return;
    n[part.shape] = i + 1;
    const cs = Math.cos(pr.rot);
    const sn = Math.sin(pr.rot);
    // local x is the prop's side, local z its facing (rot about y)
    const wx = pr.x + part.ox * cs + part.oz * sn;
    const wz = pr.z - part.ox * sn + part.oz * cs;
    // props stand on the pavement (stalls and stages in parks sit on the lawn; cones on the road)
    const lift = pr.kind === 'cone' || pr.kind === 'barrier' ? 0.012 : 0.16;
    this.p.set(wx, part.oy * k + lift, wz);
    this.q.setFromAxisAngle(this.up, pr.rot + (part.ry ?? 0));
    this.s.set(part.sx, Math.max(0.001, part.sy * k), part.sz);
    this.m.compose(this.p, this.q, this.s);
    const mesh = this.meshes[part.shape];
    mesh.setMatrixAt(i, this.m);
    this.c.setRGB(part.color[0], part.color[1], part.color[2], THREE.SRGBColorSpace);
    mesh.setColorAt(i, this.c);
  }

  /** Tape strung between the posts around an incident. */
  private writeTape(e: CityEvent, k: number, n: Record<Shape, number>): void {
    const posts = e.props.filter((p) => p.kind === 'tape');
    for (let j = 0; j + 1 < posts.length; j++) {
      const a = posts[j] as EventProp;
      const b = posts[j + 1] as EventProp;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      const mid: EventProp = { kind: 'tape', x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, rot: Math.atan2(dx, dz), variant: 0 };
      this.write({ shape: 'box', ox: 0, oy: 0.86, oz: 0, sx: 0.02, sy: 0.1, sz: len, color: TAPE }, mid, k, n);
    }
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    for (const m of Object.values(this.meshes)) m.dispose();
    this.group.removeFromParent();
  }
}

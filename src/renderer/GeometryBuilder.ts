/**
 * Turns world Primitives into one batched, flat-shaded BufferGeometry.
 * Per-vertex attributes carry everything the city shader needs, so an entire
 * district renders with a single material and draw call.
 *   color     linear albedo
 *   aMat      (roughness, metalness, surface-noise amount)
 *   aFacade   (floor height, bay width, style, seed)
 *   aFaceUv   (horizontal position across the face from its centre, height above the part base)
 *   aFace     (face width, part height)
 */
import * as THREE from 'three';
import type { MatKind, Primitive } from '../world/City';

type V3 = [number, number, number];

export const MATERIAL_TABLE: Record<MatKind, readonly [number, number, number]> = {
  asphalt: [0.9, 0, 0.6],
  concrete: [0.85, 0, 0.35],
  paving: [0.86, 0, 0.45],
  grass: [0.95, 0, 0.8],
  soil: [0.97, 0, 0.6],
  sand: [0.95, 0, 0.4],
  plaster: [0.82, 0, 0.18],
  brick: [0.86, 0, 0.3],
  roof: [0.72, 0, 0.35],
  metal: [0.42, 0.55, 0.12],
  glass: [0.35, 0.25, 0.08],
  wood: [0.75, 0, 0.35],
  water: [0.06, 0, 0],
  paint: [0.72, 0, 0.12],
  rubber: [0.9, 0, 0.3],
  foliage: [0.9, 0, 0.6],
  glow: [0.5, 0, 0],
};

const tmpColor = new THREE.Color();

export class GeometryBuilder {
  private pos: number[] = [];
  private nrm: number[] = [];
  private col: number[] = [];
  private mat: number[] = [];
  private facade: number[] = [];
  private faceUv: number[] = [];
  private face: number[] = [];

  // per-primitive state
  private cos = 1;
  private sin = 0;
  private ox = 0;
  private oy = 0;
  private oz = 0;
  private c: V3 = [1, 1, 1];
  private m: V3 = [1, 0, 0];
  private f: [number, number, number, number] = [0, 0, 0, 0];

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  add(p: Primitive): void {
    this.cos = Math.cos(p.ry);
    this.sin = Math.sin(p.ry);
    this.ox = p.cx;
    this.oy = p.y;
    this.oz = p.cz;
    tmpColor.setRGB(p.color[0], p.color[1], p.color[2], THREE.SRGBColorSpace);
    this.c = [tmpColor.r, tmpColor.g, tmpColor.b];
    const mt = MATERIAL_TABLE[p.mat];
    this.m = [mt[0], mt[1], mt[2]];
    this.f = p.facade ? [p.facade.floorH, p.facade.bay, p.facade.style, p.facade.seed] : [0, 0, 0, 0];
    const noBottom = p.noBottom !== false;
    const hx = p.sx / 2;
    const hz = p.sz / 2;
    const h = p.sy;
    switch (p.shape) {
      case 'box':
        this.box(hx, h, hz, noBottom, !!p.facade);
        break;
      case 'gable':
        this.gable(hx, h, hz, noBottom);
        break;
      case 'hip':
        this.hip(hx, h, hz);
        break;
      case 'pyramid':
        this.hip(hx, h, hz, true);
        break;
      case 'wedge':
        this.wedge(hx, h, hz);
        break;
      case 'cylinder':
        this.cylinder(hx, h, hz, p.segments ?? 12);
        break;
      case 'cone':
        this.cone(hx, h, hz, p.segments ?? 12);
        break;
      case 'dome':
        this.dome(hx, h, hz, p.segments ?? 12);
        break;
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.mat, 3));
    g.setAttribute('aFacade', new THREE.Float32BufferAttribute(this.facade, 4));
    g.setAttribute('aFaceUv', new THREE.Float32BufferAttribute(this.faceUv, 2));
    g.setAttribute('aFace', new THREE.Float32BufferAttribute(this.face, 2));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }

  // ------------------------------------------------------------ emitters

  private vert(l: V3, n: V3, uv: [number, number], face: [number, number], facade: boolean): void {
    const x = l[0] * this.cos + l[2] * this.sin;
    const z = -l[0] * this.sin + l[2] * this.cos;
    this.pos.push(x + this.ox, l[1] + this.oy, z + this.oz);
    this.nrm.push(n[0] * this.cos + n[2] * this.sin, n[1], -n[0] * this.sin + n[2] * this.cos);
    this.col.push(this.c[0], this.c[1], this.c[2]);
    this.mat.push(this.m[0], this.m[1], this.m[2]);
    if (facade) this.facade.push(this.f[0], this.f[1], this.f[2], this.f[3]);
    else this.facade.push(0, 0, this.f[2] === 9 ? 9 : 0, 0);
    this.faceUv.push(uv[0], uv[1]);
    this.face.push(face[0], face[1]);
  }

  private tri(a: V3, b: V3, c: V3, n?: V3): void {
    const nn = n ?? normal(a, b, c);
    const z: [number, number] = [0, 0];
    this.vert(a, nn, z, z, false);
    this.vert(b, nn, z, z, false);
    this.vert(c, nn, z, z, false);
  }

  /** Quad a-b-c-d (counter-clockwise seen from outside). */
  private quad(a: V3, b: V3, c: V3, d: V3, facadeW = 0, facadeH = 0): void {
    const n = normal(a, b, c);
    if (facadeW > 0) {
      // horizontal axis of this wall from a → b
      const half = facadeW / 2;
      const fa: [number, number] = [facadeW, facadeH];
      const ua: [number, number] = [-half, a[1] - this.baseY];
      const ub: [number, number] = [half, b[1] - this.baseY];
      const uc: [number, number] = [half, c[1] - this.baseY];
      const ud: [number, number] = [-half, d[1] - this.baseY];
      this.vert(a, n, ua, fa, true);
      this.vert(b, n, ub, fa, true);
      this.vert(c, n, uc, fa, true);
      this.vert(a, n, ua, fa, true);
      this.vert(c, n, uc, fa, true);
      this.vert(d, n, ud, fa, true);
      return;
    }
    this.tri(a, b, c, n);
    this.tri(a, c, d, n);
  }

  private baseY = 0;

  private box(hx: number, h: number, hz: number, noBottom: boolean, facade: boolean): void {
    this.baseY = 0;
    const p = (x: number, y: number, z: number): V3 => [x, y, z];
    const fw = (w: number) => (facade && h > 1.2 ? w : 0);
    // sides (a, b bottom; c, d top)
    this.quad(p(-hx, 0, hz), p(hx, 0, hz), p(hx, h, hz), p(-hx, h, hz), fw(2 * hx), h); // +z
    this.quad(p(hx, 0, -hz), p(-hx, 0, -hz), p(-hx, h, -hz), p(hx, h, -hz), fw(2 * hx), h); // −z
    this.quad(p(hx, 0, hz), p(hx, 0, -hz), p(hx, h, -hz), p(hx, h, hz), fw(2 * hz), h); // +x
    this.quad(p(-hx, 0, -hz), p(-hx, 0, hz), p(-hx, h, hz), p(-hx, h, -hz), fw(2 * hz), h); // −x
    if (facade && h > 1.2) {
      // A building's flat roof is not its wall: glass/metal walls get a grey membrane roof,
      // other walls a slightly darker, rougher version of their own colour.
      const c = this.c;
      const m = this.m;
      const glassy = m[1] > 0.05 || m[0] < 0.5;
      this.c = glassy ? [0.2, 0.205, 0.21] : [c[0] * 0.8, c[1] * 0.8, c[2] * 0.8];
      this.m = [0.88, 0, 0.45];
      this.quad(p(-hx, h, hz), p(hx, h, hz), p(hx, h, -hz), p(-hx, h, -hz));
      this.c = c;
      this.m = m;
    } else {
      this.quad(p(-hx, h, hz), p(hx, h, hz), p(hx, h, -hz), p(-hx, h, -hz)); // top
    }
    if (!noBottom) this.quad(p(-hx, 0, -hz), p(hx, 0, -hz), p(hx, 0, hz), p(-hx, 0, hz));
  }

  private gable(hx: number, h: number, hz: number, noBottom: boolean): void {
    const a: V3 = [-hx, 0, hz];
    const b: V3 = [hx, 0, hz];
    const c: V3 = [hx, h, 0];
    const d: V3 = [-hx, h, 0];
    const e: V3 = [hx, 0, -hz];
    const f: V3 = [-hx, 0, -hz];
    this.quad(a, b, c, d);
    this.quad(e, f, d, c);
    this.tri(b, e, c);
    this.tri(f, a, d);
    if (!noBottom) this.quad(f, e, b, a);
  }

  private hip(hx: number, h: number, hz: number, apex = false): void {
    const r = apex ? 0 : Math.max(0, hx - hz);
    const a: V3 = [-hx, 0, hz];
    const b: V3 = [hx, 0, hz];
    const e: V3 = [hx, 0, -hz];
    const f: V3 = [-hx, 0, -hz];
    const t1: V3 = [r, h, 0];
    const t0: V3 = [-r, h, 0];
    if (r > 1e-4) {
      this.quad(a, b, t1, t0);
      this.quad(e, f, t0, t1);
    } else {
      this.tri(a, b, t1);
      this.tri(e, f, t1);
    }
    this.tri(b, e, t1);
    this.tri(f, a, t0);
  }

  private wedge(hx: number, h: number, hz: number): void {
    // vertical face at z = +hz, sloping down to z = −hz
    const a: V3 = [-hx, 0, -hz];
    const b: V3 = [hx, 0, -hz];
    const c: V3 = [hx, h, hz];
    const d: V3 = [-hx, h, hz];
    const e: V3 = [hx, 0, hz];
    const f: V3 = [-hx, 0, hz];
    this.quad(b, a, d, c);
    this.quad(f, e, c, d);
    this.tri(b, c, e);
    this.tri(a, f, d);
  }

  private cylinder(rx: number, h: number, rz: number, seg: number): void {
    this.baseY = 0;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      const p0: V3 = [Math.cos(a0) * rx, 0, Math.sin(a0) * rz];
      const p1: V3 = [Math.cos(a1) * rx, 0, Math.sin(a1) * rz];
      const n0: V3 = [Math.cos(a0), 0, Math.sin(a0)];
      const n1: V3 = [Math.cos(a1), 0, Math.sin(a1)];
      const q0: V3 = [p0[0], h, p0[2]];
      const q1: V3 = [p1[0], h, p1[2]];
      const z: [number, number] = [0, 0];
      // smooth side normals; winding p1, p0, q0 faces outwards
      this.vert(p1, n1, z, z, false);
      this.vert(p0, n0, z, z, false);
      this.vert(q0, n0, z, z, false);
      this.vert(p1, n1, z, z, false);
      this.vert(q0, n0, z, z, false);
      this.vert(q1, n1, z, z, false);
      this.tri([0, h, 0], q1, q0, [0, 1, 0]);
    }
  }

  private cone(rx: number, h: number, rz: number, seg: number): void {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      this.tri([Math.cos(a1) * rx, 0, Math.sin(a1) * rz], [Math.cos(a0) * rx, 0, Math.sin(a0) * rz], [0, h, 0]);
    }
  }

  private dome(rx: number, h: number, rz: number, seg: number): void {
    const rings = 5;
    for (let r = 0; r < rings; r++) {
      const t0 = (r / rings) * (Math.PI / 2);
      const t1 = ((r + 1) / rings) * (Math.PI / 2);
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2;
        const a1 = ((i + 1) / seg) * Math.PI * 2;
        const P = (t: number, a: number): V3 => [Math.cos(t) * Math.cos(a) * rx, Math.sin(t) * h, Math.cos(t) * Math.sin(a) * rz];
        const N = (t: number, a: number): V3 => {
          const v: V3 = [(Math.cos(t) * Math.cos(a)) / rx, Math.sin(t) / h, (Math.cos(t) * Math.sin(a)) / rz];
          const l = Math.hypot(v[0], v[1], v[2]);
          return [v[0] / l, v[1] / l, v[2] / l];
        };
        const z: [number, number] = [0, 0];
        const v = (t: number, a: number) => this.vert(P(t, a), N(t, a), z, z, false);
        v(t0, a1);
        v(t0, a0);
        v(t1, a0);
        if (r < rings - 1) {
          v(t0, a1);
          v(t1, a0);
          v(t1, a1);
        }
      }
    }
  }
}

function normal(a: V3, b: V3, c: V3): V3 {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const n: V3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

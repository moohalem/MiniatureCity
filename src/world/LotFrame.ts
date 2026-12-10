import type { Facade, MatKind, Primitive, RGB, Rect, Shape, Side } from './City';
import { SIDE_DIR, rectD, rectW } from './City';

/**
 * Local coordinate frame of a lot, so building recipes can be written once
 * regardless of which street the lot faces.
 *   u — across the frontage, in [−W/2, W/2]
 *   v — depth from the street edge, in [0, D]
 * All produced primitives are axis-aligned in world space (or quarter-turned
 * for roofs), so footprints stay exact rectangles.
 */
export class LotFrame {
  readonly W: number;
  readonly D: number;
  private readonly fx: number;
  private readonly fz: number;
  private readonly ix: number;
  private readonly iz: number;
  private readonly ux: number;
  private readonly uz: number;

  constructor(
    readonly rect: Rect,
    readonly front: Side,
    readonly y0: number,
  ) {
    const [dx, dz] = SIDE_DIR[front] as readonly [number, number];
    this.ix = -dx;
    this.iz = -dz;
    this.ux = -this.iz;
    this.uz = this.ix;
    const facesZ = dx === 0;
    this.W = facesZ ? rectW(rect) : rectD(rect);
    this.D = facesZ ? rectD(rect) : rectW(rect);
    this.fx = (rect.x0 + rect.x1) / 2 + (dx * rectW(rect)) / 2;
    this.fz = (rect.z0 + rect.z1) / 2 + (dz * rectD(rect)) / 2;
  }

  /** World (x, z) of a local point. */
  pt(u: number, v: number): [number, number] {
    return [this.fx + this.ix * v + this.ux * u, this.fz + this.iz * v + this.uz * u];
  }

  /** World-space rectangle covering a local rectangle. */
  area(u0: number, u1: number, v0: number, v1: number): Rect {
    const [ax, az] = this.pt(u0, v0);
    const [bx, bz] = this.pt(u1, v1);
    return { x0: Math.min(ax, bx), x1: Math.max(ax, bx), z0: Math.min(az, bz), z1: Math.max(az, bz) };
  }

  /** Rotation about +y (three.js convention) that turns local +x to face the street. */
  get facing(): number {
    return Math.atan2(this.iz, -this.ix);
  }

  box(
    u0: number,
    u1: number,
    v0: number,
    v1: number,
    y: number,
    h: number,
    color: RGB,
    mat: MatKind,
    facade?: Facade,
  ): Primitive {
    const a = this.area(u0, u1, v0, v1);
    const p: Primitive = {
      shape: 'box',
      cx: (a.x0 + a.x1) / 2,
      cz: (a.z0 + a.z1) / 2,
      y,
      sx: a.x1 - a.x0,
      sy: h,
      sz: a.z1 - a.z0,
      ry: 0,
      color,
      mat,
    };
    if (facade) p.facade = facade;
    return p;
  }

  /** Roof-type solid over a local rectangle; ridge runs across the frontage when `ridgeAlongU`. */
  roof(
    shape: Extract<Shape, 'gable' | 'hip' | 'pyramid' | 'wedge'>,
    u0: number,
    u1: number,
    v0: number,
    v1: number,
    y: number,
    h: number,
    ridgeAlongU: boolean,
    color: RGB,
    mat: MatKind,
    /** For wedges: flip which side is tall. */
    flip = false,
  ): Primitive {
    const a = this.area(u0, u1, v0, v1);
    const w = a.x1 - a.x0;
    const d = a.z1 - a.z0;
    const ridgeWorldX = ridgeAlongU ? Math.abs(this.ux) > 0.5 : Math.abs(this.ix) > 0.5;
    return {
      shape,
      cx: (a.x0 + a.x1) / 2,
      cz: (a.z0 + a.z1) / 2,
      y,
      sx: ridgeWorldX ? w : d,
      sy: h,
      sz: ridgeWorldX ? d : w,
      ry: (ridgeWorldX ? 0 : Math.PI / 2) + (flip ? Math.PI : 0),
      color,
      mat,
    };
  }

  cyl(
    u: number,
    v: number,
    y: number,
    r: number,
    h: number,
    color: RGB,
    mat: MatKind,
    shape: Extract<Shape, 'cylinder' | 'cone' | 'dome'> = 'cylinder',
    segments = 12,
  ): Primitive {
    const [x, z] = this.pt(u, v);
    return { shape, cx: x, cz: z, y, sx: 2 * r, sy: h, sz: 2 * r, ry: 0, color, mat, segments };
  }
}

/** Axis-aligned world footprint of any primitive (conservative for round shapes). */
export function primitiveFootprint(p: Primitive): Rect {
  const c = Math.abs(Math.cos(p.ry));
  const s = Math.abs(Math.sin(p.ry));
  const hx = (c * p.sx + s * p.sz) / 2;
  const hz = (s * p.sx + c * p.sz) / 2;
  return { x0: p.cx - hx, x1: p.cx + hx, z0: p.cz - hz, z1: p.cz + hz };
}

export function unionRect(rs: Rect[]): Rect {
  const out = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
  for (const r of rs) {
    out.x0 = Math.min(out.x0, r.x0);
    out.z0 = Math.min(out.z0, r.z0);
    out.x1 = Math.max(out.x1, r.x1);
    out.z1 = Math.max(out.z1, r.z1);
  }
  return out;
}

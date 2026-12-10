/**
 * Procedural building recipes. Each recipe receives a lot frame and returns
 * a draft made only of primitives that stay inside the lot.
 */
import type { Rng } from '../core/Random';
import type { BuildingCategory, Facade, FacadeStyle, Primitive, Prop, RGB, Tree } from './City';
import { FacadeStyle as FS } from './City';
import { LotFrame } from './LotFrame';
import { AWNING, BRICK, C, CONTAINER, INDUSTRIAL, OFFICE, PASTEL, ROOF, SIGN, darken, mix } from './Palette';

export interface BuildCtx {
  rng: Rng;
  heightScale: number;
  /** 0 at the city centre, ~1 at the edge. */
  centrality: number;
  trees: Tree[];
  details: Primitive[];
  props: Prop[];
}

export interface BuildingDraft {
  category: BuildingCategory;
  floors: number;
  height: number;
  parts: Primitive[];
  occupants: number;
  /** Lot-frame u of the front door, when the recipe placed one (else the facade centre). */
  door?: number;
}

const fac = (rng: Rng, style: FacadeStyle, floorH: number, bay: number): Facade => ({
  style,
  floorH,
  bay,
  seed: rng.int(1, 9999),
});

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Flat-roof parapet ring plus rooftop clutter. */
function flatRoof(
  f: LotFrame,
  rng: Rng,
  parts: Primitive[],
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  top: number,
  wall: RGB,
  equipment = true,
): void {
  const t = 0.25;
  const ph = 0.6;
  const trim = darken(wall, 0.82);
  parts.push(f.box(u0, u1, v0, v0 + t, top, ph, trim, 'concrete'));
  parts.push(f.box(u0, u1, v1 - t, v1, top, ph, trim, 'concrete'));
  parts.push(f.box(u0, u0 + t, v0 + t, v1 - t, top, ph, trim, 'concrete'));
  parts.push(f.box(u1 - t, u1, v0 + t, v1 - t, top, ph, trim, 'concrete'));
  if (!equipment) return;
  const w = u1 - u0;
  const d = v1 - v0;
  if (w < 4 || d < 4) return;
  const n = rng.int(1, 3);
  for (let i = 0; i < n; i++) {
    const bw = rng.range(1.2, Math.min(3, w / 3));
    const bd = rng.range(1.2, Math.min(3, d / 3));
    const cu = rng.range(u0 + 1 + bw / 2, u1 - 1 - bw / 2);
    const cv = rng.range(v0 + 1 + bd / 2, v1 - 1 - bd / 2);
    parts.push(f.box(cu - bw / 2, cu + bw / 2, cv - bd / 2, cv + bd / 2, top, rng.range(0.8, 1.6), C.metal, 'metal'));
  }
  if (rng.chance(0.35) && w > 7 && d > 7) {
    const cu = rng.range(u0 + 2.5, u1 - 2.5);
    const cv = rng.range(v0 + 2.5, v1 - 2.5);
    // water tank on legs
    for (const [a, b] of [
      [-0.8, -0.8],
      [0.8, -0.8],
      [-0.8, 0.8],
      [0.8, 0.8],
    ] as const)
      parts.push(f.box(cu + a - 0.08, cu + a + 0.08, cv + b - 0.08, cv + b + 0.08, top, 1.6, C.metalDark, 'metal'));
    parts.push(f.cyl(cu, cv, top + 1.6, 1.25, 2.2, C.wood, 'wood', 'cylinder', 12));
    parts.push(f.cyl(cu, cv, top + 3.8, 1.35, 0.8, darken(C.wood, 0.7), 'wood', 'cone', 12));
  }
}

function yardTree(f: LotFrame, ctx: BuildCtx, u: number, v: number, scale: number): void {
  const [x, z] = f.pt(u, v);
  ctx.trees.push({
    kind: ctx.rng.weighted([
      ['round', 5],
      ['conifer', 2],
      ['bush', 2],
      ['poplar', 1],
    ] as const),
    x,
    y: f.y0,
    z,
    scale,
    rot: ctx.rng.range(0, Math.PI * 2),
    tint: ctx.rng.int(0, 5),
  });
}

// ---------------------------------------------------------------- residential

export function detachedHouse(f: LotFrame, ctx: BuildCtx): BuildingDraft {
  const { rng } = ctx;
  const parts: Primitive[] = [];
  const W = f.W;
  const D = f.D;
  const setback = rng.range(3, 4.2);
  const bw = clamp(rng.range(7, 9.5), 5, W - 3);
  const bd = clamp(rng.range(6.5, 8.5), 5, D - setback - 2.5);
  const room = (W - bw) / 2 - 1.2;
  const ou = room > 0 ? rng.range(-room, room) * 0.6 : 0;
  const floors = rng.chance(0.55) ? 2 : 1;
  const wallH = floors * 3 + 0.3;
  const wall = rng.pick(PASTEL);
  const roofC = rng.pick(ROOF);
  const u0 = ou - bw / 2;
  const u1 = ou + bw / 2;
  const v0 = setback;
  const v1 = setback + bd;
  const y = f.y0;
  parts.push(f.box(u0 - 0.1, u1 + 0.1, v0 - 0.1, v1 + 0.1, y, 0.35, C.concreteDark, 'concrete'));
  parts.push(f.box(u0, u1, v0, v1, y + 0.35, wallH - 0.35, wall, 'plaster', fac(rng, FS.House, 3, 3.1)));
  const ov = 0.45;
  const rh = rng.range(2.2, 3.1);
  const ridgeAlong = rng.chance(0.65);
  const roofShape = rng.chance(0.3) ? 'hip' : 'gable';
  parts.push(f.roof(roofShape, u0 - ov, u1 + ov, v0 - ov, v1 + ov, y + wallH, rh, ridgeAlong, roofC, 'roof'));
  if (rng.chance(0.55)) {
    const cu = u0 + bw * rng.range(0.2, 0.8);
    parts.push(f.box(cu - 0.35, cu + 0.35, v0 + bd * 0.55, v0 + bd * 0.55 + 0.7, y + wallH, rh * 0.9 + 0.6, darken(rng.pick(BRICK), 0.9), 'brick'));
  }
  // front door step and porch canopy
  const du = ou + rng.range(-bw / 4, bw / 4);
  parts.push(f.box(du - 0.9, du + 0.9, v0 - 1.0, v0, y, 0.18, C.concrete, 'concrete'));
  parts.push(f.box(du - 0.6, du + 0.6, v0 - 0.03, v0 + 0.02, y + 0.18, 2.1, darken(roofC, 0.8), 'wood'));
  if (rng.chance(0.5)) parts.push(f.box(du - 1.2, du + 1.2, v0 - 1.1, v0, y + 2.6, 0.15, darken(roofC, 0.9), 'roof'));
  // garage + driveway on the roomier side
  const leftRoom = u0 - -W / 2;
  const rightRoom = W / 2 - u1;
  const side = rightRoom > leftRoom ? 1 : -1;
  const free = Math.max(leftRoom, rightRoom);
  if (free > 4.2 && rng.chance(0.6)) {
    const gu0 = side > 0 ? u1 : u0 - 3.4;
    const gu1 = gu0 + 3.4;
    parts.push(f.box(gu0, gu1, v0 + 0.5, v0 + 6.2, y, 2.6, darken(wall, 0.93), 'plaster'));
    parts.push(f.roof('gable', gu0 - 0.2, gu1 + 0.2, v0 + 0.3, v0 + 6.4, y + 2.6, 1.1, false, roofC, 'roof'));
    parts.push(f.box(gu0 + 0.4, gu1 - 0.4, v0 + 0.45, v0 + 0.5, y, 2.1, C.white, 'paint'));
    ctx.details.push(f.box(gu0 + 0.2, gu1 - 0.2, 0, v0 + 0.5, y, 0.03, C.paving, 'paving'));
  } else {
    ctx.details.push(f.box(du - 0.6, du + 0.6, 0, v0 - 1.0, y, 0.03, C.path, 'paving'));
  }
  // front boundary: hedge or picket fence, with a gap for the path
  const gapU0 = du - 1.2;
  const gapU1 = du + 1.2;
  const hedge = rng.chance(0.5);
  for (const [a, b] of [
    [-W / 2 + 0.2, gapU0],
    [gapU1, W / 2 - 0.2],
  ] as const) {
    if (b - a < 0.8) continue;
    if (hedge) ctx.details.push(f.box(a, b, 0.25, 0.85, y, 0.8, C.hedge, 'foliage'));
    else ctx.details.push(f.box(a, b, 0.4, 0.5, y, 0.7, C.white, 'paint'));
  }
  if (D - v1 > 3) yardTree(f, ctx, rng.range(-W / 2 + 2, W / 2 - 2), rng.range(v1 + 1.5, D - 1.2), rng.range(0.7, 1.05));
  return { category: 'detached', floors, height: wallH + rh, parts, occupants: rng.int(1, 5), door: du };
}

export function terracedHouse(f: LotFrame, ctx: BuildCtx, wall: RGB, roofC: RGB, floors: number): BuildingDraft {
  const { rng } = ctx;
  const parts: Primitive[] = [];
  const W = f.W;
  const setback = 2.2;
  const bd = clamp(9.5, 6, f.D - setback - 1.5);
  const wallH = floors * 3 + 0.4;
  const y = f.y0;
  const u0 = -W / 2;
  const u1 = W / 2;
  const v0 = setback;
  const v1 = setback + bd;
  const c = mix(wall, rng.pick(BRICK), rng.range(0, 0.25));
  parts.push(f.box(u0, u1, v0, v1, y, wallH, c, 'brick', fac(rng, FS.House, 3, Math.min(2.8, W / 2))));
  parts.push(f.box(u0, u1, v0 - 0.12, v0, y + wallH - 0.3, 0.3, C.white, 'paint'));
  const rh = 2.6;
  parts.push(f.roof('gable', u0, u1, v0 - 0.35, v1 + 0.35, y + wallH, rh, true, roofC, 'roof'));
  if (rng.chance(0.35) && W > 4.5) {
    parts.push(f.box(-1, 1, v0 + 0.6, v0 + 2.2, y + wallH, 1.5, c, 'plaster', fac(rng, FS.House, 1.5, 2)));
    parts.push(f.roof('gable', -1.2, 1.2, v0 + 0.4, v0 + 2.4, y + wallH + 1.5, 0.8, false, roofC, 'roof'));
  }
  parts.push(f.box(u1 - 0.6, u1, v0 + bd * 0.5, v0 + bd * 0.5 + 0.7, y + wallH, rh + 0.4, darken(c, 0.85), 'brick'));
  const du = rng.chance(0.5) ? -W / 4 : W / 4;
  parts.push(f.box(du - 0.7, du + 0.7, v0 - 0.8, v0, y, 0.3, C.concrete, 'concrete'));
  parts.push(f.box(du - 0.5, du + 0.5, v0 - 0.03, v0 + 0.02, y + 0.3, 2.1, rng.pick(AWNING), 'paint'));
  ctx.details.push(f.box(u0 + 0.15, u1 - 0.15, 0.3, 0.4, y, 0.9, C.metalDark, 'metal'));
  if (rng.chance(0.4)) yardTree(f, ctx, 0, f.D - 1.4, rng.range(0.55, 0.8));
  return { category: 'terraced', floors, height: wallH + rh, parts, occupants: rng.int(2, 5) };
}

export function apartment(f: LotFrame, ctx: BuildCtx, minFloors: number, maxFloors: number, shops: boolean): BuildingDraft {
  const { rng } = ctx;
  const parts: Primitive[] = [];
  const floors = Math.max(3, Math.round(rng.int(minFloors, maxFloors) * ctx.heightScale));
  const fh = 3;
  const y = f.y0;
  const u0 = -f.W / 2 + 0.4;
  const u1 = f.W / 2 - 0.4;
  const v0 = 1.2;
  const v1 = f.D - clamp(f.D * 0.15, 1.5, 4);
  const wall = rng.chance(0.5) ? rng.pick(BRICK) : rng.pick(PASTEL);
  const H = floors * fh + (shops ? 0.8 : 0);
  if (shops) {
    parts.push(f.box(u0, u1, v0, v1, y, fh + 0.8, darken(wall, 0.85), 'plaster', fac(rng, FS.Shopfront, fh + 0.8, 4)));
    parts.push(f.box(u0, u1, v0, v1, y + fh + 0.8, H - fh - 0.8, wall, 'brick', fac(rng, FS.Punched, fh, 3.3)));
    parts.push(f.box(u0 + 0.3, u1 - 0.3, v0 - 1.1, v0, y + 3.0, 0.14, rng.pick(AWNING), 'paint'));
  } else {
    parts.push(f.box(u0, u1, v0, v1, y, H, wall, 'brick', fac(rng, FS.Punched, fh, 3.3)));
    const du = rng.range(-f.W / 6, f.W / 6);
    parts.push(f.box(du - 1.2, du + 1.2, v0 - 1.0, v0, y + 2.6, 0.18, C.concreteDark, 'concrete'));
  }
  // balconies on alternate bays of the street face
  const span = u1 - u0;
  const nb = Math.max(1, Math.floor(span / 3.3));
  const bayW = span / nb;
  const startFloor = 1;
  if (rng.chance(0.75)) {
    const rail = rng.chance(0.5) ? C.white : C.metalDark;
    for (let fl = startFloor; fl < floors; fl++) {
      const by = y + fl * fh + (shops ? 0.8 : 0);
      for (let b = 0; b < nb; b += 2) {
        const cu = u0 + bayW * (b + 0.5);
        parts.push(f.box(cu - 1.2, cu + 1.2, v0 - 0.9, v0, by, 0.15, C.concrete, 'concrete'));
        parts.push(f.box(cu - 1.2, cu + 1.2, v0 - 0.95, v0 - 0.85, by + 0.15, 0.9, rail, 'metal'));
      }
    }
  }
  flatRoof(f, rng, parts, u0, u1, v0, v1, y + H, wall);
  if (rng.chance(0.6)) parts.push(f.box(u0 + 1, u0 + 3.4, v1 - 3.6, v1 - 1, y + H, 2.4, darken(wall, 0.9), 'concrete'));
  const area = (u1 - u0) * (v1 - v0);
  return { category: 'apartment', floors, height: H + 0.6, parts, occupants: Math.round((area * floors) / 38) };
}

export function shops(f: LotFrame, ctx: BuildCtx): BuildingDraft {
  const { rng } = ctx;
  const parts: Primitive[] = [];
  const floors = rng.weighted([
    [1, 3],
    [2, 4],
    [3, 2],
  ] as const);
  const y = f.y0;
  const u0 = -f.W / 2 + 0.25;
  const u1 = f.W / 2 - 0.25;
  const v0 = 1.5;
  const v1 = Math.min(f.D - 1, v0 + rng.range(9, 13));
  const wall = rng.pick([...PASTEL, ...BRICK]);
  const H = 4.4 + (floors - 1) * 3.2;
  parts.push(f.box(u0, u1, v0, v1, y, 4.4, darken(wall, 0.92), 'plaster', fac(rng, FS.Shopfront, 4.4, rng.range(3.2, 4.4))));
  if (floors > 1) parts.push(f.box(u0, u1, v0, v1, y + 4.4, H - 4.4, wall, 'plaster', fac(rng, FS.Punched, 3.2, 3.1)));
  // striped awning, sign board (lit at night), cornice
  const aw = rng.pick(AWNING);
  parts.push(f.box(u0 + 0.4, u1 - 0.4, v0 - 1.4, v0, y + 3.0, 0.12, aw, 'paint'));
  parts.push(f.box(u0 + 0.4, u1 - 0.4, v0 - 1.45, v0 - 1.35, y + 2.6, 0.4, aw, 'paint'));
  const sw = Math.min(u1 - u0 - 1.5, rng.range(3, 6));
  parts.push(f.box(-sw / 2, sw / 2, v0 - 0.12, v0, y + 3.35, 0.7, rng.pick(SIGN), 'glow', fac(rng, FS.Glow, 1, 1)));
  parts.push(f.box(u0, u1, v0 - 0.2, v0, y + H - 0.3, 0.3, darken(wall, 0.75), 'concrete'));
  flatRoof(f, rng, parts, u0, u1, v0, v1, y + H, wall);
  ctx.props.push({ kind: 'bin', ...xz(f, u1 - 1, 0.5), y, rot: f.facing });
  return { category: 'commercial', floors, height: H + 0.6, parts, occupants: rng.int(3, 15) * floors };
}

const xz = (f: LotFrame, u: number, v: number) => {
  const [x, z] = f.pt(u, v);
  return { x, z };
};

// ---------------------------------------------------------------- downtown

export function office(f: LotFrame, ctx: BuildCtx): BuildingDraft {
  const { rng } = ctx;
  const parts: Primitive[] = [];
  const y = f.y0;
  const floors = Math.max(5, Math.round(rng.int(6, 13) * ctx.heightScale));
  const fh = 3.7;
  const body = rng.pick(OFFICE);
  const inset = rng.range(1, 2.5);
  const u0 = -f.W / 2 + inset;
  const u1 = f.W / 2 - inset;
  const v0 = inset + 1;
  const v1 = f.D - inset;
  // podium with lobby glazing
  const podH = fh * 1.3;
  parts.push(f.box(u0 - 0.6, u1 + 0.6, v0 - 0.6, v1 + 0.6, y, podH, darken(body, 0.8), 'concrete', fac(rng, FS.Shopfront, podH, 4.2)));
  const H = podH + (floors - 1) * fh;
  const style = rng.chance(0.6) ? FS.Curtain : FS.Punched;
  const setback = rng.chance(0.4) && floors > 8;
  const split = setback ? Math.round((floors - 1) * rng.range(0.55, 0.75)) : floors - 1;
  const lowH = split * fh;
  parts.push(f.box(u0, u1, v0, v1, y + podH, lowH, body, style === FS.Curtain ? 'glass' : 'concrete', fac(rng, style, fh, style === FS.Curtain ? 2.6 : 3)));
  let top = y + podH + lowH;
  let [a0, a1, b0, b1] = [u0, u1, v0, v1];
  if (setback) {
    const s = Math.min((u1 - u0) * 0.18, 3);
    [a0, a1, b0, b1] = [u0 + s, u1 - s, v0 + s, v1 - s];
    flatRoof(f, rng, parts, u0, u1, v0, v1, top, body, false);
    const hh = (floors - 1 - split) * fh;
    parts.push(f.box(a0, a1, b0, b1, top, hh, body, 'glass', fac(rng, style, fh, 2.6)));
    top += hh;
  }
  parts.push(f.box(a0 - 0.1, a1 + 0.1, b0 - 0.1, b1 + 0.1, top, 0.5, darken(body, 0.7), 'metal'));
  flatRoof(f, rng, parts, a0, a1, b0, b1, top + 0.5, body);
  return { category: 'office', floors, height: H + 1.1, parts, occupants: Math.round(((u1 - u0) * (v1 - v0) * floors) / 14) };
}

export function highrise(f: LotFrame, ctx: BuildCtx): BuildingDraft {
  const { rng } = ctx;
  const parts: Primitive[] = [];
  const y = f.y0;
  const central = clamp(1 - ctx.centrality / 0.35, 0, 1);
  const floors = Math.max(12, Math.round((rng.int(14, 22) + rng.range(0, 18) * central) * ctx.heightScale));
  const fh = 3.6;
  const body = rng.pick(OFFICE);
  const side = Math.min(f.W, f.D);
  const tw = clamp(side - rng.range(3, 6), 10, 30);
  const cu = 0;
  const cv = f.D / 2 + 0.5;
  // plaza paving and lobby
  ctx.details.push(f.box(-f.W / 2 + 0.2, f.W / 2 - 0.2, 0.2, f.D - 0.2, y, 0.04, C.plaza, 'paving'));
  parts.push(f.box(cu - tw / 2 - 1, cu + tw / 2 + 1, cv - tw / 2 - 1, cv + tw / 2 + 1, y, 6, darken(body, 0.65), 'concrete', fac(rng, FS.Shopfront, 6, 4)));
  let top = y + 6;
  const tiers = rng.int(1, 3);
  let w = tw;
  let remaining = floors - 2;
  for (let t = 0; t < tiers; t++) {
    const n = t === tiers - 1 ? remaining : Math.round(remaining * rng.range(0.45, 0.65));
    remaining -= n;
    const h = n * fh;
    parts.push(f.box(cu - w / 2, cu + w / 2, cv - w / 2, cv + w / 2, top, h, body, 'glass', fac(rng, FS.Curtain, fh, rng.range(2.2, 3))));
    top += h;
    parts.push(f.box(cu - w / 2 - 0.15, cu + w / 2 + 0.15, cv - w / 2 - 0.15, cv + w / 2 + 0.15, top, 0.6, darken(body, 0.6), 'metal'));
    top += 0.6;
    w *= rng.range(0.72, 0.85);
  }
  const crown = rng.int(0, 2);
  if (crown === 0) {
    parts.push(f.roof('pyramid', cu - w / 2, cu + w / 2, cv - w / 2, cv + w / 2, top, w * rng.range(0.5, 0.9), true, darken(body, 0.8), 'metal'));
  } else if (crown === 1) {
    parts.push(f.box(cu - w / 3, cu + w / 3, cv - w / 3, cv + w / 3, top, 3, darken(body, 0.7), 'metal'));
    parts.push(f.cyl(cu, cv, top + 3, 0.25, rng.range(8, 16), C.metal, 'metal', 'cylinder', 6));
  } else {
    flatRoof(f, rng, parts, cu - w / 2, cu + w / 2, cv - w / 2, cv + w / 2, top, body);
  }
  // aviation warning light
  const lightY = crown === 1 ? top + 3 + 8 : top + (crown === 0 ? w * 0.5 : 0.6);
  parts.push(f.box(cu - 0.3, cu + 0.3, cv - 0.3, cv + 0.3, lightY, 0.6, [1, 0.15, 0.1], 'glow', fac(rng, FS.Glow, 1, 1)));
  return { category: 'highrise', floors, height: lightY + 0.6 - y, parts, occupants: Math.round((tw * tw * floors) / 14) };
}

// ---------------------------------------------------------------- industrial

export function industrial(f: LotFrame, ctx: BuildCtx): BuildingDraft {
  const { rng } = ctx;
  const parts: Primitive[] = [];
  const y = f.y0;
  const wall = rng.pick(INDUSTRIAL);
  const H = rng.range(7, 10);
  const u0 = -f.W / 2 + 1.5;
  const u1 = f.W / 2 - 1.5;
  const v0 = 7;
  const v1 = f.D - 2;
  const hallW = Math.min(u1 - u0, rng.range(16, 34));
  const hu0 = rng.chance(0.5) ? u0 : u1 - hallW;
  const hu1 = hu0 + hallW;
  parts.push(f.box(hu0, hu1, v0, v1, y, H, wall, 'metal', fac(rng, FS.Industrial, H, 5)));
  const sawtooth = rng.chance(0.55);
  if (sawtooth) {
    const n = Math.max(2, Math.round((v1 - v0) / 6));
    const step = (v1 - v0) / n;
    for (let i = 0; i < n; i++) {
      parts.push(f.roof('wedge', hu0, hu1, v0 + i * step, v0 + (i + 1) * step, y + H, 2.2, true, darken(wall, 0.85), 'metal'));
    }
  } else {
    parts.push(f.roof('gable', hu0, hu1, v0, v1, y + H, 1.6, false, darken(wall, 0.8), 'metal'));
  }
  // loading doors on the street face
  const nd = Math.max(1, Math.floor(hallW / 6));
  for (let i = 0; i < nd; i++) {
    const cu = hu0 + (hallW / nd) * (i + 0.5);
    parts.push(f.box(cu - 1.6, cu + 1.6, v0 - 0.06, v0, y, 4.2, darken(wall, 0.55), 'metal'));
    parts.push(f.box(cu - 2, cu + 2, v0 - 1.5, v0, y + 4.4, 0.15, C.metalDark, 'metal'));
  }
  // office annex
  const restU0 = hu0 === u0 ? hu1 + 1 : u0;
  const restU1 = hu0 === u0 ? u1 : hu0 - 1;
  if (restU1 - restU0 > 7) {
    const aw = Math.min(restU1 - restU0, 10);
    const a0 = restU0;
    parts.push(f.box(a0, a0 + aw, v0 - 2, v0 + 8, y, 6.4, darken(wall, 1.08), 'concrete', fac(rng, FS.Punched, 3.2, 3)));
    flatRoof(f, rng, parts, a0, a0 + aw, v0 - 2, v0 + 8, y + 6.4, wall, false);
    // storage tanks / silos
    const tanks = rng.int(1, 3);
    for (let i = 0; i < tanks; i++) {
      const r = rng.range(1.6, 2.6);
      const tu = restU0 + r + 0.5 + i * (r * 2 + 0.8);
      if (tu + r > restU1) break;
      const tv = Math.min(v1 - r - 0.5, v0 + 12 + r);
      if (tv - r < v0 + 8.5) break;
      const th = rng.range(6, 12);
      parts.push(f.cyl(tu, tv, y, r, th, C.white, 'metal', 'cylinder', 16));
      parts.push(f.cyl(tu, tv, y + th, r, r * 0.5, C.metal, 'metal', 'dome', 16));
    }
  }
  // chimney
  if (rng.chance(0.6)) {
    const cu = clamp(hu0 + hallW * rng.range(0.2, 0.8), u0 + 1.5, u1 - 1.5);
    const ch = rng.range(16, 26);
    parts.push(f.cyl(cu, v1 - 2.2, y, 1.1, ch, darken(rng.pick(BRICK), 0.9), 'brick', 'cylinder', 12));
    parts.push(f.cyl(cu, v1 - 2.2, y + ch - 2, 1.15, 0.8, C.red, 'paint', 'cylinder', 12));
    parts.push(f.cyl(cu, v1 - 2.2, y + ch - 0.9, 1.15, 0.8, C.white, 'paint', 'cylinder', 12));
  }
  // shipping containers in the yard
  const nc = rng.int(0, 4);
  for (let i = 0; i < nc; i++) {
    const cu = rng.range(u0 + 3.2, u1 - 3.2);
    const cv = rng.range(1.8, v0 - 2);
    const stack = rng.chance(0.3) ? 2 : 1;
    for (let s = 0; s < stack; s++) parts.push(f.box(cu - 3, cu + 3, cv - 1.2, cv + 1.2, y + s * 2.6, 2.6, rng.pick(CONTAINER), 'metal'));
  }
  return { category: 'industrial', floors: 1, height: H + 2.2, parts, occupants: rng.int(20, 120) };
}

// ---------------------------------------------------------------- civic & services

export function hospital(f: LotFrame, ctx: BuildCtx): BuildingDraft {
  const { rng } = ctx;
  const parts: Primitive[] = [];
  const y = f.y0;
  const wall: RGB = [0.92, 0.93, 0.92];
  const floors = Math.round(rng.int(5, 8) * Math.max(0.7, ctx.heightScale));
  const fh = 3.4;
  const H = floors * fh;
  const u0 = -f.W / 2 + 2;
  const u1 = f.W / 2 - 2;
  const v0 = 6;
  const v1 = f.D - 2;
  const tw = Math.min(u1 - u0, 18);
  const tu0 = -tw / 2;
  const tu1 = tw / 2;
  const tv1 = Math.min(v1, v0 + 16);
  parts.push(f.box(u0, u1, v0, v1, y, 2 * fh, darken(wall, 0.97), 'plaster', fac(rng, FS.Punched, fh, 3)));
  flatRoof(f, rng, parts, u0, u1, v0, v1, y + 2 * fh, wall, false);
  parts.push(f.box(tu0, tu1, v0, tv1, y + 2 * fh, H - 2 * fh, wall, 'plaster', fac(rng, FS.Punched, fh, 2.8)));
  parts.push(f.box(tu0, tu1, v0 - 0.1, v0, y + 2 * fh, 0.5, C.signBlue, 'paint'));
  // helipad
  const top = y + H;
  flatRoof(f, rng, parts, tu0, tu1, v0, tv1, top, wall, false);
  const hc = (v0 + tv1) / 2;
  parts.push(f.cyl(0, hc, top, Math.min(tw, tv1 - v0) * 0.36, 0.12, C.concreteDark, 'concrete', 'cylinder', 24));
  parts.push(f.box(-1.3, -0.9, hc - 1.6, hc + 1.6, top + 0.12, 0.03, C.white, 'paint'));
  parts.push(f.box(0.9, 1.3, hc - 1.6, hc + 1.6, top + 0.12, 0.03, C.white, 'paint'));
  parts.push(f.box(-0.9, 0.9, hc - 0.2, hc + 0.2, top + 0.12, 0.03, C.white, 'paint'));
  // red cross sign on the street face
  const sy = top - 3.2;
  parts.push(f.box(-1.4, 1.4, v0 - 0.2, v0, sy + 0.9, 0.9, C.red, 'glow', fac(rng, FS.Glow, 1, 1)));
  parts.push(f.box(-0.45, 0.45, v0 - 0.2, v0, sy, 2.7, C.red, 'glow', fac(rng, FS.Glow, 1, 1)));
  // ambulance canopy
  parts.push(f.box(-5, 5, 1, v0, y + 3.6, 0.35, C.white, 'concrete'));
  for (const cu of [-4.6, 4.6]) parts.push(f.box(cu - 0.2, cu + 0.2, 1.2, 1.6, y, 3.6, C.metal, 'metal'));
  return { category: 'hospital', floors, height: H + 0.6, parts, occupants: rng.int(250, 600) };
}

export function policeStation(f: LotFrame, ctx: BuildCtx): BuildingDraft {
  const { rng } = ctx;
  const parts: Primitive[] = [];
  const y = f.y0;
  const wall: RGB = [0.7, 0.74, 0.8];
  const floors = rng.int(2, 3);
  const H = floors * 3.4;
  const u0 = -f.W / 2 + 1.5;
  const u1 = Math.min(f.W / 2 - 1.5, u0 + 26);
  const v0 = 4;
  const v1 = Math.min(f.D - 2, v0 + 16);
  parts.push(f.box(u0, u1, v0, v1, y, H, wall, 'concrete', fac(rng, FS.Punched, 3.4, 3)));
  parts.push(f.box(u0, u1, v0 - 0.15, v0, y + H - 1.1, 0.8, C.signBlue, 'glow', fac(rng, FS.Glow, 1, 1)));
  parts.push(f.box(-3, 3, v0 - 2.5, v0, y + 3.2, 0.3, C.white, 'concrete'));
  flatRoof(f, rng, parts, u0, u1, v0, v1, y + H, wall);
  parts.push(f.cyl(u1 - 2, v1 - 2, y + H, 0.15, 9, C.metal, 'metal', 'cylinder', 6));
  // flag pole and parking bays
  parts.push(f.cyl(u0 + 1, 1.2, y, 0.08, 9, C.white, 'metal', 'cylinder', 6));
  parts.push(f.box(u0 + 1.08, u0 + 2.6, 1.15, 1.25, y + 7.8, 1, C.signBlue, 'paint'));
  if (f.W / 2 - u1 > 5) ctx.details.push(f.box(u1 + 0.5, f.W / 2 - 0.5, 1, f.D - 1, y, 0.03, C.asphalt, 'asphalt'));
  return { category: 'police', floors, height: H + 0.6, parts, occupants: rng.int(30, 80) };
}

export function fireStation(f: LotFrame, ctx: BuildCtx): BuildingDraft {
  const { rng } = ctx;
  const parts: Primitive[] = [];
  const y = f.y0;
  const wall = rng.pick([BRICK[0], BRICK[5], BRICK[4]] as RGB[]);
  const H = 8;
  const bays = 3;
  const bw = bays * 4.6 + 2;
  const u0 = -Math.min(f.W / 2 - 1.5, bw / 2 + 3);
  const u1 = u0 + bw;
  const v0 = 6;
  const v1 = Math.min(f.D - 2, v0 + 15);
  parts.push(f.box(u0, u1, v0, v1, y, H, wall, 'brick', fac(rng, FS.Punched, 4, 4.6)));
  for (let i = 0; i < bays; i++) {
    const cu = u0 + 1 + 4.6 * (i + 0.5);
    parts.push(f.box(cu - 1.8, cu + 1.8, v0 - 0.08, v0, y, 3.9, C.red, 'paint'));
    parts.push(f.box(cu - 1.9, cu + 1.9, v0 - 0.1, v0, y + 3.9, 0.3, C.white, 'paint'));
  }
  parts.push(f.box(u0, u1, v0 - 0.15, v0, y + H - 1.5, 0.6, [1, 0.85, 0.5], 'glow', fac(rng, FS.Glow, 1, 1)));
  flatRoof(f, rng, parts, u0, u1, v0, v1, y + H, wall);
  // hose drying tower
  const tu = Math.min(u1 + 2.2, f.W / 2 - 2);
  parts.push(f.box(tu - 1.6, tu + 1.6, v1 - 4, v1 - 0.8, y, 15, darken(wall, 0.92), 'brick', fac(rng, FS.Punched, 5, 3)));
  parts.push(f.roof('pyramid', tu - 1.9, tu + 1.9, v1 - 4.3, v1 - 0.5, y + 15, 1.6, true, C.metalDark, 'metal'));
  ctx.details.push(f.box(u0, u1, 0.2, v0, y, 0.04, C.concrete, 'concrete'));
  return { category: 'fire', floors: 2, height: 16.6, parts, occupants: rng.int(15, 35) };
}

/** Town hall: classical portico, drum and dome, on its own plaza. */
export function townHall(f: LotFrame, ctx: BuildCtx): BuildingDraft {
  const { rng } = ctx;
  const parts: Primitive[] = [];
  const y = f.y0;
  const stone: RGB = [0.9, 0.86, 0.78];
  const W = Math.min(f.W * 0.62, 30);
  const v0 = f.D * 0.36;
  const v1 = Math.min(f.D - 3, v0 + 16);
  const H = 11;
  parts.push(f.box(-W / 2 - 1, W / 2 + 1, v0 - 1, v1 + 1, y, 1.1, darken(stone, 0.9), 'concrete'));
  parts.push(f.box(-W / 2, W / 2, v0, v1, y + 1.1, H, stone, 'plaster', fac(rng, FS.Punched, 5, 4)));
  flatRoof(f, rng, parts, -W / 2, W / 2, v0, v1, y + 1.1 + H, stone, false);
  // portico
  const pw = Math.min(W * 0.55, 14);
  const pv0 = v0 - 4;
  parts.push(f.box(-pw / 2 - 0.5, pw / 2 + 0.5, pv0 - 1.6, v0, y, 1.1, darken(stone, 0.9), 'concrete'));
  const cols = 6;
  for (let i = 0; i < cols; i++) {
    const cu = -pw / 2 + 0.5 + ((pw - 1) / (cols - 1)) * i;
    parts.push(f.cyl(cu, pv0 + 0.6, y + 1.1, 0.42, 8.6, C.white, 'plaster', 'cylinder', 10));
  }
  parts.push(f.box(-pw / 2, pw / 2, pv0, v0, y + 9.7, 1.2, stone, 'plaster'));
  parts.push(f.roof('gable', -pw / 2 - 0.2, pw / 2 + 0.2, pv0 - 0.2, v0, y + 10.9, 2.8, true, darken(stone, 0.95), 'plaster'));
  // drum + dome + lantern
  const dc = (v0 + v1) / 2;
  const top = y + 1.1 + H + 0.6;
  parts.push(f.cyl(0, dc, top, 5, 4, stone, 'plaster', 'cylinder', 20));
  parts.push(f.cyl(0, dc, top + 4, 5.3, 0.5, darken(stone, 0.85), 'concrete', 'cylinder', 20));
  parts.push(f.cyl(0, dc, top + 4.5, 5, 5, [0.42, 0.62, 0.56], 'metal', 'dome', 20));
  parts.push(f.cyl(0, dc, top + 9.3, 0.9, 2, stone, 'plaster', 'cylinder', 8));
  parts.push(f.cyl(0, dc, top + 11.3, 1, 1.6, [0.42, 0.62, 0.56], 'metal', 'cone', 8));
  // flag poles flanking the steps
  for (const cu of [-pw / 2 - 3, pw / 2 + 3]) {
    parts.push(f.cyl(cu, pv0 - 1, y, 0.08, 10, C.white, 'metal', 'cylinder', 6));
    parts.push(f.box(cu + 0.08, cu + 1.8, pv0 - 1.05, pv0 - 0.95, y + 8.8, 1.1, rng.pick(AWNING), 'paint'));
  }
  return { category: 'civic', floors: 2, height: top + 12.9 - y, parts, occupants: rng.int(60, 160) };
}

/** School building (L-shaped) — the grounds are laid out by the block generator. */
export function schoolBuilding(f: LotFrame, ctx: BuildCtx, maxV: number): BuildingDraft {
  const { rng } = ctx;
  const parts: Primitive[] = [];
  const y = f.y0;
  const wall = rng.pick(BRICK);
  const floors = rng.int(2, 3);
  const fh = 3.6;
  const H = floors * fh;
  const u0 = -f.W / 2 + 2;
  const u1 = f.W / 2 - 2;
  const v0 = 4;
  const v1 = v0 + 11;
  parts.push(f.box(u0, u1, v0, v1, y, H, wall, 'brick', fac(rng, FS.Punched, fh, 3.6)));
  parts.push(f.roof('hip', u0 - 0.4, u1 + 0.4, v0 - 0.4, v1 + 0.4, y + H, 2.6, true, rng.pick(ROOF), 'roof'));
  const wv1 = Math.min(maxV, v1 + 14);
  const wu0 = u0;
  parts.push(f.box(wu0, wu0 + 11, v1, wv1, y, H - fh, wall, 'brick', fac(rng, FS.Punched, fh, 3.6)));
  parts.push(f.roof('gable', wu0 - 0.4, wu0 + 11.4, v1, wv1 + 0.4, y + H - fh, 2.2, false, rng.pick(ROOF), 'roof'));
  // entrance canopy, clock gable, flag
  parts.push(f.box(-3, 3, v0 - 2.2, v0, y + 3.2, 0.3, C.white, 'concrete'));
  parts.push(f.roof('gable', -2.5, 2.5, v0 - 0.8, v0 + 1.2, y + H, 3.6, false, wall, 'brick'));
  parts.push(f.cyl(0, v0 - 0.85, y + H + 0.7, 0.8, 0.12, C.white, 'paint', 'cylinder', 12));
  parts.push(f.cyl(u0 + 1, 1.5, y, 0.08, 9, C.white, 'metal', 'cylinder', 6));
  parts.push(f.box(u0 + 1.08, u0 + 2.6, 1.45, 1.55, y + 7.8, 1, rng.pick(AWNING), 'paint'));
  return { category: 'school', floors, height: H + 3.6, parts, occupants: rng.int(250, 700) };
}

/**
 * Deterministic city generation: seed → City data. Each stage draws from its
 * own forked random stream, so the same seed and config always produce the
 * identical city.
 */
import type { CityConfig } from '../core/Config';
import { Rng } from '../core/Random';
import type { Block, Building, BuildingCategory, City, CityStats, District, Lot, Primitive, Prop, Rect, RGB, Side, Tree, Walkway } from './City';
import { SIDE_DIR, rectCx, rectCz, rectD, rectW } from './City';
import { gridLots, perimeterLots, splitRect } from './Blocks';
import type { LotSpec } from './Blocks';
import type { BuildCtx, BuildingDraft } from './Buildings';
import {
  apartment,
  detachedHouse,
  fireStation,
  highrise,
  hospital,
  industrial,
  office,
  policeStation,
  schoolBuilding,
  shops,
  terracedHouse,
  townHall,
} from './Buildings';
import { LotFrame, primitiveFootprint, unionRect } from './LotFrame';
import { BRICK, C, ROOF } from './Palette';
import { generatePark } from './Parks';
import { RoadNetwork } from './RoadNetwork';
import { makeTree, scatterTrees } from './Vegetation';
import { planZoning } from './Zoning';

export const CURB_H = 0.15;
const SURFACE_H = 0.015;
/** Height of lot surfaces, where buildings stand. */
export const LOT_Y = CURB_H + SURFACE_H;
const MARGIN = 26;

const AVENUES = ['Maple', 'Oak', 'Elm', 'Cedar', 'Birch', 'Willow', 'Chestnut', 'Linden', 'Aspen', 'Hazel', 'Juniper', 'Magnolia', 'Poplar', 'Rowan', 'Spruce', 'Laurel'];
const STREETS = ['Harbor', 'King', 'Queen', 'Market', 'Mill', 'Church', 'Station', 'Bridge', 'Garden', 'Park', 'High', 'Castle', 'Canal', 'Union', 'Victoria', 'Albion'];
const SURNAMES = ['Hartley', 'Okafor', 'Lindqvist', 'Moreau', 'Tanaka', 'Novak', 'Castillo', 'Byrne', 'Haddad', 'Kowalski', 'Ferreira', 'Patel', 'Engel', 'Sato', 'Murphy', 'Rossi'];
const SHOPS = ['Corner Bakery', 'Bloom Florist', 'Page & Quill Books', 'Bean There Café', 'Fresh Market', 'Hardware Co.', 'Tailor & Thread', 'Noodle Bar', 'Pharmacy', 'Bike Works', 'Vinyl Records', 'Deli & Co.', 'Toy Box', 'Gelato Lab', 'Opticians', 'Launderette'];
const CORP = ['Meridian', 'Summit', 'Atlas', 'Beacon', 'Crown', 'Harbor', 'Liberty', 'Pioneer', 'Sterling', 'Union', 'Granite', 'Northgate'];
const RES = ['Linden', 'Park', 'Riverside', 'Crescent', 'Garden', 'Harbor', 'Sunset', 'Maple', 'Orchard', 'Belvedere'];
const WORKS = ['Northfield', 'Ironside', 'Mill Lane', 'Riverside', 'Kettle', 'Anchor', 'Foxley', 'Brightwater'];

interface Ctx {
  cfg: CityConfig;
  roads: RoadNetwork;
  ground: Primitive[];
  details: Primitive[];
  trees: Tree[];
  props: Prop[];
  walkways: Walkway[];
  /** Door u (lot frame) chosen by the building recipe, by building id. */
  doorU: Map<number, number>;
  blocks: Block[];
  lots: Lot[];
  buildings: Building[];
  avenueNames: string[];
  streetNames: string[];
  counters: Map<string, number>;
}

const box = (rect: Rect, y: number, h: number, color: RGB, mat: Primitive['mat']): Primitive => ({
  shape: 'box',
  cx: rectCx(rect),
  cz: rectCz(rect),
  y,
  sx: rectW(rect),
  sy: h,
  sz: rectD(rect),
  ry: 0,
  color,
  mat,
});

const inset = (r: Rect, d: number): Rect => ({ x0: r.x0 + d, z0: r.z0 + d, x1: r.x1 - d, z1: r.z1 - d });

export function generateCity(cfg: CityConfig): City {
  const root = new Rng(cfg.seed);
  const nameRng = root.fork('names');
  const avenueNames = nameRng.shuffle([...AVENUES]).map((n) => `${n} ${nameRng.pick(['Avenue', 'Avenue', 'Road', 'Boulevard'])}`);
  const streetNames = nameRng.shuffle([...STREETS]).map((n) => `${n} ${nameRng.pick(['Street', 'Street', 'Lane', 'Way'])}`);
  const roads = RoadNetwork.grid(cfg, (axis, line) =>
    axis === 'x' ? (avenueNames[line % avenueNames.length] as string) : (streetNames[line % streetNames.length] as string),
  );
  const ctx: Ctx = {
    cfg,
    roads,
    ground: [],
    details: [],
    trees: [],
    props: [],
    walkways: [],
    doorU: new Map(),
    blocks: [],
    lots: [],
    buildings: [],
    avenueNames,
    streetNames,
    counters: new Map(),
  };

  const half = cfg.roadWidth / 2;
  const bounds: Rect = {
    x0: roads.nodeX(0) - half,
    z0: roads.nodeZ(0) - half,
    x1: roads.nodeX(cfg.blocksX) + half,
    z1: roads.nodeZ(cfg.blocksZ) + half,
  };
  const baseBounds = inset(bounds, -MARGIN);
  buildBase(ctx, bounds, baseBounds);
  buildRoadMarkings(ctx);

  const plan = planZoning(cfg.blocksX, cfg.blocksZ, root.fork('zoning'), cfg.parkRatio);
  const blockRng = root.fork('blocks');
  for (let j = 0; j < cfg.blocksZ; j++) {
    for (let i = 0; i < cfg.blocksX; i++) {
      const id = j * cfg.blocksX + i;
      const rect: Rect = {
        x0: roads.nodeX(i) + half,
        x1: roads.nodeX(i + 1) - half,
        z0: roads.nodeZ(j) + half,
        z1: roads.nodeZ(j + 1) - half,
      };
      const block: Block = {
        id,
        i,
        j,
        rect,
        inner: inset(rect, cfg.sidewalkWidth),
        district: plan.district[id] as District,
        kind: plan.kind[id] ?? 'buildings',
        lots: [],
      };
      ctx.blocks.push(block);
      const rng = blockRng.fork(`b${id}`);
      buildSidewalk(ctx, block);
      buildBlock(ctx, block, rng, plan.centrality[id] ?? 0.5, plan.specials.get(id));
      buildStreetFurniture(ctx, block, rng.fork('furniture'));
    }
  }

  // Countryside around the city on the diorama base.
  const mrng = root.fork('margin');
  const ring: Rect[] = [
    { x0: baseBounds.x0, x1: baseBounds.x1, z0: baseBounds.z0, z1: bounds.z0 - 2 },
    { x0: baseBounds.x0, x1: baseBounds.x1, z0: bounds.z1 + 2, z1: baseBounds.z1 },
    { x0: baseBounds.x0, x1: bounds.x0 - 2, z0: bounds.z0 - 2, z1: bounds.z1 + 2 },
    { x0: bounds.x1 + 2, x1: baseBounds.x1, z0: bounds.z0 - 2, z1: bounds.z1 + 2 },
  ];
  for (const r of ring) {
    scatterTrees(mrng, ctx.trees, inset(r, 1.5), 0.1, Math.round((rectW(r) * rectD(r)) / 70), 4, [], [], [
      ['round', 4],
      ['conifer', 5],
      ['poplar', 1],
      ['bush', 1],
    ], [0.9, 1.6]);
  }

  placeDoors(ctx);

  return {
    config: { ...cfg },
    seed: cfg.seed,
    roads,
    blocks: ctx.blocks,
    lots: ctx.lots,
    buildings: ctx.buildings,
    ground: ctx.ground,
    details: ctx.details,
    trees: ctx.trees,
    props: ctx.props,
    walkways: ctx.walkways,
    bounds,
    baseBounds,
    curbHeight: CURB_H,
    stats: computeStats(ctx),
  };
}

// ---------------------------------------------------------------- base & roads

function buildBase(ctx: Ctx, bounds: Rect, base: Rect): void {
  const g = ctx.ground;
  g.push({ ...box(inset(base, -1.6), -6.2, 1.6, C.plinth, 'wood'), noBottom: false });
  g.push(box(base, -4.6, 4.55, C.soil, 'soil'));
  // a wooden frame around the top edge, like a model-railway baseboard
  const lip = 0.7;
  const ly = -0.85;
  const lh = 1.05;
  g.push(box({ x0: base.x0 - lip, x1: base.x1 + lip, z0: base.z0 - lip, z1: base.z0 }, ly, lh, C.plinth, 'wood'));
  g.push(box({ x0: base.x0 - lip, x1: base.x1 + lip, z0: base.z1, z1: base.z1 + lip }, ly, lh, C.plinth, 'wood'));
  g.push(box({ x0: base.x0 - lip, x1: base.x0, z0: base.z0, z1: base.z1 }, ly, lh, C.plinth, 'wood'));
  g.push(box({ x0: base.x1, x1: base.x1 + lip, z0: base.z0, z1: base.z1 }, ly, lh, C.plinth, 'wood'));
  g.push(box(bounds, -0.05, 0.05, C.asphalt, 'asphalt'));
  const gh = 0.15;
  g.push(box({ x0: base.x0, x1: base.x1, z0: base.z0, z1: bounds.z0 }, -0.05, gh, C.grass, 'grass'));
  g.push(box({ x0: base.x0, x1: base.x1, z0: bounds.z1, z1: base.z1 }, -0.05, gh, C.grass, 'grass'));
  g.push(box({ x0: base.x0, x1: bounds.x0, z0: bounds.z0, z1: bounds.z1 }, -0.05, gh, C.grass, 'grass'));
  g.push(box({ x0: bounds.x1, x1: base.x1, z0: bounds.z0, z1: bounds.z1 }, -0.05, gh, C.grass, 'grass'));
}

function buildRoadMarkings(ctx: Ctx): void {
  const { roads, cfg, ground: g } = ctx;
  const half = cfg.roadWidth / 2;
  const laneSpan = cfg.laneWidth * cfg.lanesPerDirection;
  const mh = 0.012;
  const zebraLen = 2.8;
  const stopAt = 3.6;
  for (const seg of roads.segments) {
    const a = roads.nodes[seg.a];
    const b = roads.nodes[seg.b];
    if (!a || !b) continue;
    const alongX = seg.axis === 'x';
    // s: distance along the segment from a's intersection edge; t: lateral offset (+ = right of a→b)
    const s0 = (alongX ? a.x : a.z) + half;
    const s1 = (alongX ? b.x : b.z) - half;
    const c = alongX ? a.z : a.x;
    const put = (sa: number, sb: number, ta: number, tb: number, col: RGB) => {
      // right of travel along +x is +z; along +z it is −x
      const r: Rect = alongX
        ? { x0: sa, x1: sb, z0: c + Math.min(ta, tb), z1: c + Math.max(ta, tb) }
        : { z0: sa, z1: sb, x0: c - Math.max(ta, tb), x1: c - Math.min(ta, tb) };
      g.push(box(r, 0, mh, col, 'paint'));
    };
    // centre dashes
    for (let s = s0 + stopAt + 1.5; s + 3 < s1 - stopAt - 1.5; s += 6) put(s, s + 3, -0.08, 0.08, C.markingYellow);
    // edge lines
    put(s0 + zebraLen + 0.6, s1 - zebraLen - 0.6, laneSpan, laneSpan + 0.12, C.markingWhite);
    put(s0 + zebraLen + 0.6, s1 - zebraLen - 0.6, -laneSpan - 0.12, -laneSpan, C.markingWhite);
    // zebra crossings at both ends
    for (const [za, zb] of [
      [s0 + 0.3, s0 + 0.3 + zebraLen],
      [s1 - 0.3 - zebraLen, s1 - 0.3],
    ] as const) {
      for (let t = -half + 0.7; t + 0.5 <= half - 0.6; t += 1.0) put(za, zb, t, t + 0.5, C.markingWhite);
    }
    // stop lines: traffic a→b keeps right (+t) and stops before b; b→a keeps left (−t) and stops before a
    put(s1 - stopAt - 0.4, s1 - stopAt, 0.15, laneSpan, C.markingWhite);
    put(s0 + stopAt, s0 + stopAt + 0.4, -laneSpan, -0.15, C.markingWhite);
  }
}

function buildSidewalk(ctx: Ctx, block: Block): void {
  const r = block.rect;
  const k = 0.25;
  const g = ctx.ground;
  g.push(box(inset(r, k), 0, CURB_H, C.sidewalk, 'paving'));
  g.push(box({ x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z0 + k }, 0, CURB_H + 0.01, C.curb, 'concrete'));
  g.push(box({ x0: r.x0, x1: r.x1, z0: r.z1 - k, z1: r.z1 }, 0, CURB_H + 0.01, C.curb, 'concrete'));
  g.push(box({ x0: r.x0, x1: r.x0 + k, z0: r.z0 + k, z1: r.z1 - k }, 0, CURB_H + 0.01, C.curb, 'concrete'));
  g.push(box({ x0: r.x1 - k, x1: r.x1, z0: r.z0 + k, z1: r.z1 - k }, 0, CURB_H + 0.01, C.curb, 'concrete'));
  const surface: Record<District, RGB> = {
    downtown: C.plaza,
    commercial: C.paving,
    residential: C.lawn,
    industrial: C.concrete,
  };
  let col = surface[block.district];
  let mat: Primitive['mat'] = block.district === 'residential' ? 'grass' : block.district === 'industrial' ? 'concrete' : 'paving';
  if (block.kind === 'park' || block.kind === 'school') {
    col = C.grass;
    mat = 'grass';
  } else if (block.kind === 'civic-plaza') {
    col = C.plaza;
    mat = 'paving';
  }
  g.push(box(block.inner, CURB_H, SURFACE_H, col, mat));
}

// ---------------------------------------------------------------- blocks

function streetFor(ctx: Ctx, block: Block, side: Side): string {
  if (side === 0) return ctx.streetNames[(block.i + 1) % ctx.streetNames.length] as string;
  if (side === 2) return ctx.streetNames[block.i % ctx.streetNames.length] as string;
  if (side === 1) return ctx.avenueNames[(block.j + 1) % ctx.avenueNames.length] as string;
  return ctx.avenueNames[block.j % ctx.avenueNames.length] as string;
}

function addressFor(ctx: Ctx, block: Block, rect: Rect, side: Side): string {
  const along = side === 1 || side === 3 ? rectCx(rect) - ctx.roads.nodeX(0) : rectCz(rect) - ctx.roads.nodeZ(0);
  const odd = side === 1 || side === 0 ? 1 : 0;
  const n = Math.max(1, Math.floor(along / 7) * 2 + odd);
  return `${n} ${streetFor(ctx, block, side)}`;
}

function nextCounter(ctx: Ctx, key: string): number {
  const n = (ctx.counters.get(key) ?? 0) + 1;
  ctx.counters.set(key, n);
  return n;
}

function nameFor(ctx: Ctx, rng: Rng, cat: BuildingCategory, block: Block, front: Side): string {
  switch (cat) {
    case 'detached':
    case 'terraced':
      return `The ${rng.pick(SURNAMES)} residence`;
    case 'apartment':
      return `${rng.pick(RES)} ${rng.pick(['Court', 'House', 'Apartments', 'Residences', 'Mansions'])}`;
    case 'commercial':
      return rng.pick(SHOPS);
    case 'office':
      return `${rng.pick(CORP)} ${rng.pick(['House', 'Plaza', 'Centre', 'Building', 'Exchange'])}`;
    case 'highrise':
      return `${rng.pick(CORP)} Tower`;
    case 'industrial':
      return `${rng.pick(WORKS)} ${rng.pick(['Works', 'Foundry', 'Logistics', 'Brewery', 'Textiles', 'Depot'])}`;
    case 'school':
      return `${streetFor(ctx, block, front).split(' ')[0] ?? 'City'} Primary School`;
    case 'hospital':
      return rng.pick(['City General Hospital', "St. Mary's Hospital", 'Riverside Infirmary']);
    case 'police':
      return `Police Precinct No. ${nextCounter(ctx, 'police')}`;
    case 'fire':
      return `Fire Station No. ${nextCounter(ctx, 'fire')}`;
    case 'civic':
      return 'Town Hall';
  }
}

function addBuilding(ctx: Ctx, block: Block, spec: LotSpec, rng: Rng, make: (f: LotFrame, bc: BuildCtx) => BuildingDraft, centrality: number): Building {
  const lot: Lot = { id: ctx.lots.length, blockId: block.id, rect: spec.rect, front: spec.front, district: block.district, buildingId: null };
  ctx.lots.push(lot);
  block.lots.push(lot.id);
  const frame = new LotFrame(spec.rect, spec.front, LOT_Y);
  const bc: BuildCtx = { rng, heightScale: ctx.cfg.heightScale, centrality, trees: ctx.trees, details: ctx.details, props: ctx.props };
  const draft = make(frame, bc);
  const b: Building = {
    id: ctx.buildings.length,
    lotId: lot.id,
    blockId: block.id,
    category: draft.category,
    district: block.district,
    name: nameFor(ctx, rng, draft.category, block, spec.front),
    address: addressFor(ctx, block, spec.rect, spec.front),
    floors: draft.floors,
    height: draft.height,
    footprint: unionRect(draft.parts.map(primitiveFootprint)),
    front: spec.front,
    parts: draft.parts,
    occupants: draft.occupants,
    door: { x: 0, z: 0 },
  };
  if (draft.door !== undefined) ctx.doorU.set(b.id, draft.door);
  lot.buildingId = b.id;
  ctx.buildings.push(b);
  return b;
}

function buildBlock(ctx: Ctx, block: Block, rng: Rng, centrality: number, special: string | undefined): void {
  const inner = block.inner;
  if (block.kind === 'park') {
    const first = ctx.walkways.length;
    generatePark(inner, LOT_Y, rng, ctx);
    for (let k = first; k < ctx.walkways.length; k++) (ctx.walkways[k] as Walkway).block = block.id;
    return;
  }
  if (block.kind === 'civic-plaza') {
    buildCivicPlaza(ctx, block, rng, centrality);
    return;
  }
  if (block.kind === 'school') {
    buildSchool(ctx, block, rng, centrality);
    return;
  }

  let specs: LotSpec[];
  let courtyard: Rect | null = null;
  let make: (spec: LotSpec, r: Rng) => (f: LotFrame, bc: BuildCtx) => BuildingDraft;

  if (special) {
    const alongX = rng.chance(0.5);
    const [a, b] = splitRect(inner, rng.range(0.48, 0.56), alongX);
    const pickFront = (r: Rect): Side => rng.pick(([0, 1, 2, 3] as Side[]).filter((s) => touches(r, inner, s)));
    specs = [
      { rect: a, front: pickFront(a) },
      { rect: b, front: pickFront(b) },
    ];
    const specialMake = special === 'hospital' ? hospital : special === 'police' ? policeStation : fireStation;
    let first = true;
    make = () => {
      if (first) {
        first = false;
        return specialMake;
      }
      return block.district === 'commercial' ? (f, bc) => apartment(f, bc, 4, 7, true) : (f, bc) => apartment(f, bc, 3, 5, false);
    };
  } else if (block.district === 'downtown') {
    const [nx, nz] = rng.pick([
      [1, 1],
      [2, 1],
      [1, 2],
      [2, 2],
      [2, 2],
    ] as const);
    specs = gridLots(inner, nx, nz, rng);
    const pTower = Math.max(0.25, Math.min(0.85, 1 - centrality / 0.4));
    make = (spec, r) => (Math.min(rectW(spec.rect), rectD(spec.rect)) >= 18 && r.chance(pTower) ? highrise : office);
  } else if (block.district === 'commercial') {
    const res = perimeterLots(inner, rng.range(15, 18), rng.range(10, 14), rng);
    specs = res.lots;
    courtyard = res.courtyard;
    make = (_spec, r) => (r.chance(0.55) ? shops : (f, bc) => apartment(f, bc, 4, 7, r.chance(0.4)));
  } else if (block.district === 'industrial') {
    const [ix, iz] = rng.pick([
      [1, 1],
      [2, 1],
      [1, 2],
    ] as const);
    specs = gridLots(inner, ix, iz, rng, 0.05);
    make = () => industrial;
  } else {
    // residential: detached streets, terraced rows, or a few low apartment blocks
    const style = rng.weighted([
      ['detached', 5],
      ['terraced', 3],
      ['apartments', centrality < 0.55 ? 2 : 0.5],
    ] as const);
    if (style === 'detached') {
      const res = perimeterLots(inner, rng.range(14.5, 16), rng.range(13, 15), rng);
      specs = res.lots;
      courtyard = res.courtyard;
      make = () => detachedHouse;
    } else if (style === 'terraced') {
      const res = perimeterLots(inner, 14, rng.range(6, 7), rng, 0.04);
      specs = res.lots;
      courtyard = res.courtyard;
      const wall = rng.pick(BRICK);
      const roofC = rng.pick(ROOF);
      const floors = rng.int(2, 3);
      make = () => (f, bc) => terracedHouse(f, bc, wall, roofC, floors);
    } else {
      const res = perimeterLots(inner, 16, rng.range(14, 20), rng);
      specs = res.lots;
      courtyard = res.courtyard;
      make = () => (f, bc) => apartment(f, bc, 3, 5, false);
    }
  }

  for (const spec of specs) {
    const r = rng.fork(`lot${ctx.lots.length}`);
    addBuilding(ctx, block, spec, r, make(spec, r), centrality);
  }

  if (courtyard) buildCourtyard(ctx, block, courtyard, rng.fork('court'));
}

function touches(r: Rect, inner: Rect, s: Side): boolean {
  const e = 1e-6;
  return s === 0 ? Math.abs(r.x1 - inner.x1) < e : s === 1 ? Math.abs(r.z1 - inner.z1) < e : s === 2 ? Math.abs(r.x0 - inner.x0) < e : Math.abs(r.z0 - inner.z0) < e;
}

function buildCourtyard(ctx: Ctx, block: Block, court: Rect, rng: Rng): void {
  const y = LOT_Y;
  const free = inset(court, 0.8);
  if (rectW(free) < 3 || rectD(free) < 3) return;
  const blocked = ctx.buildings.filter((b) => b.blockId === block.id).map((b) => ({ rect: b.footprint, pad: 1.2 }));
  if (block.district === 'commercial' && rng.chance(0.5) && rectW(free) > 10 && rectD(free) > 8) {
    // small parking lot
    ctx.details.push(box(free, y, 0.02, C.asphalt, 'asphalt'));
    const alongX = rectW(free) >= rectD(free);
    const len = alongX ? rectW(free) : rectD(free);
    for (let s = 0.5; s < len - 0.5; s += 2.6) {
      const r: Rect = alongX
        ? { x0: free.x0 + s, x1: free.x0 + s + 0.1, z0: free.z0 + 0.3, z1: free.z0 + 4.8 }
        : { z0: free.z0 + s, z1: free.z0 + s + 0.1, x0: free.x0 + 0.3, x1: free.x0 + 4.8 };
      ctx.details.push(box(r, y + 0.02, 0.008, C.markingWhite, 'paint'));
    }
    return;
  }
  if (block.district === 'commercial') ctx.details.push(box(free, y, 0.02, C.lawn, 'grass'));
  scatterTrees(rng, ctx.trees, free, y, Math.round((rectW(free) * rectD(free)) / 40), 3.4, [], blocked, [
    ['round', 5],
    ['bush', 3],
    ['conifer', 2],
  ], [0.6, 1.0]);
}

function buildCivicPlaza(ctx: Ctx, block: Block, rng: Rng, centrality: number): void {
  const front = rng.int(0, 3) as Side;
  const spec: LotSpec = { rect: block.inner, front };
  const hall = addBuilding(ctx, block, spec, rng.fork('hall'), townHall, centrality);
  const f = new LotFrame(block.inner, front, LOT_Y);
  const y = LOT_Y;
  // fountain on the forecourt
  const [fx, fz] = f.pt(0, 5.5);
  ctx.details.push({ shape: 'cylinder', cx: fx, cz: fz, y, sx: 7, sy: 0.6, sz: 7, ry: 0, color: C.concrete, mat: 'concrete', segments: 24 });
  ctx.details.push({ shape: 'cylinder', cx: fx, cz: fz, y: y + 0.05, sx: 6.2, sy: 0.5, sz: 6.2, ry: 0, color: C.water, mat: 'water', segments: 24 });
  ctx.details.push({ shape: 'cylinder', cx: fx, cz: fz, y: y + 0.5, sx: 0.8, sy: 1.6, sz: 0.8, ry: 0, color: C.white, mat: 'plaster', segments: 10 });
  ctx.details.push({ shape: 'cylinder', cx: fx, cz: fz, y: y + 2.1, sx: 2.2, sy: 0.25, sz: 2.2, ry: 0, color: C.white, mat: 'plaster', segments: 16 });
  // avenues of trees in planters with benches between
  for (const side of [-1, 1]) {
    for (let v = 3; v < f.D - 3; v += 6.5) {
      const u = side * (f.W / 2 - 2.5);
      const [x, z] = f.pt(u, v);
      if (x > hall.footprint.x0 - 2 && x < hall.footprint.x1 + 2 && z > hall.footprint.z0 - 2 && z < hall.footprint.z1 + 2) continue;
      ctx.details.push({ shape: 'box', cx: x, cz: z, y, sx: 1.8, sy: 0.45, sz: 1.8, ry: 0, color: C.concrete, mat: 'concrete' });
      ctx.trees.push(makeTree(rng, x, y + 0.45, z, 'round', rng.range(0.8, 1.0)));
      const [bx, bz] = f.pt(u - side * 1.8, v + 3.2);
      ctx.props.push({ kind: 'bench', x: bx, y, z: bz, rot: f.facing + (side > 0 ? Math.PI / 2 : -Math.PI / 2) });
    }
  }
}

function buildSchool(ctx: Ctx, block: Block, rng: Rng, centrality: number): void {
  const front = rng.int(0, 3) as Side;
  const f = new LotFrame(block.inner, front, LOT_Y);
  const fieldV0 = 17;
  addBuilding(ctx, block, { rect: block.inner, front }, rng.fork('school'), (fr, bc) => schoolBuilding(fr, bc, 29), centrality);
  const sch = ctx.buildings[ctx.buildings.length - 1] as Building;
  // sports field with a running track beside the wing
  const y = LOT_Y;
  const u0 = -f.W / 2 + 1.5;
  const u1 = f.W / 2 - 1.5;
  const fu0 = u0 + 13.5;
  const fu1 = u1;
  const fv1 = f.D - 1.5;
  const fieldBox = (a: number, b: number, c: number, d: number, yy: number, h: number, col: RGB, mat: Primitive['mat']) =>
    ctx.details.push(f.box(a, b, c, d, yy, h, col, mat));
  fieldBox(fu0, fu1, fieldV0, fv1, y, 0.02, C.track, 'rubber');
  fieldBox(fu0 + 2, fu1 - 2, fieldV0 + 2, fv1 - 2, y + 0.02, 0.01, C.field, 'grass');
  const mu = (fu0 + fu1) / 2;
  fieldBox(mu - 0.06, mu + 0.06, fieldV0 + 2.3, fv1 - 2.3, y + 0.03, 0.005, C.markingWhite, 'paint');
  fieldBox(fu0 + 2.3, fu1 - 2.3, fieldV0 + 2.3, fieldV0 + 2.42, y + 0.03, 0.005, C.markingWhite, 'paint');
  fieldBox(fu0 + 2.3, fu1 - 2.3, fv1 - 2.42, fv1 - 2.3, y + 0.03, 0.005, C.markingWhite, 'paint');
  const [gx, gz] = f.pt(mu, (fieldV0 + fv1) / 2);
  ctx.details.push({ shape: 'cylinder', cx: gx, cz: gz, y: y + 0.03, sx: 4, sy: 0.005, sz: 4, ry: 0, color: C.markingWhite, mat: 'paint', segments: 20 });
  ctx.details.push({ shape: 'cylinder', cx: gx, cz: gz, y: y + 0.031, sx: 3.7, sy: 0.006, sz: 3.7, ry: 0, color: C.field, mat: 'grass', segments: 20 });
  // goals
  for (const v of [fieldV0 + 2.6, fv1 - 2.6]) {
    fieldBox(mu - 2, mu - 1.85, v - 0.08, v + 0.08, y, 1.6, C.white, 'paint');
    fieldBox(mu + 1.85, mu + 2, v - 0.08, v + 0.08, y, 1.6, C.white, 'paint');
    fieldBox(mu - 2, mu + 2, v - 0.08, v + 0.08, y + 1.6, 0.15, C.white, 'paint');
  }
  // playground behind the wing
  const pv0 = 30.5;
  if (f.D - 1.5 - pv0 > 4) {
    fieldBox(u0, u0 + 11, pv0, f.D - 1.5, y, 0.04, C.sand, 'sand');
    fieldBox(u0 + 1, u0 + 1.3, pv0 + 1, pv0 + 4, y, 1.8, [0.95, 0.35, 0.25], 'paint');
    fieldBox(u0 + 5, u0 + 9, pv0 + 2, pv0 + 2.2, y + 2, 0.15, [0.2, 0.45, 0.8], 'paint');
    fieldBox(u0 + 5, u0 + 5.15, pv0 + 2, pv0 + 2.2, y, 2, C.metalDark, 'metal');
    fieldBox(u0 + 8.85, u0 + 9, pv0 + 2, pv0 + 2.2, y, 2, C.metalDark, 'metal');
  }
  // trees along the street edge of the grounds
  for (let u = -f.W / 2 + 2; u < f.W / 2 - 1; u += 5.5) {
    const [x, z] = f.pt(u, 1.6);
    if (x > sch.footprint.x0 - 2 && x < sch.footprint.x1 + 2 && z > sch.footprint.z0 - 2 && z < sch.footprint.z1 + 2) continue;
    ctx.trees.push(makeTree(rng, x, y, z, 'round', rng.range(0.75, 0.95)));
  }
}

// ---------------------------------------------------------------- street furniture

function buildStreetFurniture(ctx: Ctx, block: Block, rng: Rng): void {
  const r = block.rect;
  const W = rectW(r);
  const D = rectD(r);
  const treeP: Record<District, number> = { downtown: 0.45, commercial: 0.55, residential: 0.85, industrial: 0.25 };
  const pTree = block.kind === 'park' ? 0 : block.kind === 'school' || block.kind === 'civic-plaza' ? 0.5 : treeP[block.district];
  const hydrantSide = rng.int(0, 3);
  for (let s = 0 as Side; s < 4; s = (s + 1) as Side) {
    const [dx, dz] = SIDE_DIR[s] as readonly [number, number];
    const len = dx === 0 ? W : D;
    // point at distance t along the side (clockwise-agnostic) and inward offset o
    const at = (t: number, o: number): [number, number] => {
      if (dx !== 0) {
        const x = dx > 0 ? r.x1 - o : r.x0 + o;
        return [x, r.z0 + t];
      }
      const z = dz > 0 ? r.z1 - o : r.z0 + o;
      return [r.x0 + t, z];
    };
    const facing = Math.atan2(-dz, dx);
    const n = Math.max(2, Math.round((len - 10) / 17) + 1);
    for (let k = 0; k < n; k++) {
      const t = 5 + ((len - 10) * k) / (n - 1);
      const [x, z] = at(t, 0.55);
      ctx.props.push({ kind: 'lamp', x, y: CURB_H, z, rot: facing });
      if (k < n - 1 && rng.chance(pTree)) {
        const tt = t + (len - 10) / (n - 1) / 2;
        const [tx, tz] = at(tt, 1.5);
        ctx.details.push({ shape: 'box', cx: tx, cz: tz, y: CURB_H, sx: 1.3, sy: 0.02, sz: 1.3, ry: 0, color: C.soilDark, mat: 'soil' });
        ctx.trees.push(makeTree(rng, tx, CURB_H, tz, rng.chance(0.8) ? 'round' : 'poplar', rng.range(0.7, 0.9)));
      }
    }
    if (s === hydrantSide) {
      const [x, z] = at(rng.range(8, len - 8), 0.7);
      ctx.props.push({ kind: 'hydrant', x, y: CURB_H, z, rot: facing });
    }
  }
}

// ---------------------------------------------------------------- doors

/**
 * Puts each building's entrance on its front wall (the frontmost tall part), at a spot that a
 * straight path from the sidewalk reaches without passing trees, fountains, hedges or planters.
 */
function placeDoors(ctx: Ctx): void {
  const byBlock = new Map<number, { trees: [number, number][]; rects: Rect[] }>();
  const bucket = (x: number, z: number) => {
    for (const b of ctx.blocks) {
      if (x >= b.rect.x0 && x <= b.rect.x1 && z >= b.rect.z0 && z <= b.rect.z1) {
        let o = byBlock.get(b.id);
        if (!o) byBlock.set(b.id, (o = { trees: [], rects: [] }));
        return o;
      }
    }
    return null;
  };
  for (const t of ctx.trees) bucket(t.x, t.z)?.trees.push([t.x, t.z]);
  for (const d of ctx.details) if (d.sy >= 0.3) bucket(d.cx, d.cz)?.rects.push(primitiveFootprint(d));
  for (const p of ctx.props) if (p.kind === 'bench') bucket(p.x, p.z)?.rects.push({ x0: p.x - 0.9, x1: p.x + 0.9, z0: p.z - 0.9, z1: p.z + 0.9 });
  for (const b of ctx.buildings) {
    const lot = ctx.lots[b.lotId] as Lot;
    const obs = byBlock.get(b.blockId) ?? { trees: [], rects: [] };
    const own = b.parts.filter((p) => p.sy >= 0.3 && p.sy < 2).map(primitiveFootprint);
    const tall = b.parts.filter((p) => p.sy >= 2);
    const T = tall.length ? unionRect(tall.map(primitiveFootprint)) : b.footprint;
    const [dx, dz] = SIDE_DIR[lot.front] as readonly [number, number];
    const r = lot.rect;
    // world point at lot-frame (u across the frontage, v depth from the street edge)
    const fx = rectCx(r) + (dx * rectW(r)) / 2;
    const fz = rectCz(r) + (dz * rectD(r)) / 2;
    const pt = (u: number, v: number): [number, number] => [fx - dx * v + dz * u, fz - dz * v - dx * u];
    const edge = dx > 0 ? r.x1 : dx < 0 ? r.x0 : dz > 0 ? r.z1 : r.z0;
    const face = dx > 0 ? T.x1 : dx < 0 ? T.x0 : dz > 0 ? T.z1 : T.z0;
    const vFront = Math.max(0, Math.abs(edge - face));
    const uOf = (x: number, z: number) => (x - fx) * dz - (z - fz) * dx;
    const ua = uOf(T.x0, T.z0);
    const ub = uOf(T.x1, T.z1);
    const uMin = Math.min(ua, ub) + 0.8;
    const uMax = Math.max(ua, ub) - 0.8;
    const pref = ctx.doorU.get(b.id) ?? (ua + ub) / 2;
    const clear = (u: number) => {
      for (let v = -0.75; v <= vFront; v += 0.25) {
        const [x, z] = pt(u, v);
        for (const [tx, tz] of obs.trees) if (Math.hypot(tx - x, tz - z) < 0.6) return false;
        for (const q of obs.rects) if (x > q.x0 - 0.35 && x < q.x1 + 0.35 && z > q.z0 - 0.35 && z < q.z1 + 0.35) return false;
        for (const q of own) if (x > q.x0 - 0.3 && x < q.x1 + 0.3 && z > q.z0 - 0.3 && z < q.z1 + 0.3) return false;
      }
      return true;
    };
    let u = pref;
    if (!ctx.doorU.has(b.id) || !clear(pref)) {
      for (let k = 0; k < 40; k++) {
        const c = pref + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.75;
        if (c < uMin || c > uMax) continue;
        if (clear(c)) {
          u = c;
          break;
        }
      }
    }
    const [x, z] = pt(u, vFront);
    b.door = { x, z };
  }
}

// ---------------------------------------------------------------- stats

function computeStats(ctx: Ctx): CityStats {
  const s: CityStats = { buildingsByCategory: {}, blocksByDistrict: {}, population: 0, jobs: 0, trees: ctx.trees.length };
  const residential: BuildingCategory[] = ['detached', 'terraced', 'apartment'];
  for (const b of ctx.buildings) {
    s.buildingsByCategory[b.category] = (s.buildingsByCategory[b.category] ?? 0) + 1;
    if (residential.includes(b.category)) s.population += b.occupants;
    else s.jobs += b.occupants;
  }
  for (const b of ctx.blocks) {
    const key = b.kind === 'park' ? 'park' : b.kind === 'civic-plaza' ? 'civic' : b.district;
    s.blocksByDistrict[key] = (s.blocksByDistrict[key] ?? 0) + 1;
  }
  return s;
}

/** Stable fingerprint of a city's content, for determinism checks. */
export function cityFingerprint(city: City): string {
  let h = 0x811c9dc5;
  const mixNum = (v: number) => {
    const q = Math.round(v * 1000);
    h ^= q & 0xffff;
    h = Math.imul(h, 0x01000193);
    h ^= q >>> 16;
    h = Math.imul(h, 0x01000193);
  };
  for (const b of city.buildings) {
    mixNum(b.category.length);
    mixNum(b.height);
    for (const p of b.parts) {
      mixNum(p.cx);
      mixNum(p.cz);
      mixNum(p.y);
      mixNum(p.sx);
      mixNum(p.sy);
      mixNum(p.sz);
      mixNum(p.color[0] + p.color[1] * 3 + p.color[2] * 7);
    }
  }
  for (const t of city.trees) {
    mixNum(t.x);
    mixNum(t.z);
    mixNum(t.scale);
  }
  for (const p of [...city.ground, ...city.details]) {
    mixNum(p.cx + p.cz * 3 + p.sy);
  }
  return `${city.buildings.length}-${city.trees.length}-${(h >>> 0).toString(16)}`;
}


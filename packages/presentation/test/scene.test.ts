import { Raycaster, Vector3, type InstancedBufferGeometry, type Mesh, type Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { layoutCity } from '../src/layout.js';
import { houseAt, KERB, wallsOf } from '../src/pick.js';
import { Materials } from '../src/materials.js';
import { CityScene } from '../src/scene.js';
import { LOOK } from '../src/shaders.js';
import type { CityPlan, House } from '../src/types.js';

/** One block of 100 × 80 m between four streets, with two lots, and a main street in the south that goes on to the west. */
const [a, b, c, d, e] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }, { x: 50, y: 0 }];
const middle = (x: number, y: number) => [{ x: x - 5, y: y - 5 }, { x: x + 5, y: y - 5 }, { x: x + 5, y: y + 5 }, { x: x - 5, y: y + 5 }];
const plan: CityPlan = {
  footways: [],
  facilities: [{ type: 'house', footprint: middle(25, 30) }, { type: 'park', footprint: middle(75, 30) }],
  lines: [],
  lots: [[a, e, { x: 50, y: 80 }, d], [e, b, c, { x: 50, y: 80 }]],
  streets: [{ path: [a, e, b], main: true }, { path: [b, c], main: false }, { path: [c, d], main: false }, { path: [d, a], main: false }],
};
const layout = layoutCity(plan, 'garden-suburb');

describe('layoutCity', () => {
  it('has pavements around the block, on both sides of the streets', () => {
    const { blocks, outside } = layout;
    expect(blocks).toHaveLength(1);
    const extent = (points: readonly { x: number; y: number }[]) => [Math.min(...points.map((p) => p.x)), Math.max(...points.map((p) => p.x)), Math.min(...points.map((p) => p.y)), Math.max(...points.map((p) => p.y))].map((v) => Math.round(v * 10) / 10);
    expect(extent(blocks[0]!.kerb)).toEqual([3.5, 96.5, 6.5, 76.5]);
    expect(extent(blocks[0]!.ground)).toEqual([6.5, 93.5, 9.5, 73.5]);
    expect(extent(outside!.kerb)).toEqual([-3.5, 103.5, -6.5, 83.5]);
    expect(extent(outside!.ground)).toEqual([-6.5, 106.5, -9.5, 86.5]);
  });

  it('rounds a corner beside a short piece of road only up to its middle', () => {
    // The street in the east steps to the side, with a piece that is only 6 m long.
    const streets = [{ path: [a, e, b], main: true }, { path: [b, { x: 100, y: 11 }, { x: 94, y: 11 }, { x: 94, y: 80 }], main: false }, { path: [{ x: 94, y: 80 }, d, a], main: false }];
    const { kerb } = layoutCity({ ...plan, streets }, '').blocks[0]!;
    // No piece of the kerb goes back.
    kerb.forEach((p, i) => {
      const [q, r] = [kerb[(i + 1) % kerb.length]!, kerb[(i + 2) % kerb.length]!];
      expect((q.x - p.x) * (r.x - q.x) + (q.y - p.y) * (r.y - q.y)).toBeGreaterThan(-1e-6);
    });
  });

  it('puts a house behind a front garden, with its front to the street', () => {
    const [house, park] = layout.houses as [House, House];
    // 13 × 10 m, 5 m behind the pavement, in the middle of what is free of the lot.
    expect(house.y).toBeCloseTo(9.5 + 5 + 5);
    expect(house.x).toBeCloseTo((6.5 + 49.9) / 2);
    expect([house.width, house.depth, house.angle, house.pitched]).toEqual([13, 10, 0, true]);
    expect([park.floors, park.type]).toEqual([0, 'park']);
  });

  it('fails when a lot has no room at all', () => {
    const narrow = [a, { x: 3, y: 0 }, { x: 3, y: 5 }, { x: 0, y: 5 }];
    expect(() => layoutCity({ ...plan, lots: [narrow], facilities: [{ type: 'house', footprint: middle(1.5, 2.5) }] }, '')).toThrow('no room for a house');
  });
});

describe('houseAt', () => {
  const house = layout.houses[0]!;
  const down = { x: 0, y: 0, up: -1 };

  it('finds the first house that the ray meets', () => {
    expect(houseAt(layout.houses, { x: house.x + 6, y: house.y - 4, up: 100 }, down)).toBe(house);
    expect(houseAt(layout.houses, { x: house.x + 7, y: house.y, up: 100 }, down)).toBeUndefined();
    const behind = { ...house, y: house.y + 30, facility: 9 };
    const north = { x: 0, y: 1, up: 0 };
    expect(houseAt([behind, house], { x: house.x, y: -50, up: 2 }, north)).toBe(house);
    expect(houseAt([behind, house], { x: house.x, y: -50, up: 2 }, { x: 0, y: -1, up: 0 })).toBeUndefined();
    expect(houseAt([{ ...house, floors: 1 }, { ...behind, floors: 9 }], { x: house.x, y: -50, up: 12 }, north)!.facility).toBe(9);
    // Turned by a quarter: now it is as deep as it was wide.
    expect(houseAt([{ ...house, angle: Math.PI / 2 }], { x: house.x, y: house.y + 6, up: 100 }, down)).toBeDefined();
  });
});

describe('CityScene', () => {
  const scene = new CityScene(layout, new Materials());
  const [ground] = scene.picture.children as [Mesh];
  /** The ground seen from above: how high, and what it looks like. */
  const above = (x: number, y: number): { up: number; look: number } => {
    const [hit] = new Raycaster(new Vector3(x, 500, -y), new Vector3(0, -1, 0)).intersectObject(ground);
    return { up: Math.round(hit!.point.y * 100) / 100, look: ground.geometry.getAttribute('iMat').getX(hit!.face!.a) };
  };
  /** The numbers of all things of a mesh. */
  const inside = (mesh: Mesh): { place: number[]; size: number[]; look: number }[] => {
    const { attributes, instanceCount } = mesh.geometry as InstancedBufferGeometry;
    const read = (name: string, i: number, k: number): number => attributes[name]!.getComponent(i, k);
    return Array.from({ length: instanceCount }, (_, i) => ({ place: [0, 1, 2].map((k) => read('iPos', i, k)), size: [0, 1, 2].map((k) => read('iScl', i, k)), look: read('iMat', i, 0) }));
  };
  const near = (numbers: readonly number[]): unknown[] => numbers.map((v) => expect.closeTo(v, 3));

  it('has roads below the pavements, grass in the block, and land around', () => {
    expect([above(50, 0), above(50, 8), above(55, 70), above(-500, 300)]).toEqual([
      { up: 0, look: LOOK.asphalt },
      { up: KERB, look: LOOK.paving },
      { up: KERB, look: LOOK.grass },
      { up: KERB, look: LOOK.grass },
    ]);
    expect([above(-1, 40).look, above(-5, 40).look]).toEqual([LOOK.asphalt, LOOK.paving]);
  });

  it('has the walls of each house and a roof on it, for the picture and for the shadows', () => {
    const [house] = layout.houses as [House];
    for (const [boxes, roofs] of [scene.picture.children.slice(3, 5), scene.shadows.children] as [Mesh, Mesh][]) {
      const walls = inside(boxes).filter(({ look }) => Math.floor(look) === LOOK.brickHouse || Math.floor(look) === LOOK.woodHouse);
      expect(walls.map(({ place, size }) => [place, size])).toEqual([[near([house.x, KERB, -house.y]), near([house.width, wallsOf(house), house.depth])]]);
      expect(inside(roofs).map(({ place }) => place)).toEqual([near([house.x, KERB + wallsOf(house), -house.y])]);
    }
  });

  it('marks one building, or none', () => {
    const mark = (): Mesh => scene.picture.children[6] as Mesh;
    expect(mark().visible).toBe(false);
    scene.mark(1);
    const park = layout.houses[1]!;
    expect([mark().visible, inside(mark())[0]!.place]).toEqual([true, near([park.x, KERB, -park.y])]);
    scene.mark(0);
    expect(inside(mark())).toHaveLength(1);
    scene.mark(undefined);
    expect(mark().visible).toBe(false);
  });

  it('draws every tree once, with fewer leaves when it is far away, and only the shadows that are in the box', () => {
    const count = (from: Scene, first: number): number[] => (from.children.slice(first) as Mesh[]).reduce((sums, mesh, i) => ((sums[i % sums.length]! += inside(mesh).length), sums), from === scene.picture ? [0, 0, 0] : [0, 0]);
    const levels = (up: number): number[] => (scene.growFor({ x: 50, y: 40, up }), count(scene.picture, 7));
    const all = layout.trees.length;
    expect(all).toBeGreaterThan(50);
    for (const up of [2, 100, 1000]) expect(levels(up).reduce((a, b) => a + b)).toBe(all);
    expect(levels(2)[0]).toBeGreaterThan(0);
    expect(levels(1000)).toEqual([0, 0, all]);
    const shadows = (half: number): number[] => (scene.shadowsFor({ middle: { x: 50, y: 40, up: 0 }, half }, { x: 0, y: 0, up: 1 }), count(scene.shadows, 3));
    expect(shadows(1000)).toEqual([0, all]);
    const [close, far] = shadows(40) as [number, number];
    expect([close > 0, close < all, far]).toEqual([true, true, 0]);
  });

  it('shares no shapes between the picture and the shadows, because a batch that grows deletes its own', () => {
    const attributes = ({ children }: Scene) => (children as Mesh[]).filter((mesh) => mesh.geometry.getAttribute('aPart') !== undefined).flatMap((mesh) => ['position', 'normal', 'aUV', 'aPart'].map((name) => mesh.geometry.getAttribute(name)));
    const all = [...attributes(scene.picture), ...attributes(scene.shadows)];
    expect(all).toHaveLength(5 * (3 + 2) * 4);
    expect(new Set(all).size).toBe(all.length);
  });
});

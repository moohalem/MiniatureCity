import { InstancedMesh, Color, Matrix4, Raycaster, Vector3, type Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { layoutCity, type CityPlan, type House } from '../src/layout.js';
import { houseAt, KERB, wallsOf } from '../src/pick.js';
import { CityScene } from '../src/scene.js';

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
  const scene = new CityScene(layout);
  scene.group.updateMatrixWorld(true);
  /** What is there, seen from above: how high, and in which colour. */
  const above = (x: number, y: number): { up: number; colour: string } => {
    const [hit] = new Raycaster(new Vector3(x, 500, -y), new Vector3(0, -1, 0)).intersectObjects(scene.group.children);
    return { up: Math.round(hit!.point.y * 100) / 100, colour: (hit!.object as Mesh & { material: { color: Color } }).material.color.getHexString() };
  };

  it('has roads below the pavements, grass in the block, and land around', () => {
    const [road, pavement, grass, land] = [above(50, 0), above(50, 8), above(55, 70), above(-500, 300)];
    expect([road.up, pavement.up, grass.up, land.up]).toEqual([0, KERB, KERB, KERB]);
    expect(new Set([road, pavement, grass, land].map(({ colour }) => colour)).size).toBe(4);
    expect(above(-1, 40)).toEqual(road);
    expect(above(-5, 40)).toEqual(pavement);
  });

  it('has the walls of each house, a roof on it, and marks one', () => {
    const [house] = layout.houses as [House];
    expect(above(house.x, house.y).up).toBeCloseTo(KERB + wallsOf(house) + 4);
    const walls = scene.group.children.find((m) => m instanceof InstancedMesh && m.count === 2) as InstancedMesh;
    const colour = (i: number): string => (walls.getColorAt(i, new Color()), new Color().fromArray(walls.instanceColor!.array, 3 * i).getHexString());
    const before = colour(0);
    scene.mark(0);
    expect(colour(0)).toBe('d6006c');
    scene.mark(undefined);
    expect(colour(0)).toBe(before);
    const at = new Matrix4();
    walls.getMatrixAt(0, at);
    const corner = new Vector3(0.5, 1, 0.5).applyMatrix4(at);
    // The front is to the south, which is `+z`.
    expect([corner.x, corner.y, -corner.z]).toEqual([house.x + 6.5, KERB + wallsOf(house), house.y - 5].map((v) => expect.closeTo(v, 4)));
    scene.dispose();
  });
});

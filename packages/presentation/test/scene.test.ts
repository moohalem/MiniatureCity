import { Frustum, Matrix4, OrthographicCamera, Raycaster, Vector3, type InstancedBufferGeometry, type Material, type Mesh, type Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { layoutCity } from '../src/layout.js';
import { sizeOf, type Drawn } from '../src/life.js';
import { WAGON } from '../src/models.js';
import { houseAt, KERB, nearestTo, wallsOf } from '../src/pick.js';
import { Materials } from '../src/materials.js';
import { CityScene } from '../src/scene.js';
import { LOOK } from '../src/shaders.js';
import { belowTrack, buildTrack, isAtTrack } from '../src/track.js';
import type { CityPlan, House } from '../src/types.js';

/** One block of 100 × 80 m between four streets, with two lots, and a main street in the south that goes on to the west. */
const [a, b, c, d, e] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }, { x: 50, y: 0 }];
const middle = (x: number, y: number) => [{ x: x - 5, y: y - 5 }, { x: x + 5, y: y - 5 }, { x: x + 5, y: y + 5 }, { x: x - 5, y: y + 5 }];
const plan: CityPlan = {
  footways: [],
  facilities: [{ type: 'house', footprint: middle(25, 30) }, { type: 'park', footprint: middle(75, 30) }],
  lines: [],
  crossings: [],
  busStops: [],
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

describe('nearestTo', () => {
  const eye = { x: 0, y: 0, up: 100 };
  const find = (things: { x: number; y: number }[], ray = { x: 0, y: 0, up: -1 }) => nearestTo(things, () => ({ up: 1, radius: 1 }), eye, ray);

  it('finds what the ray passes nearest to, a little larger far away, and nothing behind the eye', () => {
    const [one, two] = [{ x: 0.9, y: 0 }, { x: 0.3, y: 0 }];
    expect(find([one, two])).toMatchObject({ thing: two, far: 99 });
    expect(find([{ x: 1.1, y: 0 }])).toBeUndefined();
    expect(nearestTo([{ x: 1.1, y: 0 }], () => ({ up: 1, radius: 1 }), { ...eye, up: 200 }, { x: 0, y: 0, up: -1 })).toBeDefined();
    expect(find([one], { x: 0, y: 0, up: 1 })).toBeUndefined();
  });
});

describe('the track of a train', () => {
  // There and back above the main street, with a stop in the middle of it.
  const path = [{ x: -200, y: 0 }, e, { x: 300, y: 0 }, e, { x: -200, y: 0 }];
  const withTrain = { ...plan, lines: [{ kind: 'train', path, stops: [e, { x: 300, y: 0 }, e] }] };
  const { things, stations } = buildTrack(withTrain, { roads: [{ a: { x: -200, y: 0 }, b: { x: 300, y: 0 }, reach: 3.5 }], houses: [], parking: [], zebras: [] }, 'glass');

  it('is there once, on pillars in the middle of the street, with two stations', () => {
    // One slab for each of the two pieces, and one behind each end.
    expect(things.filter(({ depth, height }) => depth === 3.8 && height === 0.7)).toHaveLength(4);
    const pillars = things.filter(({ from, width }) => from === 0 && width === 0.9);
    expect(pillars.length).toBeGreaterThan(10);
    for (const { y } of pillars) expect(y).toBeCloseTo(0);
    expect(stations.map(({ x, y }) => ({ x, y }))).toEqual([e, { x: 300, y: 0 }]);
  });

  it('keeps the houses and trees under it low', () => {
    const high = layout.houses.map((house, i) => ({ ...house, y: i === 0 ? 5 : 60, floors: 9 }));
    expect(belowTrack(high, withTrain).map(({ floors }) => floors)).toEqual([2, 9]);
    expect([{ x: 0, y: 4 }, { x: 0, y: 6 }].map(isAtTrack(withTrain))).toEqual([true, false]);
  });
});

/** What a camera sees that looks straight down at a square of `half` metres to each side. */
function above(x: number, y: number, half: number): Frustum {
  const camera = new OrthographicCamera(-half, half, half, -half, 0, 2000);
  camera.position.set(x, 1000, -y);
  camera.lookAt(x, 0, -y);
  camera.updateMatrixWorld();
  return new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
}

describe('CityScene', () => {
  const scene = new CityScene(layout, 0, new Materials());
  const everything = above(50, 40, 1000);
  scene.pictureFor(everything, { x: 50, y: 40, up: 100 });
  scene.shadowsFor(everything, 100);
  /** The first meshes are those of people and cars. */
  const meshesOf = ({ picture, shadows }: CityScene, which: 'picture' | 'shadows' = 'picture'): Mesh[] => (which === 'picture' ? picture.children.slice(13) : shadows.children.slice(8)) as Mesh[];
  const [ground] = meshesOf(scene) as [Mesh];
  /** The ground seen from above: how high, and what it looks like. */
  const groundAt = (x: number, y: number): { up: number; look: number } => {
    const ray = new Raycaster(new Vector3(x, 500, -y), new Vector3(0, -1, 0));
    ray.layers.enableAll();
    const [hit] = ray.intersectObject(ground);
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
    expect([groundAt(50, 0), groundAt(50, 8), groundAt(55, 70), groundAt(-500, 300)]).toEqual([
      { up: 0, look: LOOK.asphalt },
      { up: KERB, look: LOOK.paving },
      { up: KERB, look: LOOK.grass },
      { up: KERB, look: LOOK.grass },
    ]);
    expect([groundAt(-1, 40).look, groundAt(-5, 40).look]).toEqual([LOOK.asphalt, LOOK.paving]);
  });

  it('has the walls of each house and a roof on it, for the picture and for the shadows', () => {
    const [house] = layout.houses as [House];
    for (const [boxes, roofs] of [meshesOf(scene).slice(4, 6), meshesOf(scene, 'shadows')] as [Mesh, Mesh][]) {
      const walls = inside(boxes).filter(({ look }) => Math.floor(look) === LOOK.brickHouse || Math.floor(look) === LOOK.woodHouse);
      expect(walls.map(({ place, size }) => [place, size])).toEqual([[near([house.x, KERB, -house.y]), near([house.width, wallsOf(house), house.depth])]]);
      expect(inside(roofs).map(({ place }) => place)).toEqual([near([house.x, KERB + wallsOf(house), -house.y])]);
    }
  });

  it('marks one building, or none', () => {
    const mark = (): Mesh => meshesOf(scene)[3]!;
    expect(mark().visible).toBe(false);
    scene.mark(1);
    const park = layout.houses[1]!;
    expect([mark().visible, inside(mark())[0]!.place]).toEqual([true, near([park.x, KERB, -park.y])]);
    scene.mark(0);
    expect(inside(mark())).toHaveLength(1);
    scene.mark(undefined);
    expect(mark().visible).toBe(false);
  });

  /** How many things are drawn as boxes, and how many trees with each level of detail. */
  const drawn = (which: 'picture' | 'shadows'): { boxes: number; trees: number[] } => {
    const meshes = meshesOf(scene, which).slice(which === 'picture' ? 4 : 0);
    const trees = which === 'picture' ? [0, 0, 0, 0, 0] : [0, 0, 0];
    // After the boxes, roofs and gables.
    meshes.slice(3).forEach((mesh, i) => (trees[i % trees.length]! += inside(mesh).length));
    return { boxes: inside(meshes[0]!).length, trees };
  };

  it('draws every tree once, with fewer leaves when it is far away', () => {
    const levels = (up: number): number[] => (scene.pictureFor(everything, { x: 50, y: 40, up }), drawn('picture').trees);
    const all = layout.trees.length;
    expect(all).toBeGreaterThan(50);
    for (const up of [2, 100, 1000]) expect(levels(up).reduce((a, b) => a + b)).toBe(all);
    expect(levels(2)[0]).toBeGreaterThan(0);
    expect(levels(1000)).toEqual([0, 0, 0, 0, all]);
  });

  it('draws what has holes after everything else, and trees far away have none', () => {
    scene.pictureFor(everything, { x: 50, y: 40, up: 1000 });
    const meshes = meshesOf(scene);
    const trees = meshes.slice(7);
    expect(trees.slice(0, 5).map((mesh) => [mesh.renderOrder, (mesh.material as Material).alphaToCoverage])).toEqual([[2, true], [2, true], [0, false], [0, false], [0, false]]);
    expect(meshes.slice(0, 4).map((mesh) => mesh.renderOrder)).toEqual([0, 0, 1, 0]);
  });

  it('draws only what is in sight, and no small things from far away', () => {
    const boxes = (sight: Frustum, up: number): number => (scene.pictureFor(sight, { x: 50, y: 40, up }), drawn('picture').boxes);
    const all = boxes(everything, 100);
    expect(boxes(above(5000, 5000, 100), 100)).toBe(0);
    const part = boxes(above(10, 10, 5), 100);
    expect([part > 0, part < all]).toEqual([true, true]);
    // The door, the step, the lamps and the things are gone.
    expect(all - boxes(everything, 1000)).toBe(2 + 3 * layout.lamps.length + layout.things.length);
  });

  it('has everything inside the box of its square, also a house that is wider than the square', () => {
    const wide = { ...layout, houses: layout.houses.map((h) => ({ ...h, width: 90, depth: 50, angle: 0.7 })) };
    for (const city of [scene, new CityScene(wide, 0, new Materials())]) {
      const shapes = meshesOf(city).slice(4);
      for (const { box, things } of city.squares) {
        // In the order of the kinds: boxes twice, roofs, gables, and every tree with its nearest level.
        const places = [shapes[0]!, shapes[0]!, shapes[1]!, shapes[2]!, ...shapes.slice(3).filter((_, i) => i % 5 === 0)].map((mesh) => mesh.geometry.getAttribute('position'));
        things.forEach((numbers, kind) => {
          for (let i = 0; i < numbers.length; i += 11) {
            const [x, up, z, w, h, d, turn] = numbers.slice(i, i + 7) as unknown as [number, number, number, number, number, number, number];
            const place = places[kind]!;
            for (let k = 0; k < place.count; k++) {
              const at = new Vector3(place.getX(k) * w, place.getY(k) * h, place.getZ(k) * d).applyAxisAngle(new Vector3(0, 1, 0), turn).add(new Vector3(x, up, z));
              if (!box.containsPoint(at)) expect.fail(`kind ${kind} at ${x}, ${z} is outside of its box`);
            }
          }
        });
      }
    }
  });

  it('throws only the shadows that are in the box, and close up with more leaves', () => {
    const shadows = (half: number): number[] => (scene.shadowsFor(above(50, 40, half), half), drawn('shadows').trees);
    expect(shadows(1000)).toEqual([0, 0, layout.trees.length]);
    const [close, ...far] = shadows(20) as [number, number, number];
    expect([close > 0, close < layout.trees.length, ...far]).toEqual([true, true, 0, 0]);
    expect(shadows(400)).toEqual([0, layout.trees.length, 0]);
  });

  it('draws people, cars, buses, trains and parked cars, simpler ones far away, and only what is in sight', () => {
    const at = (kind: Drawn['kind'], x: number, y = 0): Drawn => ({ kind, id: 1, x, y, angle: 0, way: 0, steer: 0, pace: 0, umbrella: false });
    const movers = [{ ...at('person', 5), umbrella: true }, at('person', 200), at('car', 10), at('car', 300), at('bus', 20), at('train', 30), at('person', 5000)];
    /** People, simple people, umbrellas, cars, simple cars, buses, wagons. */
    const counts = (which: 'picture' | 'shadows' = 'picture'): number[] => {
      const all = (scene[which].children as Mesh[]).map((mesh) => inside(mesh).length);
      const sum = (from: number, to: number): number => all.slice(from, to).reduce((a, b) => a + b);
      return which === 'picture' ? [sum(0, 2), all[2]!, all[3]!, sum(4, 7), all[7]!, all[8]!, all[9]!] : all.slice(0, 5);
    };
    const eye = { x: 0, y: 0, up: 10 };
    scene.life.pictureOf(movers, above(0, 0, 400), eye);
    expect(counts()).toEqual([1, 1, 0, 1, 1, 1, 60 / WAGON]);
    // The umbrella opens in the rain.
    scene.life.rain = 1;
    scene.life.pictureOf(movers, above(0, 0, 400), eye);
    expect(counts()).toEqual([1, 1, 1, 1, 1, 1, 60 / WAGON]);
    // Twice as far with all parts.
    scene.life.pictureOf([at('person', 60), at('car', 100)], above(0, 0, 400), eye, 2);
    expect(counts()).toEqual([1, 0, 0, 1, 0, 0, 0]);
    // More cars than places: the others are behind the house.
    const [places] = layout.parking as [(typeof layout.parking)[number]];
    expect(places.length).toBeGreaterThan(0);
    scene.life.park([places.length + 5, 0]);
    scene.life.pictureOf([], above(0, 0, 400), eye);
    expect(counts()).toEqual([0, 0, 0, places.length, 0, 0, 0]);
    scene.life.park([]);
    scene.life.shadowsOf(movers, { middle: { x: 0, y: 0, up: 0 }, half: 100 }, false);
    expect(counts('shadows')).toEqual([1, 1, 1, 1, 60 / WAGON]);
    scene.life.rain = 0;
    // In a wide box, they would stay behind.
    scene.life.shadowsOf(movers, { middle: { x: 0, y: 0, up: 0 }, half: 700 }, true);
    expect(counts('shadows')).toEqual([0, 0, 0, 0, 0]);
    expect(scene.bytes).toBeGreaterThan(1e6);
  });

  it('draws a fire engine, and clouds of smoke that rise above a door, without shadows', () => {
    const [engines, puffs] = [10, 11].map((i) => (): ReturnType<typeof inside> => inside(scene.picture.children[i] as Mesh)) as [() => ReturnType<typeof inside>, () => ReturnType<typeof inside>];
    const engine: Drawn = { kind: 'rescue', id: 1, x: 10, y: 5, angle: 0, way: 0, steer: 0, pace: 0, umbrella: false };
    const look = (time: number): void => {
      scene.life.time = time;
      scene.life.pictureOf([engine], above(0, 0, 400), { x: 0, y: 0, up: 10 });
    };
    scene.life.smoke = [{ x: 20, y: 8 }];
    look(0);
    expect(engines().map(({ place }) => place)).toEqual([near([10, 0.01, -5])]);
    const before = puffs().map(({ place }) => place[1]!);
    look(300);
    const after = puffs().map(({ place }) => place[1]!);
    expect(before.length).toBeGreaterThan(5);
    expect(after.filter((up, i) => up > before[i]!).length).toBeGreaterThanOrEqual(before.length - 1);
    scene.life.shadowsOf([engine], { middle: { x: 0, y: 0, up: 0 }, half: 100 }, false);
    expect([5, 6].map((i) => inside(scene.shadows.children[i] as Mesh).length)).toEqual([1, 0]);
    scene.life.smoke = [];
    look(600);
    expect(puffs()).toEqual([]);
  });

  it('has small children, and marks a point above somebody', () => {
    scene.life.addChildren([3]);
    expect([scene.life.isChild(3), scene.life.isChild(4)]).toEqual([true, false]);
    for (let id = 0; id < 50; id++) expect(sizeOf(id, true)).toBeLessThan(sizeOf(id, false) - 0.2);
    scene.mark({ x: 4, y: 5, up: 2 });
    expect(inside(meshesOf(scene)[3]!)[0]!.place).toEqual(near([4, 2, -5]));
    scene.mark(undefined);
  });

  it('has the same things in the mirror as in the shadows', () => {
    const shapes = (which: Scene) => (which.children as Mesh[]).map(({ geometry }) => geometry);
    expect(shapes(scene.mirror)).toEqual(shapes(scene.shadows));
    expect(scene.mirror.children.every((mesh) => (mesh as Mesh).material !== undefined && !scene.shadows.children.includes(mesh))).toBe(true);
  });

  it('shares no shapes between the picture and the shadows, because a batch that grows deletes its own', () => {
    const attributes = ({ children }: Scene) => (children as Mesh[]).filter((mesh) => mesh.geometry.getAttribute('aPart') !== undefined).flatMap(({ geometry }) => [geometry.index, ...['position', 'normal', 'aUV', 'aPart'].map((name) => geometry.getAttribute(name))]);
    const all = [...attributes(scene.picture), ...attributes(scene.shadows)];
    expect(all).toHaveLength(5 * (5 + 3) * 5);
    expect(new Set(all).size).toBe(all.length);
  });
});

/** Cars drive into a car park, stand in their spaces and drive out again (PHASE_7_PLAN.md §5.2): a street with a car park on each side, and fixed answers. */
import { describe, expect, it } from 'vitest';
import { poseAt, wayOf } from '../src/carpark.js';
import { layoutCity } from '../src/layout.js';
import { Motion, touch } from '../src/motion.js';
import type { CityPlan, ParkedCar, Place, State } from '../src/types.js';

/** The street goes to the east. The car park 0 is on its right side, and 1 on its left. */
const box = (west: number, east: number, south: number, north: number) => [{ x: west, y: south }, { x: east, y: south }, { x: east, y: north }, { x: west, y: north }];
const turned = (points: ReturnType<typeof box>) => points.map(({ x, y }) => ({ x: 200 - x, y: -y }));
const [lot, footprint] = [box(85, 115, 0, 40), box(92.2, 107.8, 7.5, 34)];
const plan: CityPlan = {
  footways: [],
  streets: [{ path: [{ x: 0, y: 0 }, { x: 200, y: 0 }], main: false }],
  crossings: [],
  busStops: [],
  lines: [],
  lots: [turned(lot), lot],
  facilities: [turned(footprint), footprint].map((points) => ({ type: 'car-park', spaces: 16, footprint: points })),
};
const { parking } = layoutCity(plan, 'grid-city');
const places = (facility: number) => parking[facility] as readonly (Place & { readonly lane: NonNullable<Place['lane']> })[];
const carAt = ({ x, y, angle }: Pick<Place, 'x' | 'y' | 'angle'>) => ({ kind: 'car' as const, x, y, angle });
/** 10 m a second, and a minute each to get in and to park, as in the simulation. */
const [SPEED, MINUTE] = [0.01, 60_000];
/** The entrances are beside the middles of the car parks. */
const GATE = 108;

const comes = (id: number, from: number, time: number): State[] => {
  const arrives = time + Math.abs(GATE - from) / SPEED;
  return [{ kind: 'car', id, from: time, does: 'moves', line: [from, 0, time, GATE, 0, arrives, GATE, 0, arrives + MINUTE] }, { kind: 'car', id, from: arrives + MINUTE, does: 'ends', facility: 0 }];
};
const leaves = (id: number, to: number, time: number): State => ({ kind: 'car', id, from: time - MINUTE, does: 'moves', line: [GATE, 0, time - MINUTE, GATE, 0, time, to, 0, time + Math.abs(GATE - to) / SPEED] });

function open(parked: readonly ParkedCar[], states: readonly State[] = [], on = plan): Motion {
  const motion = new Motion(on, [], parking);
  motion.hear({ now: 0, complete: true, states: [] }, 0);
  motion.park(parked);
  motion.hear({ now: 0, complete: false, states }, 0);
  return motion;
}

/** Looks each time that no car jumps or touches another one. */
function run(motion: Motion, to: number, see: () => void = () => undefined, most = 0.8): void {
  const before = new Map<number, { x: number; y: number }>();
  for (let time = motion.time; time <= to; time += 50) {
    motion.moveTo(time);
    const moving = [...motion.all()].filter(({ hidden }) => hidden === undefined);
    const all = [...moving.map((car) => ({ id: car.id, ...carAt(car) })), ...[...motion.parked].map(([id, place]) => ({ id, ...carAt(place) }))];
    expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
    for (const [i, a] of all.entries()) {
      for (const b of all.slice(i + 1)) if (touch(a, b)) throw new Error(`cars ${a.id} and ${b.id} touch at ${time}`);
      const last = before.get(a.id);
      if (last !== undefined) expect(Math.hypot(a.x - last.x, a.y - last.y), `car ${a.id} at ${time}`).toBeLessThan(most);
      before.set(a.id, { x: a.x, y: a.y });
    }
    see();
  }
}

describe('the way between the street and a space', () => {
  it('leads to every space and back without touching the cars beside it', () => {
    for (const facility of [0, 1]) {
      places(facility).forEach((place, i) => {
        for (const goesIn of [true, false]) {
          const way = wayOf(place, goesIn);
          expect(way.lasts).toBeLessThan(30_000);
          const { pose } = poseAt(way, goesIn ? way.lasts : 0);
          expect(Math.hypot(pose.x - place.x, pose.y - place.y)).toBeLessThan(0.01);
          expect(Math.cos(pose.angle - place.angle)).toBeCloseTo(1, 5);
          for (let at = 0; at <= way.lasts; at += 100) places(facility).forEach((other, k) => expect(k !== i && touch(carAt(poseAt(way, at).pose), carAt(other)), `space ${i}, ${goesIn ? 'in' : 'out'}, at ${at}, and space ${k}`).toBe(false));
        }
      });
    }
  });
});

describe('a car park', () => {
  it.each([[0, 0], [0, 200], [1, 0], [1, 200]])('%i: a car from %i drives into its space among parked cars and stays there', (facility, from) => {
    const others = Array.from({ length: 16 }, (_, space): ParkedCar => ({ facility, space, citizen: 100 + space })).filter(({ space }) => space !== 9);
    const motion = open([...others, { facility, space: 9, citizen: 1, comes: true }], comes(1, from, 1000));
    run(motion, 90_000);
    expect(motion.get('car', 1)).toBeUndefined();
    const { x, y } = places(facility)[9]!;
    expect(motion.parked.get(1)).toMatchObject({ x, y });
    expect(motion.parked.size).toBe(16);
  });

  it.each([[0, 0], [0, 200], [1, 0], [1, 200]])('%i: a car drives out of it to %i, and is on the road when the simulation says so', (facility, to) => {
    const motion = open([{ facility, space: 3, citizen: 1 }, { facility, space: 5, citizen: 2 }]);
    run(motion, 1000);
    // The next answer has it on its way already, before the picture does.
    motion.park([{ facility, space: 5, citizen: 2 }, { facility: 1 - facility, space: 0, citizen: 1, comes: true }]);
    expect(motion.parked.size).toBe(2);
    motion.hear({ now: 1000, complete: false, states: [leaves(1, to, 62_000)] }, 0);
    run(motion, 72_000);
    const car = motion.get('car', 1)!;
    expect(Math.abs(car.y)).toBeCloseTo(2, 1);
    expect(Math.abs(car.x - (GATE + Math.sign(to - GATE) * 100))).toBeLessThan(15);
    expect(motion.parked.size).toBe(1);
  });

  it.each([0, 200])('a car far from a camera that sees people up to %i m away has a place in every picture', (reach) => {
    // One of them begins in a picture in which its street has to wait.
    const cars = [1, 2];
    const motion = open(cars.map((citizen) => ({ facility: 0, space: 6 * citizen, citizen })));
    motion.look({ x: 5000, y: 5000, reach });
    run(motion, 1000);
    motion.park(cars.map((citizen) => ({ facility: 1, space: citizen, citizen, comes: true })));
    motion.hear({ now: 1000, complete: false, states: cars.map((id) => leaves(id, 200, 62_000 + 50 * id)) }, 0);
    // They move in every second picture.
    run(motion, 80_000, undefined, 2);
    for (const id of cars) expect(motion.get('car', id)!.x).toBeGreaterThan(150);
  });

  it('lets one car after the other into its lane', () => {
    const motion = open([0, 1, 2].map((i) => ({ facility: 0, space: 4 + i, citizen: i, comes: true })), [0, 1, 2].flatMap((i) => comes(i, 0, 1000 + 2500 * i)));
    run(motion, 120_000);
    expect(motion.parked.size).toBe(3);
  });

  it('leads a late car over the whole curve, also when it should be on the next street already', () => {
    const near = 134;
    const short: CityPlan = { ...plan, streets: [{ path: [{ x: 0, y: 0 }, { x: near, y: 0 }], main: false }, { path: [{ x: near, y: 0 }, { x: 400, y: 0 }], main: false }] };
    const cars = [1, 2];
    const motion = open(cars.map((citizen) => ({ facility: 0, space: 2 * citizen, citizen })), [], short);
    run(motion, 1000);
    motion.park(cars.map((citizen) => ({ facility: 1, space: citizen, citizen, comes: true })));
    const states = cars.flatMap((id): State[] => {
      const [out, corner] = [62_000 + 1000 * id, 62_000 + 1000 * id + (near - GATE) / SPEED];
      return [leaves(id, near, out), { kind: 'car', id, from: corner, does: 'moves', line: [near, 0, corner, 400, 0, corner + (400 - near) / SPEED] }];
    });
    motion.hear({ now: 1000, complete: false, states }, 0);
    // They are a little faster on the street, because they are late.
    run(motion, 85_000, undefined, 1.5);
    for (const id of cars) expect(motion.get('car', id)!.x).toBeGreaterThan(200);
  });

  it('lets several cars leave behind each other', () => {
    const cars = [1, 2, 3, 4, 5];
    const motion = open(cars.map((citizen) => ({ facility: 0, space: 2 * citizen, citizen })));
    run(motion, 1000);
    motion.park(cars.map((citizen) => ({ facility: 1, space: citizen, citizen, comes: true })));
    motion.hear({ now: 1000, complete: false, states: cars.map((id) => leaves(id, 200, 61_000 + 5000 * id)) }, 0);
    let most = 0;
    run(motion, 95_000, () => (most = Math.max(most, [...motion.all()].filter((car) => car.isInCarPark && car.moves).length)), 1);
    expect(most).toBeGreaterThan(1);
  });

  it('puts cars at once where they belong when much time passes', () => {
    const motion = open([{ facility: 0, space: 2, citizen: 1, comes: true }], comes(1, 0, 1000));
    for (let time = 0; time < 40_000; time += 3000) motion.moveTo(time);
    const { x, y } = places(0)[2]!;
    // Also when the city goes slowly again.
    run(motion, 41_000);
    expect(motion.get('car', 1)).toMatchObject({ x: expect.closeTo(x, 1) as number, y: expect.closeTo(y, 1) as number, hidden: undefined, isInCarPark: true });
  });
});

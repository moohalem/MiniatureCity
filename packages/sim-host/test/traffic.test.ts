/** Cars in the real host, on the streets of a generated town (Phase 4 step 2), with the lights of Phase 6 step 4. The script plays the drivers. */
import { MINUTE, simTime } from '@cityscape/kernel';
import type { MobilityPorts } from '@cityscape/mobility';
import type { WorldView } from '@cityscape/world';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createCrossingCheck, crossingsOf } from './cars-support.js';
import { clock, createCity, createTown, errorCode, loadCore, restoreTown, type City } from './city-support.js';

const SLOW = 120_000;
const SECOND = 1000;
/** Everybody can be in an apartment house, at any time. */
const START = clock(0, 3);
const TYPES = loadCore().sections.facilityTypes.map(({ id }) => id);
const { world } = createTown(() => []).sim as { world: WorldView };
const HOMES = Array.from({ length: world.facilityCount }, (_, f) => f).filter((f) => TYPES[world.facilityType(f)]!.includes('apartment'));
const OTHERS = Array.from({ length: world.facilityCount }, (_, f) => f).filter((f) => !HOMES.includes(f));

const gate = (f: number): number => world.entrance(f, 0);
const streets = Array.from({ length: world.streetCount }, (_, s) => Array.from({ length: world.streetNodeCount(s) }, (_, i) => world.streetNode(s, i)));
const streetOf = (f: number): number => streets.findIndex((nodes) => nodes.includes(gate(f)));
const crossings = [...new Set(streets.flatMap((nodes) => [nodes[0]!, nodes.at(-1)!]))].sort((a, b) => a - b);
const away = (a: number, b: number): number => Math.hypot(world.nodeX(gate(a)) - world.nodeX(gate(b)), world.nodeY(gate(a)) - world.nodeY(gate(b)));
const farthest = (from: number, places: readonly number[]): number => places.reduce((best, f) => (away(from, f) > away(from, best) ? f : best));

const home = HOMES[0]!;
const far = farthest(home, OTHERS);
const cell = ({ stores }: City, table: string, column: string, row: number): number => stores.table(table).col(column as never).get(row);
/** From when on each crossing is free. */
const free = (city: City): number[] => crossings.map((_, c) => cell(city, 'crossing', 'free', c));

type Facilities = Parameters<Parameters<typeof createTown>[0]>[0];
/** People 0 to `count - 1` have a car at one house. Those for whom it has no bed come from others, and stand at the door until the script begins. */
const settle = (f: Facilities, m: MobilityPorts, count: number, place = home): void => {
  const beds = [place, ...HOMES.filter((h) => h !== place)].flatMap((h) => Array<number>(world.capacity(h, 'resident')).fill(h));
  for (let who = 0; who < count; who++) {
    f.request.requestEntry(who, beds[who]!, 'sleep');
    m.request.giveCar(who, place);
    if (beds[who] !== place) m.request.start(who, place, 'walk');
  }
};

describe('a drive', () => {
  it('takes getting in, the way with its red lights, and parking, and then the car stands there', () => {
    const arrivals: number[][] = [];
    let drive = 0;
    const city = createTown((f, _, m) => ({
      steps: [[0, () => settle(f, m, 1)], [START, () => ((drive = m.read.options(0, far).drive!), m.request.start(0, far, 'drive'))]],
      onArrived: (who, place) => arrivals.push([who, place, city.sim.now - START]),
    }));
    const { sim, mobility } = city;
    const { positionOf, carOf, cars, driveTime } = mobility.read;
    sim.advanceTo(simTime(START - 1));
    expect([carOf(0), carOf(1), cars()]).toEqual([home, undefined, []]);
    sim.advanceTo(simTime(START + MINUTE - 1));
    // The car stands two metres beside the entrance until the driver is in.
    expect(carOf(0)).toBe('road');
    expect(cars()).toEqual([{ ...positionOf(0)!, waits: false, people: [0] }]);
    expect(Math.hypot(positionOf(0)!.x - world.nodeX(gate(home)), positionOf(0)!.y - world.nodeY(gate(home)))).toBeCloseTo(2, 9);
    // It never goes faster than 50 km/h, and turns at crossings from one side of the street to the other.
    let [before, metres] = [positionOf(0)!, 0];
    const passed = new Set<number>();
    for (let t = START + MINUTE; arrivals.length === 0; t += SECOND) {
      const at = positionOf(0)!;
      if (crossings.includes(cell(city, 'journey', 'fromNode', 0))) passed.add(cell(city, 'journey', 'fromNode', 0));
      sim.advanceTo(simTime(t + SECOND));
      metres += Math.hypot(at.x - before.x, at.y - before.y);
      expect(Math.hypot(at.x - before.x, at.y - before.y)).toBeLessThan(50 / 3.6 + 4);
      before = at;
    }
    expect(metres).toBeGreaterThan(away(home, far));
    // People expect twice the time on empty streets. Nobody else is there, so it can only be less than a red light longer at each crossing.
    const empty = 2 * MINUTE + (drive - 2 * MINUTE) / 2;
    const [[, , took]] = arrivals as [number[]];
    expect(arrivals).toEqual([[0, far, took]]);
    expect(took).toBeGreaterThanOrEqual(Math.floor(empty));
    expect(took).toBeLessThan(empty + passed.size * 36 * SECOND);
    expect([carOf(0), mobility.read.standsAt(0), driveTime(home, far), driveTime(home, home)]).toEqual([far, far, drive, 0]);
  }, SLOW);

  it('to a goal on the same street goes there directly, without a crossing', () => {
    const [a, b] = HOMES.flatMap((h) => HOMES.filter((o) => streetOf(o) === streetOf(h) && gate(o) !== gate(h)).map((o) => [h, o] as const))[0]!;
    const arrivals: number[] = [];
    const city = createTown((f, _, m) => ({
      steps: [[0, () => settle(f, m, 1, a)], [START, () => m.request.start(0, b, 'drive')]],
      onArrived: () => arrivals.push(city.sim.now - START),
    }));
    city.sim.advanceTo(simTime(START + 10 * MINUTE));
    const nodes = streets[streetOf(a)]!;
    const [i, k] = [nodes.indexOf(gate(a)), nodes.indexOf(gate(b))].sort((x, y) => x - y) as [number, number];
    const metres = nodes.slice(i, k).reduce((sum, n, j) => sum + Math.hypot(world.nodeX(n) - world.nodeX(nodes[i + j + 1]!), world.nodeY(n) - world.nodeY(nodes[i + j + 1]!)), 0);
    const speed = world.isMainStreet(streetOf(a)) ? 50 : 30;
    expect(arrivals).toEqual([2 * MINUTE + Math.ceil((metres * 3600) / speed)]);
    expect(Math.max(...free(city))).toBe(0);
  }, SLOW);

  it('begins with a walk to the car if it stands elsewhere, also from a closed door and from a bus stop, with companions', () => {
    const [car, to] = [farthest(home, HOMES), far];
    const log: unknown[] = [];
    const go = (m: MobilityPorts, now: number, who: number, companions?: number[]): void => {
      const { walk, drive } = m.read.options(who, to);
      const toCar = m.read.options(who, car).walk;
      expect(drive).toBe(toCar + m.read.driveTime(car, to));
      expect(walk).toBeGreaterThan(0);
      m.request.start(who, to, 'drive', companions);
      log.push(['due', who, now + drive!]);
    };
    const city: City = createTown((f, _, m) => ({
      steps: [
        [0, () => {
          for (const who of [0, 1, 2, 3]) f.request.requestEntry(who, home, 'sleep');
          for (const who of [0, 2]) m.request.giveCar(who, car);
        }],
        [START, () => go(m, START, 0, [1])],
        // At noon there is a bus. 2 and 3 come to its stop, and then take the car after all.
        [clock(0, 12), () => m.request.start(2, to, 'ride', [3])],
        ...Array.from({ length: 120 }, (_, i): [number, () => void] => [
          clock(0, 12) + 5 * i * SECOND,
          () => {
            const WAIT = 3;
            if (cell(city, 'journey', 'leg', 2) === WAIT) go(m, city.sim.now, 2);
          },
        ]),
      ],
      onArrived: (who, place) => {
        log.push(['there', who, city.sim.now]);
        // The office is closed at night, so 0 stands at the door, where the car is too. Then they drive home.
        if (who === 0 && place === to) {
          expect(m.request.enter(0, 'work')).not.toBe('admitted');
          m.request.start(0, home, 'drive', [1]);
          log.push(['back', city.sim.now + m.read.driveTime(to, home)]);
        }
      },
    }));
    const { sim, mobility, facilities } = city;
    sim.advanceTo(simTime(START + MINUTE));
    expect([mobility.read.carOf(0), mobility.read.leaderOf(1), mobility.read.cars()]).toEqual([car, 0, []]);
    expect(mobility.read.positionOf(1)).toEqual(mobility.read.positionOf(0));
    sim.advanceTo(simTime(clock(0, 16)));
    const due = (who: number): unknown => (log.find((l) => (l as unknown[])[0] === 'due' && (l as unknown[])[1] === who) as unknown[])[2];
    const back = (log.find((l) => (l as unknown[])[0] === 'back') as unknown[])[1];
    const there = (who: number): unknown[] => log.filter((l) => (l as unknown[])[0] === 'there' && (l as unknown[])[1] === who).map((l) => (l as unknown[])[2]);
    // Companions arrive in the same moment. With the lights, it is not the average on which people count.
    expect([there(1), there(3).at(-1)]).toEqual([there(0), there(2).at(-1)]);
    const differences = [[there(0)[0], due(0)], [there(0)[1], back], [there(2).at(-1), due(2)]].map(([is, expected]) => Math.abs((is as number) - (expected as number)));
    expect(Math.max(...differences)).toBeLessThan(5 * MINUTE);
    expect([mobility.read.carOf(0), mobility.read.carOf(2), facilities.read.placeOf(0)]).toEqual([home, to, undefined]);
  }, SLOW);

  it('is refused without a car, to where the car stands, on the way, and in the district', () => {
    const codes: string[] = [];
    const { sim } = createTown((f, _, m) => [
      [0, () => (settle(f, m, 1), f.request.requestEntry(1, home, 'sleep'), m.request.giveCar(2, far), f.request.requestEntry(2, home, 'sleep'))],
      [START, () => {
        expect(m.read.options(1, far).drive).toBeUndefined();
        expect(m.read.options(2, far).drive).toBeUndefined();
        codes.push(errorCode(() => m.request.start(1, far, 'drive')), errorCode(() => m.request.start(2, far, 'drive')));
        codes.push(errorCode(() => m.request.giveCar(0, home)), errorCode(() => m.request.giveCar(1, world.facilityCount)));
        m.request.start(0, far, 'drive');
      }],
      [START + 90 * SECOND, () => codes.push(errorCode(() => m.request.start(0, home, 'walk')))],
    ]);
    sim.advanceTo(simTime(START + 2 * MINUTE));
    expect(codes).toEqual(['state', 'state', 'state', 'range', 'state']);
    const district = createCity(loadCore(), (_f, _e, m) => [[0, () => codes.push(errorCode(() => m.request.giveCar(0, 0)))]]);
    district.sim.advanceTo(simTime(MINUTE));
    expect(codes.at(-1)).toBe('state');
  }, SLOW);
});

describe('a crossing', () => {
  /** The first `count` people leave home in the same second, for the same goal. Returns when they arrive after the first one, in seconds. */
  const queue = (count: number, look?: (city: City, drive: number) => void): number[] => {
    const arrivals: number[] = [];
    let drive = 0;
    const city = createTown((f, _, m) => ({
      steps: [
        [0, () => settle(f, m, count)],
        [START, () => ((drive = m.read.driveTime(home, far)), Array.from({ length: count }, (_, who) => m.request.start(who, far, 'drive')))],
      ],
      onArrived: (_, place) => {
        if (place === far) arrivals.push((city.sim.now - START - drive) / SECOND);
      },
    }));
    city.sim.advanceTo(simTime(START));
    look?.(city, drive);
    city.sim.advanceTo(simTime(START + drive + count * 3 * SECOND));
    return arrivals;
  };

  it('has a line of cars before it, 7.5 m apart in each lane, back to the start of the street at most', () => {
    const COUNT = 100;
    const city = createTown((f, _, m) => ({
      steps: [
        [0, () => settle(f, m, COUNT)],
        [START, () => Array.from({ length: COUNT }, (_, who) => m.request.start(who, far, 'drive'))],
      ],
    }));
    const nodes = streets[streetOf(home)]!;
    const lanes = world.isMainStreet(streetOf(home)) ? 2 : 1;
    // Until all of them have come to the first crossing.
    let cars: ReturnType<City['mobility']['read']['cars']> = [];
    for (let t = START; !cars.some((c) => c.waits) && t < START + 5 * MINUTE; t += 100) {
      city.sim.advanceTo(simTime(t));
      cars = city.mobility.read.cars();
    }
    const waiting = cars.filter((c) => c.waits);
    expect(waiting.length).toBeGreaterThan(90);
    const { ends } = crossingsOf(world).find(({ node }) => node === cell(city, 'journey', 'fromNode', waiting[0]!.people[0]!))!;
    const { nodes: line } = ends.find((end) => end.nodes.every((n) => nodes.includes(n)))!;
    const length = line.slice(1).reduce((sum, n, i) => sum + Math.hypot(world.nodeX(n) - world.nodeX(line[i]!), world.nodeY(n) - world.nodeY(line[i]!)), 0);
    // The first one stands behind the zebra crossing, and the last ones share the start of the street.
    const room = Math.floor((length - 14) / 7.5);
    expect(room).toBeGreaterThan(5);
    const gaps = waiting.slice(lanes).map((c, i) => Math.hypot(c.x - waiting[i]!.x, c.y - waiting[i]!.y));
    for (const gap of gaps.slice(0, room * lanes)) expect(gap).toBeCloseTo(7.5, 6);
    for (const gap of gaps.slice((room + 2) * lanes)) expect(gap).toBe(0);
  }, SLOW);
});

it('cars that meet on the way wait on the street by which they came', () => {
  const from = HOMES.slice(0, 6);
  const city = createTown((f, _, m) => ({
    steps: [
      [0, () => from.forEach((h, k) => [0, 1, 2, 3, 4, 5].forEach((i) => (f.request.requestEntry(6 * k + i, h, 'sleep'), m.request.giveCar(6 * k + i, h))))],
      [START, () => from.forEach((_h, k) => [0, 1, 2, 3, 4, 5].forEach((i) => m.request.start(6 * k + i, far, 'drive')))],
    ],
  }));
  /** From the point to the nearest point of the street. */
  const toStreet = (nodes: readonly number[], x: number, y: number): number =>
    Math.min(
      ...nodes.slice(1).map((b, i) => {
        const [ax, ay, dx, dy] = [world.nodeX(nodes[i]!), world.nodeY(nodes[i]!), world.nodeX(b) - world.nodeX(nodes[i]!), world.nodeY(b) - world.nodeY(nodes[i]!)];
        const part = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
        return Math.hypot(ax + part * dx - x, ay + part * dy - y);
      }),
    );
  const pieces = new Map<number, { node: number; before: number }>();
  let later = 0;
  for (let t = START; t < START + 15 * MINUTE; t += SECOND) {
    city.sim.advanceTo(simTime(t));
    for (const { x, y, waits, people } of city.mobility.read.cars()) {
      const node = cell(city, 'journey', 'fromNode', people[0]!);
      const last = pieces.get(people[0]!);
      if (last?.node !== node) pieces.set(people[0]!, { node, before: last?.node ?? node });
      if (!waits) continue;
      const { before } = pieces.get(people[0]!)!;
      if (crossings.includes(before)) later += 1;
      // In one of the two lanes.
      expect(toStreet(streets.find((nodes) => nodes.includes(node) && nodes.includes(before))!, x, y)).toBeLessThan(5.001);
    }
  }
  expect(later).toBeGreaterThan(10);
}, SLOW);

describe('any drives', () => {
  const PEOPLE = 25;
  // Few places, so that many cars meet.
  const PLACES = [...HOMES.slice(0, 3), ...HOMES.slice(-2)];
  const trips = fc.array(fc.record({ gap: fc.nat({ max: 12 }), who: fc.nat({ max: PEOPLE - 1 }), to: fc.constantFrom(...PLACES), by: fc.constantFrom('drive', 'drive', 'drive', 'walk') }), { minLength: 40, maxLength: 80 });

  it('keep every car in one place, and each one passes each crossing by its rules', async () => {
    let waited = 0;
    await fc.assert(
      fc.asyncProperty(trips, async (some) => {
        let time = START;
        const plans = some.map((trip) => ({ ...trip, time: (time += trip.gap * SECOND) }));
        /** Where the car is, by a plain model: it goes with its driver. */
        const cars = Array.from({ length: PEOPLE }, (_, who) => PLACES[who % PLACES.length]!);
        const goals: ({ to: number; by: string } | undefined)[] = cars.map(() => undefined);
        const arrive = (who: number, place: number): void => {
          const goal = goals[who];
          if (goal === undefined) return;
          expect(place).toBe(goal.to);
          if (goal.by === 'drive') cars[who] = place;
          goals[who] = undefined;
        };
        const play = (f: Facilities, _: unknown, m: MobilityPorts) => ({
          steps: [
            [0, () => cars.forEach((place, who) => (f.request.requestEntry(who, place, 'sleep'), m.request.giveCar(who, place)))] as [number, () => void],
            ...plans.map(({ time, who, to, by }): [number, () => void] => [
              time,
              () => {
                const here = f.read.placeOf(who) ?? m.read.standsAt(who);
                if (here === undefined || here === to) return;
                // They may have arrived in this very moment, and leave before the message comes.
                arrive(who, here);
                const way = by === 'drive' && m.read.options(who, to).drive !== undefined ? 'drive' : 'walk';
                m.request.start(who, to, way);
                goals[who] = { to, by: way };
              },
            ]),
          ],
          onArrived: (who: number, place: number) => {
            if (city.mobility.read.standsAt(who) === place) arrive(who, place);
          },
        });
        const city: City = createTown(play);
        const { look, passes } = createCrossingCheck(() => world);
        const last = new Map<number, { from: number; start: number; end: number }>();
        const end = time + 5 * MINUTE;
        // Every street takes longer than three seconds. Those of one step came in another order than that of their numbers.
        for (let t = START; t <= end; t += 3 * SECOND) {
          city.sim.advanceTo(simTime(t));
          const onRoad = city.mobility.read.cars().map(({ people }) => people[0]!);
          const came: { who: number; node: number; from: number; came: number; left: number }[] = [];
          for (const who of onRoad) {
            const at = (column: string): number => cell(city, 'journey', column, who);
            const piece = { from: at('fromNode'), start: at('start'), end: at('end') };
            const before = last.get(who);
            if (before?.start === piece.start) continue;
            last.set(who, piece);
            // Their first look is while they get in, and any later piece begins where the one before has ended.
            if (before !== undefined && before.end > START && crossings.includes(piece.from)) came.push({ who, node: piece.from, from: at('cameFrom'), came: before.end, left: piece.start });
          }
          for (const c of came.sort((a, b) => a.came - b.came || a.left - b.left)) look(`car ${c.who}`, c.who, c.node, c.from, c.came, c.left);
          expect(cars.map((_, who) => city.mobility.read.carOf(who))).toEqual(cars.map((place, who) => (onRoad.includes(who) ? 'road' : place)));
        }
        expect(passes.wrong).toEqual([]);
        waited += passes.waited;
      }),
      { numRuns: Math.max(6, Math.floor(Number(process.env['FC_NUM_RUNS'] ?? '1000') / 1000)), endOnFailure: true },
    );
    expect(waited).toBeGreaterThan(0);
  }, SLOW);
});

it('a run that was saved with people on the way to their cars and in a jam goes on in the same way', async () => {
  const play = (f: Facilities, _: unknown, m: MobilityPorts) => ({
    steps: [
      [0, () => (settle(f, m, 30), f.request.requestEntry(30, farthest(home, HOMES), 'sleep'), m.request.giveCar(30, home), f.request.requestEntry(31, HOMES.at(-1)!, 'sleep'), m.request.start(31, home, 'walk'))],
      [START, () => [30, 0, ...Array.from({ length: 29 }, (_, i) => i + 1)].forEach((who) => m.request.start(who, far, 'drive', who === 29 ? [31] : []))],
    ] as [number, () => void][],
  });
  const city = createTown(play);
  let t = START;
  do city.sim.advanceTo(simTime((t += SECOND)));
  while (city.mobility.read.cars().filter((c) => c.waits).length < 20 && t < START + 5 * MINUTE);
  expect([city.mobility.read.carOf(30), city.mobility.read.positionOf(30) === undefined]).toEqual([home, false]);
  const rest = await restoreTown(await city.sim.save(), play);
  expect(rest.mobility.read.cars()).toEqual(city.mobility.read.cars());
  for (const { sim } of [city, rest]) sim.advanceTo(simTime(START + 40 * MINUTE));
  expect(rest.sim.stateHash()).toEqual(city.sim.stateHash());
  expect(rest.mobility.read.carOf(30)).toBe(far);
}, SLOW);

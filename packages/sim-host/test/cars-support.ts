/** Watches every car of a run, for the tests of Phase 4: where it is, how long it waits, and who passes a crossing when. */
import { HOUR, MINUTE } from '@cityscape/kernel';
import type { LineKind, WorldView } from '@cityscape/world';
import type { MobilityPorts } from '@cityscape/mobility';
import { createSimulation, type Simulation } from '../src/index.js';
import { loadCore } from './city-support.js';
import { cells, CITIES_TEXT, citizensOf, facilitiesOf, load } from './town-support.js';

const { facilityTypes, traffic, bus } = loadCore().sections;
export const upTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
export const average = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / values.length;
export const mobilityOf = (sim: Simulation) => sim.readPorts<MobilityPorts['read']>('mobility');

/** `carComes` in `mobility`: a car reaches a crossing or its goal. `comes`: a bus reaches a crossing or a stop. */
const [CAR_COMES, STARTS, COMES, OPENS] = [6003, 6002, 6004, 6005];

type Cities = { sections: { transport: Record<LineKind, { speed: number; dwell: number }>[]; streets: { lanes: { mainStreet: number; otherStreets: number }; gap: number; lights: { cycle: number; clear: number; walk: number }; expected: { drive: number; bus: number } } } };
const { transport: [transport], streets: { lanes, gap, lights, expected } } = (JSON.parse(CITIES_TEXT) as Cities).sections;
/** The nodes of a line from one of its stops, without it, to the next one. A crossing on it is where a street ends. */
const nodesToNext = (world: WorldView, line: number, stop: number): number[] => upTo(world.stopAt(line, stop + 1) - world.stopAt(line, stop)).map((i) => world.lineNode(line, world.stopAt(line, stop) + i + 1)!);

/** From the start of a trip in a city to each of the stops by the timetable, in ms. A town has one line, and its bus is that of the `core` pack. */
function offsetsOf(world: WorldView, line: number): number[] {
  const { speed, dwell } = world.lineCount === 1 ? bus : transport![world.lineKind(line)];
  const crossings = new Set(crossingsOf(world).map(({ node }) => node));
  const offsets = [0];
  for (let s = 0; s + 1 < world.stopCount(line); s++) {
    const waits = world.lineKind(line) === 'bus' ? nodesToNext(world, line, s).filter((node) => crossings.has(node)).length * expected.bus : 0;
    offsets.push(offsets[s]! + 1000 * (dwell + waits + Math.ceil(((world.stopDistance(line, s + 1) - world.stopDistance(line, s)) * 3.6) / speed)));
  }
  return offsets;
}

export const timeTo = (world: WorldView, line: number, stop: number): number => offsetsOf(world, line)[stop]!;

/** The crossings by their nodes, each with the streets that end there. `far` is the angle at which the street leaves. */
export function crossingsOf(world: WorldView): { node: number; ends: { nodes: number[]; main: boolean; far: number }[] }[] {
  const streets = upTo(world.streetCount).map((s) => ({ nodes: upTo(world.streetNodeCount(s)).map((i) => world.streetNode(s, i)), main: world.isMainStreet(s) }));
  const ends = streets.flatMap(({ nodes, main }) => [nodes, [...nodes].reverse()].map((from) => ({ nodes: from, main, far: Math.atan2(world.nodeY(from[1]!) - world.nodeY(from[0]!), world.nodeX(from[1]!) - world.nodeX(from[0]!)) })));
  return [...new Set(ends.map(({ nodes }) => nodes[0]!))].sort((a, b) => a - b).map((node) => ({ node, ends: ends.filter(({ nodes }) => nodes[0] === node) }));
}
const metresOf = (world: WorldView, nodes: readonly number[]): number => nodes.slice(1).reduce((sum, n, i) => sum + Math.hypot(world.nodeX(n) - world.nodeX(nodes[i]!), world.nodeY(n) - world.nodeY(nodes[i]!)), 0);

/** Hears when a vehicle has opened its doors: the row `vehicle` at the stop number `stop` of its trip. */
export type Doors = { opened?: (doors: { readonly vehicle: number; readonly line: number; readonly stop: number; readonly late: number; readonly isLast: boolean }) => void };

/** Which part of its program a crossing is in at `time`, in ms: green for the first direction, green for the other, or neither. */
export function greenAt(node: number, time: number): 0 | 1 | undefined {
  const [cycle, clear, walk] = [lights.cycle * 1000, lights.clear * 1000, lights.walk * 1000];
  const [green, at] = [(cycle - walk) / 2 - clear, (time + node * 7919) % cycle];
  return at < green ? 0 : at >= green + clear && at < 2 * green + clear ? 1 : undefined;
}

/**
 * Compares each car and bus that comes to a crossing with the rules of PHASE_6_PLAN.md §5.1: it passes at green, at least two seconds after the one before it
 * in its lane, nobody in its line is overtaken, and nobody waits for nothing. `passes` counts the cars, those that waited in a line, and the buses.
 */
export function createCrossingCheck(worldOf: () => WorldView) {
  let crossings: ReturnType<typeof crossingsOf> | undefined;
  /** For each hour of the run, how many cars came to a crossing, and how many of them found a line longer than their street. */
  const found: { all: number; tooLong: number }[] = [];
  const passes = { all: 0, waited: 0, buses: 0, wrong: [] as string[], found, /** For each driver, how long each wait in a line was, without the red light that they would have had alone, in ms. */ waits: new Map<number, { came: number; waited: number }[]>() };
  /** For each line at a crossing, when the last ones passed. */
  const lines = new Map<string, number[]>();
  /** For each crossing and direction, the angles of the streets that had green. */
  const directions = new Map<string, Set<number>>();
  /** Somebody comes to the crossing `node` from the node `from` at `came`, and passes it at `left`. A bus has no driver. Call it in the order in which they come. */
  const look = (who: string, driver: number | undefined, node: number, from: number, came: number, left: number): void => {
    crossings ??= crossingsOf(worldOf());
    const { ends } = crossings.find((c) => c.node === node)!;
    const { nodes, main, far } = ends.find((end) => end.nodes.includes(from))!;
    const wrong = (why: string): void => void passes.wrong.push(`${who} came to crossing ${node} from ${from} at ${came}, left at ${left}: ${why}`);
    const count = lanes[main ? 'mainStreet' : 'otherStreets'];
    const key = `${node},${far}`;
    const before = lines.get(key) ?? [];
    /** When it would have passed without anybody else. */
    let alone = came;
    if (ends.length > 2) {
      const green = greenAt(node, left);
      if (green === undefined) wrong('no green');
      const others = directions.get(`${node},${green}`) ?? new Set<number>();
      directions.set(`${node},${green}`, others.add(far));
      if (others.size > 2 || directions.get(`${node},${1 - green!}`)?.has(far)) wrong('green for a street of the other direction');
      while (alone < left && greenAt(node, alone) !== green) alone += 500;
      // The green began between two of these steps.
      while (alone > came && greenAt(node, alone - 1) === green) alone -= 1;
    }
    if (left < came || left < (before.at(-1) ?? 0)) wrong('somebody was overtaken');
    if (left < (before.at(-count) ?? -Infinity) + gap * 1000) wrong('too near to the one before it');
    // Who turns left also waits for those who come the other way.
    const reasons = ends.flatMap((end) => lines.get(`${node},${end.far}`) ?? []);
    if (left > alone && !reasons.some((time) => time >= alone - gap * 1000)) wrong('it waited for nothing');
    const hour = (found[Math.floor(came / HOUR)] ??= { all: 0, tooLong: 0 });
    if (driver !== undefined) {
      passes.all += 1;
      if (left > alone) passes.waited += 1;
      const waits = passes.waits.get(driver) ?? [];
      passes.waits.set(driver, waits);
      waits.push({ came, waited: left - alone });
      // The first ones stand behind the zebra crossing, 12 m from the middle.
      const room = Math.max(1, Math.floor((metresOf(worldOf(), nodes) - 12) / 7.5)) * count;
      hour.all += 1;
      if (before.filter((time) => time > came).length > room) hour.tooLong += 1;
    } else passes.buses += 1;
    lines.set(key, [...before.filter((time) => time > came - 60_000), left]);
  };
  const isCrossing = (node: number | undefined): boolean => (crossings ??= crossingsOf(worldOf())).some((c) => c.node === node);
  return { look, passes, isCrossing };
}

/** A run with `createCrossingCheck` for every car and bus. `doors` is for `watchLines`. */
export function startWithCrossings(...texts: Parameters<typeof load>) {
  const { config, modules, simulation } = load(...texts);
  const { look, passes, isCrossing } = createCrossingCheck(() => sim.world!);
  const doors: Doors = {};
  /** The trip of each vehicle by its row, with its next stop. The row is empty when the trip is over. */
  const trips = new Map<number, { line: number; start: number; stop: number; at: number }>();
  const offsets: number[][] = [];
  /** After an event of a vehicle: did it open its doors? It has not if it only passed a crossing, or came too early. */
  const lookAtDoors = (kind: number, target: number): void => {
    if (![STARTS, COMES, OPENS].includes(kind)) return;
    const vehicles = sim.stores.table('vehicle');
    const vehicle = (row: number, column: string): number => cells(sim, 'vehicle', column).get(row);
    const live: number[] = [];
    vehicles.forEachLive((row) => live.push(row));
    const row = kind === STARTS ? live.find((r) => vehicle(r, 'line') === target && vehicle(r, 'start') === sim.now)! : target;
    if (kind === STARTS) trips.set(row, { line: target, start: sim.now, stop: 0, at: sim.world!.stopAt(target, 0) });
    const isLast = !live.includes(row);
    if (!isLast && !(vehicle(row, 'arrives') === 0 && vehicle(row, 'leaves') > sim.now)) return;
    const trip = trips.get(row)!;
    const { line, start, stop } = trip;
    trip.stop += 1;
    const late = sim.now - start - (offsets[line] ??= offsetsOf(sim.world!, line))[stop]!;
    if (!isLast && late !== vehicle(row, 'late')) throw new Error(`the bus or train of line ${line} is ${late} ms late at stop ${stop}, and says ${vehicle(row, 'late')}`);
    doors.opened?.({ vehicle: row, line, stop, late, isLast });
  };
  /** After a bus has come to the next point of its way. It passes a crossing before it stops, and nothing else changes the time at which it leaves. */
  const lookAtBus = (row: number): void => {
    const trip = trips.get(row)!;
    const world = sim.world!;
    if (world.lineKind(trip.line) === 'train') return;
    const comesToCrossing = (at: number): boolean => isCrossing(world.lineNode(trip.line, at));
    const last = world.stopAt(trip.line, world.stopCount(trip.line) - 1);
    const isStop = (at: number): boolean => upTo(world.stopCount(trip.line)).some((s) => world.stopAt(trip.line, s) === at);
    const from = trip.at;
    do trip.at += 1;
    while (trip.at < last && !comesToCrossing(trip.at) && !isStop(trip.at));
    if (comesToCrossing(trip.at)) look(`bus ${row}`, undefined, world.lineNode(trip.line, trip.at)!, world.lineNode(trip.line, from)!, sim.now, cells(sim, 'vehicle', 'leaves').get(row));
  };
  const watched = modules().map((m): typeof m =>
    m.name !== 'mobility'
      ? m
      : {
          ...m,
          register: (ctx) => {
            const events: typeof ctx.events = (set, handler) =>
              ctx.events(set, (e) => {
                const journey = (column: string): number => cells(sim, 'journey', column).get(e.target);
                const [toNode, isCar] = [e.kind === CAR_COMES ? journey('toNode') : 0, e.kind === CAR_COMES];
                handler(e);
                lookAtDoors(e.kind, e.target);
                if (isCar && mobilityOf(sim).carOf(e.target) === 'road') look(`car ${e.target}`, e.target, toNode, journey('cameFrom'), sim.now, journey('start'));
                if (e.kind === COMES) lookAtBus(e.target);
              });
            m.register(Object.create(ctx, { events: { value: events } }) as typeof ctx);
          },
        },
  );
  const sim: Simulation = createSimulation(config, watched, { ...simulation, audit: 'off', invariants: { everyMinutes: 60, onViolation: 'throw' } });
  return { sim, passes, doors };
}

/** Looks at every car once a minute with `look`, from minute 1 on. */
export function watchCars(sim: Simulation, passes: ReturnType<typeof startWithCrossings>['passes']) {
  const { carOf, carStands, cars } = mobilityOf(sim);
  const { placeOf } = facilitiesOf(sim);
  const drivers = upTo(citizensOf(sim).count()).filter((c) => carOf(c) !== undefined).map((c) => {
    const { home, duty } = citizensOf(sim).describe(c);
    // Where the car was in the minute before.
    return { c, home, duty, was: home as number | 'road', stood: carStands(c)!.facility, trip: { left: 0, from: 0, to: 0 } };
  });
  const problems: string[] = [];
  /** For each hour of the run, how many cars left, and how long the drives that began then waited in lines, in ms. */
  const [departures, waits]: [number[], number[][]] = [[], []];
  /** The drivers who had lunch while the car stood at work. */
  const lunches = new Set<number>();
  let most = 0;
  const parking = (traffic.getIn + traffic.park) * MINUTE;
  /** Nobody can be faster than in a straight line, at the speed of a main street. */
  const leastTime = (from: number, to: number): number => {
    const [a, b] = [from, to].map((f) => sim.world!.entrance(f, 0)) as [number, number];
    return parking + (Math.hypot(sim.world!.nodeX(a) - sim.world!.nodeX(b), sim.world!.nodeY(a) - sim.world!.nodeY(b)) * 3600) / traffic.speed.mainStreet;
  };
  const look = (minute: number): void => {
    const facility = cells(sim, 'journey', 'facility');
    const onRoad = new Set(cars().map((car) => car.people[0]!));
    most = Math.max(most, onRoad.size);
    for (const d of drivers) {
      const { c, was, trip } = d;
      const [is, place] = [carOf(c)!, placeOf(c)];
      /** Whoever brings a child to school can park there and drive on within a minute. */
      const drivesOn = is === 'road' && was === 'road' && facility.get(c) !== trip.to;
      // Criterion 2: at a building, or on the road with the driver in it, and at 03:00 at home.
      if ((is === 'road') !== onRoad.has(c) || (is === 'road' && place !== undefined)) problems.push(`the car of ${c} is in two places at minute ${minute}`);
      if (minute % 1440 === 180 && is !== d.home) problems.push(`the car of ${c} is not at home at 03:00, minute ${minute}`);
      if (is === d.duty && was === d.duty && place !== undefined && place !== d.duty && facilityTypes[sim.world!.facilityType(place)]!.id === 'cafe') lunches.add(c);
      if (was === 'road' && (is !== 'road' || drivesOn)) {
        if (is !== 'road' && is !== trip.to) problems.push(`the drive of ${c} ended at ${is} and not at ${trip.to}`);
        // It left up to a minute before it was seen.
        const less = is === 'road' ? 0 : leastTime(trip.from, carStands(c)!.facility) - (minute * MINUTE - trip.left);
        if (less > 0) problems.push(`the drive of ${c} took ${less} ms less than on empty streets`);
        const lines = passes.waits.get(c)?.filter(({ came }) => came > trip.left) ?? [];
        passes.waits.delete(c);
        (waits[Math.floor(trip.left / HOUR)] ??= []).push(lines.reduce((sum, { waited }) => sum + waited, 0));
      }
      if (is === 'road' && (was !== 'road' || drivesOn)) {
        d.trip = { left: (minute - 1) * MINUTE, from: was === 'road' ? facility.get(c) : d.stood, to: facility.get(c) };
        const hour = Math.floor(d.trip.left / HOUR);
        departures[hour] = (departures[hour] ?? 0) + 1;
      }
      [d.was, d.stood] = [is, carStands(c)?.facility ?? d.stood];
    }
  };
  const inHour = (hour: number) => ({ left: departures[hour] ?? 0, wait: average(waits[hour] ?? [0]) });
  return { look, inHour, problems, lunches, /** The most cars that were on the road at once. */ most: () => most };
}

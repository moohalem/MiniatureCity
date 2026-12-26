/** Watches every car of a run, for the tests of Phase 4: where it is, how long it waits, and who passes a crossing when. */
import { HOUR } from '@cityscape/kernel';
import type { LineKind, WorldView } from '@cityscape/world';
import type { MobilityPorts } from '@cityscape/mobility';
import { createSimulation, type Simulation } from '../src/index.js';
import { loadCore } from './city-support.js';
import { cells, CITIES_TEXT, citizensOf, facilitiesOf, load } from './town-support.js';

const { facilityTypes, traffic } = loadCore().sections;
export const upTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
export const average = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / values.length;
export const mobilityOf = (sim: Simulation) => sim.readPorts<MobilityPorts['read']>('mobility');

/** `carComes` in `mobility`: a car reaches a crossing or its goal. */
const CAR_COMES = 6003;
/** `comes` and `leaves` in `mobility`: a bus reaches a crossing, or leaves a stop, which can be at one. */
const [STARTS, COMES, OPENS, LEAVES] = [6002, 6004, 6005, 6006];
const BUS_EVENTS = [COMES, LEAVES];

const [transport] = (JSON.parse(CITIES_TEXT) as { sections: { transport: Record<LineKind, { speed: number; dwell: number }>[] } }).sections.transport;
/** From the start of a trip in a city to one of its stops by the timetable, in ms. */
export function timeTo(world: WorldView, line: number, stop: number): number {
  const { speed, dwell } = transport![world.lineKind(line)];
  let seconds = 0;
  for (let s = 1; s <= stop; s++) seconds += dwell + Math.ceil(((world.stopDistance(line, s) - world.stopDistance(line, s - 1)) * 3.6) / speed);
  return seconds * 1000;
}

/** Hears when a vehicle has opened its doors: the row `vehicle` at the stop number `stop` of its trip. */
export type Doors = { opened?: (doors: { readonly vehicle: number; readonly line: number; readonly stop: number; readonly late: number; readonly isLast: boolean }) => void };

/**
 * A run in which each car and bus that comes to a crossing is compared with a plain model: it leaves at once, or three seconds after the one that came
 * before it. So nobody is overtaken there. `passes` counts the cars, those that waited, and the buses.
 * `doors` is for `watchLines`.
 */
export function startWithCrossings(...texts: Parameters<typeof load>) {
  const { config, modules, simulation } = load(...texts);
  /** The nodes of the crossings, in the order of the table `crossing`. */
  let nodes: number[] | undefined;
  const crossingsOf = (world: WorldView): number[] =>
    (nodes ??= [...new Set(upTo(world.streetCount).flatMap((s) => [world.streetNode(s, 0), world.streetNode(s, world.streetNodeCount(s) - 1)]))].sort((a, b) => a - b));
  const passes = { all: 0, waited: 0, buses: 0, wrong: [] as string[] };
  const last = new Map<number, number>();
  const doors: Doors = {};
  /** The trip of each vehicle by its row, with its next stop. The row is empty when the trip is over. */
  const trips = new Map<number, { line: number; start: number; stop: number }>();
  /** After an event of a vehicle: did it open its doors? It has not if it only passed a crossing, or came too early. */
  const lookAtDoors = (kind: number, target: number): void => {
    if (doors.opened === undefined || ![STARTS, COMES, OPENS].includes(kind)) return;
    const vehicles = sim.stores.table('vehicle');
    const vehicle = (row: number, column: string): number => cells(sim, 'vehicle', column).get(row);
    const live: number[] = [];
    vehicles.forEachLive((row) => live.push(row));
    const row = kind === STARTS ? live.find((r) => vehicle(r, 'line') === target && vehicle(r, 'start') === sim.now)! : target;
    if (kind === STARTS) trips.set(row, { line: target, start: sim.now, stop: 0 });
    const isLast = !live.includes(row);
    if (!isLast && !(vehicle(row, 'arrives') === 0 && vehicle(row, 'leaves') > sim.now)) return;
    const { line, start, stop } = trips.get(row)!;
    trips.set(row, { line, start, stop: stop + 1 });
    const late = sim.now - start - timeTo(sim.world!, line, stop);
    if (!isLast && late !== vehicle(row, 'late')) throw new Error(`the bus or train of line ${line} is ${late} ms late at stop ${stop}, and says ${vehicle(row, 'late')}`);
    doors.opened({ vehicle: row, line, stop, late, isLast });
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
                const isBus = BUS_EVENTS.includes(e.kind);
                const free = (): number[] => (isBus ? crossingsOf(sim.world!).map((_, c) => cells(sim, 'crossing', 'free').get(c)) : []);
                const [toNode, freeBefore] = [e.kind === CAR_COMES ? journey('toNode') : 0, free()];
                handler(e);
                lookAtDoors(e.kind, e.target);
                const passed = free().findIndex((time, c) => time !== freeBefore[c]);
                if (isBus ? passed < 0 : e.kind !== CAR_COMES || mobilityOf(sim).carOf(e.target) !== 'road') return;
                const node = isBus ? crossingsOf(sim.world!)[passed]! : toNode;
                const [came, left, before] = [sim.now, isBus ? cells(sim, 'vehicle', 'leaves').get(e.target) : journey('start'), last.get(node) ?? -Infinity];
                if (isBus) passes.buses += 1;
                else {
                  passes.all += 1;
                  if (left > came) passes.waited += 1;
                }
                if (left !== Math.max(came, before + traffic.gap * 1000)) passes.wrong.push(`${isBus ? 'bus' : 'car'} ${e.target} came to crossing ${node} at ${came} and left at ${left}, the one before at ${before}`);
                last.set(node, left);
              });
            m.register(Object.create(ctx, { events: { value: events } }) as typeof ctx);
          },
        },
  );
  const sim: Simulation = createSimulation(config, watched, { ...simulation, audit: 'off', invariants: { everyMinutes: 60, onViolation: 'throw' } });
  return { sim, passes, doors };
}

/** Looks at every car once a minute with `look`, from minute 1 on. */
export function watchCars(sim: Simulation) {
  const { carOf, cars, driveTime } = mobilityOf(sim);
  const { placeOf } = facilitiesOf(sim);
  const drivers = upTo(citizensOf(sim).count()).filter((c) => carOf(c) !== undefined).map((c) => {
    const { home, duty } = citizensOf(sim).describe(c);
    // Where the car was in the minute before, and whether they were in the same building. Otherwise they first walk to it.
    return { c, home, duty, was: home as number | 'road', wasThere: true, trip: { left: 0, free: 0, to: 0, walks: false } };
  });
  const problems: string[] = [];
  /** For each hour of the run, how many cars left, and how long the drives that began then had to wait, in ms. */
  const [departures, waits]: [number[], number[][]] = [[], []];
  /** The drivers who had lunch while the car stood at work. */
  const lunches = new Set<number>();
  let most = 0;
  const look = (minute: number): void => {
    const [since, facility] = [cells(sim, 'citizen', 'since'), cells(sim, 'journey', 'facility')];
    const onRoad = new Set(cars().map((car) => car.people[0]!));
    most = Math.max(most, onRoad.size);
    for (const d of drivers) {
      const { c, was, trip } = d;
      const [is, place, now] = [carOf(c)!, placeOf(c), since.get(c)];
      // Criterion 2: at a building, or on the road with the driver in it, and at 03:00 at home.
      if ((is === 'road') !== onRoad.has(c) || (is === 'road' && place !== undefined)) problems.push(`the car of ${c} is in two places at minute ${minute}`);
      if (minute % 1440 === 180 && is !== d.home) problems.push(`the car of ${c} is not at home at 03:00, minute ${minute}`);
      if (is === d.duty && was === d.duty && place !== undefined && place !== d.duty && facilityTypes[sim.world!.facilityType(place)]!.id === 'cafe') lunches.add(c);
      // Whoever brings a child to school can park there and drive on within a minute.
      if (was === 'road' && now !== trip.left) {
        if (is !== 'road' && is !== trip.to) problems.push(`the drive of ${c} ended at ${is} and not at ${trip.to}`);
        const waited = now - trip.left - trip.free;
        if (waited < 0) problems.push(`the drive of ${c} took ${-waited} ms less than on empty streets`);
        if (!trip.walks) (waits[Math.floor(trip.left / HOUR)] ??= []).push(waited);
      }
      if (is === 'road' && now !== trip.left) {
        const from = was === 'road' ? trip.to : was;
        d.trip = { left: now, free: driveTime(from, facility.get(c)), to: facility.get(c), walks: was !== 'road' && !d.wasThere };
        const hour = Math.floor(now / HOUR);
        departures[hour] = (departures[hour] ?? 0) + 1;
      }
      [d.was, d.wasThere] = [is, place === is];
    }
  };
  const inHour = (hour: number) => ({ left: departures[hour] ?? 0, wait: average(waits[hour] ?? [0]) });
  return { look, inHour, problems, lunches, /** The most cars that were on the road at once. */ most: () => most };
}

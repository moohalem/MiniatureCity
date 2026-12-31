/** Tickets for buses and trains (Phase 8 step 2): one for each person and journey. */
import type { MobilityMessages } from '@cityscape/mobility';
import { simTime, unwrap } from '@cityscape/kernel';
import { expect, it } from 'vitest';
import { createSimulation, restoreSimulation, type Simulation } from '../src/index.js';
import { mobilityOf, upTo } from './cars-support.js';
import { clock, CORE_TEXT, loadCore } from './city-support.js';
import { createScript } from './support.js';
import { cells, CITIES_TEXT, citizensOf, facilitiesOf, load, SLOW } from './town-support.js';

const { fare } = loadCore().sections.economy;
const [WAIT, RIDE] = [3, 4];
const FARE = 15;
/** Small buses and trains, so that many people do not get in. */
const SMALL = CITIES_TEXT.replace('"headway": 10, "capacity": 60', '"headway": 10, "capacity": 20').replace('"headway": 10, "capacity": 200', '"headway": 10, "capacity": 60');
const withFare = (cents: number): string => {
  const pack = JSON.parse(CORE_TEXT) as { sections: { economy: { fare: number } } };
  pack.sections.economy.fare = cents;
  return JSON.stringify(pack);
};
/** The people in each bus and train, by its line and the start of its trip. */
const riders = (sim: Simulation): string => JSON.stringify(mobilityOf(sim).vehicles().map((v) => [v.line, v.start, v.late, v.riders]));

it('everybody from 11 years on pays once for a journey: also with a change, a full bus or train at the start or at the change, and a bus that breaks down', () => {
  expect(SMALL).not.toBe(CITIES_TEXT);
  const { config, modules, simulation } = load(CORE_TEXT, SMALL, 'garden-suburb', 1, 'city');
  /** Who did not get in: without a ticket, or with the one of their journey. */
  const denied = [new Set<number>(), new Set<number>()] as const;
  const watch = createScript(['mobility'], (ctx) => {
    ctx.subscribe<MobilityMessages, 'boardingDenied'>('boardingDenied', ({ payload: { traveller } }) => void denied[ctx.stores.table('journey').col('ticket' as never).get(traveller) as 0 | 1].add(traveller));
  });
  const sim = createSimulation(config, [...modules(), watch], { ...simulation, audit: 'off', invariants: { everyMinutes: 60, onViolation: 'throw' } });
  const { placeOf } = facilitiesOf(sim);
  const goal = cells(sim, 'journey', 'facility');
  const people = upTo(citizensOf(sim).count()).map((c) => citizensOf(sim).describe(c));
  /** Who is on a journey on which they rode, where it goes to, and in what they rode. */
  const journeys = new Map<number, { to: number; trips: Set<string> }>();
  const expected = new Map<number, number>();
  let [changes, forFree] = [0, 0];
  /** Who was in a bus when it broke down, and who of them went on by another one to the same place. */
  const [stranded, wentOn] = [new Map<number, string>(), new Set<number>()];
  let before = new Map<string, readonly number[]>();
  sim.advanceTo(simTime(clock(0, 5)));
  while (sim.now < clock(0, 23, 45)) {
    // Every ride takes longer than this.
    sim.advanceTo(simTime(sim.now + 15_000));
    if (sim.now === clock(0, 7, 40) || sim.now === clock(0, 17, 10)) {
      for (const line of upTo(sim.world!.lineCount).filter((l) => sim.world!.lineKind(l) === 'bus')) sim.submit({ k: 'startEvent', type: 'bus-breakdown', line, stop: 2 });
    }
    for (const [c, { to }] of journeys) if (placeOf(c) !== undefined || goal.get(c) !== to) journeys.delete(c);
    const now = new Map<string, readonly number[]>();
    for (const { line, start, riders, broken } of mobilityOf(sim).vehicles()) {
      const trip = `${line} at ${start}`;
      if (broken) for (const c of before.get(trip) ?? []) stranded.set(c, trip);
      now.set(trip, riders);
      for (const c of riders) {
        const journey = journeys.get(c);
        if (journey?.trips.has(trip)) continue;
        if (journey) {
          journey.trips.add(trip);
          changes += 1;
          if (journey.trips.has(stranded.get(c) ?? '')) wentOn.add(c);
          continue;
        }
        journeys.set(c, { to: goal.get(c), trips: new Set([trip]) });
        const { household, stage } = people[c]!;
        if (stage === 'child') forFree += 1;
        else expected.set(household, (expected.get(household) ?? 0) + 1);
      }
    }
    before = now;
  }
  const paid = new Map<number, number>();
  const firstHousehold = sim.stores.table('account').count - sim.stores.table('household').count;
  const [from, amount, reason] = ['from', 'amount', 'reason'].map((column) => cells(sim, 'posting', column)) as [{ get(row: number): number }, { get(row: number): number }, { get(row: number): number }];
  for (const row of upTo(sim.stores.table('posting').count)) {
    if (reason.get(row) !== FARE) continue;
    expect(amount.get(row)).toBe(fare);
    paid.set(from.get(row) - firstHousehold, (paid.get(from.get(row) - firstHousehold) ?? 0) + 1);
  }
  const sorted = (counts: Map<number, number>): [number, number][] => [...counts].sort(([a], [b]) => a - b);
  expect(sorted(paid)).toEqual(sorted(expected));
  // All of it did happen.
  for (const count of [changes, forFree, denied[0].size, denied[1].size, wentOn.size]) expect(count).toBeGreaterThan(5);
}, SLOW);

it('who cannot pay rides all the same, as if it were free, and the week counts the ticket as not paid; also after a save on the way', async () => {
  const run = (cents: number) => {
    const { config, modules, simulation } = load(withFare(cents), undefined, 'old-town', 1, 'city');
    const options = { ...simulation, audit: 'off' } as const;
    return { sim: createSimulation(config, modules(), options), again: async (bytes: Uint8Array) => unwrap(await restoreSimulation(bytes, config, modules(), options)) };
  };
  const [free, dear] = [run(0), run(1_000_000_000)];
  let saved: Uint8Array | undefined;
  for (let time = clock(0, 6); time <= clock(0, 19); time += 5 * 60_000) {
    for (const { sim } of [free, dear]) sim.advanceTo(simTime(time));
    expect(riders(dear.sim)).toBe(riders(free.sim));
    if (time === clock(0, 17, 20)) saved = await dear.sim.save();
  }
  const everybody = upTo(dear.sim.stores.table('journey').count);
  const sums = (sim: Simulation, column: string): number => upTo(sim.stores.table('account').count).reduce((all, row) => all + cells(sim, 'account', column).get(row), 0);
  expect(sums(dear.sim, 'unpaid') / 1_000_000_000).toBeGreaterThan(500);
  expect(sums(dear.sim, 'unpaid') % 1_000_000_000).toBe(0);
  expect(sums(free.sim, 'unpaid')).toBe(0);
  expect(everybody.map((c) => cells(dear.sim, 'journey', 'ticket').get(c))).toEqual(everybody.map((c) => cells(free.sim, 'journey', 'ticket').get(c)));

  const rest = await dear.again(saved!);
  const onTheWay = everybody.filter((c) => cells(rest, 'journey', 'ticket').get(c) === 1 && [WAIT, RIDE].includes(cells(rest, 'journey', 'leg').get(c)));
  expect(onTheWay.length).toBeGreaterThan(5);
  rest.advanceTo(dear.sim.now);
  expect(rest.stateHash()).toEqual(dear.sim.stateHash());
}, SLOW);

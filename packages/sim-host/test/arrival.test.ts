/** Planned and actual arrival (Phase 8 step 3): set when somebody leaves a place, and when they stand at the door of the next one. */
import type { MobilityMessages, MobilityPorts } from '@cityscape/mobility';
import { DAY, MINUTE, simTime, unwrap } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { createSimulation, restoreSimulation, type CityCitizen, type Simulation } from '../src/index.js';
import { mobilityOf, upTo } from './cars-support.js';
import { clock, CORE_TEXT, createCity, editedCore, loadCore, placeIn } from './city-support.js';
import { createScript } from './support.js';
import { cells, CITIES_TEXT, citizensOf, facilitiesOf, load, SLOW } from './town-support.js';

type Times = ReturnType<MobilityPorts['read']['journeyTimes']>;
const [NONE, ARRIVED, WAIT, RIDE, DRIVE] = [0, 2, 3, 4, 7];
const breakBuses = (sim: Simulation, stops: readonly number[]): void => {
  const world = sim.world!;
  for (const line of upTo(world.lineCount).filter((l) => world.lineKind(l) === 'bus')) for (const stop of stops) sim.submit({ k: 'startEvent', type: 'bus-breakdown', line, stop });
};

describe('10,000 people for a day', () => {
  it('arrive with the time that they had when they left, whatever happens on the way', async () => {
    // Small buses and trains, so that many people do not get in.
    const cities = CITIES_TEXT.replace('"headway": 10, "capacity": 60', '"headway": 10, "capacity": 20').replace('"headway": 10, "capacity": 200', '"headway": 10, "capacity": 60');
    expect(cities).not.toBe(CITIES_TEXT);
    const { config, modules, simulation, queries } = load(CORE_TEXT, cities, 'garden-suburb', 1, 'city');
    /** For everybody on the way: when they set off and should arrive, as `options` said, and with what they set off. Whoever drives on at once has two of them until their arrival is heard here. */
    const planned = new Map<number, { began: number; at: number; by: string }[]>();
    /** What everybody heard when they arrived the last time. */
    const last = new Map<number, Times>();
    const [problems, came]: [string[], Record<string, number>] = [[], { walk: 0, ride: 0, drive: 0, companion: 0 }];
    let [again, cameOut] = [0, 0];
    /** `mobility`, with a look at every request. */
    const watched = modules().map((m): typeof m => (m.name !== 'mobility' ? m : {
      ...m,
      register: (ctx) => {
        const exposePorts: typeof ctx.exposePorts = (ports) => {
          const { read, request } = ports as unknown as MobilityPorts;
          const start: typeof request.start = (who, to, by, companions = []) => {
            const goesOn = legOf(who) === WAIT && cells(sim, 'journey', 'facility').get(who) === to;
            const at = ctx.clock.now + read.options(who, to)[by]!;
            if (goesOn) again += 1;
            request.start(who, to, by, companions);
            if (!goesOn) for (const c of [who, ...companions]) planned.set(c, [...(planned.get(c) ?? []), { began: ctx.clock.now, at, by: c === who ? by : 'companion' }]);
          };
          const goOutside: typeof request.goOutside = (who) => {
            const before = read.journeyTimes(who);
            request.goOutside(who);
            cameOut += 1;
            if (JSON.stringify(read.journeyTimes(who)) !== JSON.stringify(before)) problems.push(`${who} has other times after coming out`);
          };
          ctx.exposePorts({ read, request: { ...request, start, goOutside } } as unknown as typeof ports);
        };
        m.register(Object.create(ctx, { exposePorts: { value: exposePorts } }) as typeof ctx);
      },
    }));
    const listener = createScript(['mobility'], (ctx) => {
      ctx.subscribe<MobilityMessages, 'journeyArrived'>('journeyArrived', ({ payload: { traveller, began, plannedArrival, actualArrival } }) => {
        const [plan, ...next] = planned.get(traveller) ?? [];
        planned.set(traveller, next);
        if (plan?.at !== plannedArrival || plan.began !== began || actualArrival !== ctx.clock.now) problems.push(`${traveller} should arrive at ${plan?.at}, and hears ${plannedArrival} and ${actualArrival} at ${ctx.clock.now}`);
        else came[plan.by]! += 1;
        last.set(traveller, { began, plannedArrival, actualArrival });
      });
    });
    const options = { ...simulation, audit: 'off', invariants: { everyMinutes: 60, onViolation: 'throw' } } as const;
    const sim: Simulation = createSimulation(config, [...watched, listener], options);
    const legOf = (who: number): number => (who < sim.stores.table('journey').count ? cells(sim, 'journey', 'leg').get(who) : NONE);
    const timesOf = (of: Simulation, who: number): Times => mobilityOf(of).journeyTimes(who);
    const people = upTo(citizensOf(sim).count());
    const onPage = (who: number): Times => {
      const { began, plannedArrival, actualArrival } = queries['city.citizen'](sim, { citizen: who }) as CityCitizen;
      return began === undefined || plannedArrival === undefined ? undefined : { began, plannedArrival, ...(actualArrival === undefined ? {} : { actualArrival }) };
    };
    /** The fullest office has an alarm. */
    const alarm = (): void => {
      const at = people.map((c) => facilitiesOf(sim).placeOf(c)).filter((f) => f !== undefined && sim.world!.capacity(f, 'staff') > 30 && sim.world!.capacity(f, 'student') === 0);
      const [building] = [...new Set(at)].sort((a, b) => at.filter((f) => f === b).length - at.filter((f) => f === a).length);
      sim.submit({ k: 'startEvent', type: 'fire-alarm', facility: building! });
    };
    const happens: [number, () => unknown][] = [
      [clock(0, 7, 40), () => breakBuses(sim, [2])],
      [clock(0, 8), () => sim.submit({ k: 'setRain', raining: true })],
      [clock(0, 9), () => sim.submit({ k: 'setRain', raining: false })],
      [clock(0, 11), alarm],
      [clock(0, 17), () => breakBuses(sim, [2])],
    ];
    const seen = { late: 0, riding: 0, driving: 0 };
    for (let time = 0; time < DAY; time += 20 * MINUTE) {
      sim.advanceTo(simTime(time));
      happens.find(([at]) => at === time)?.[1]();
      for (const c of people) {
        const times = timesOf(sim, c);
        const plan = planned.get(c)?.[0];
        // Whoever is on the way has no arrival yet, and whoever is not has the times that they heard.
        if (plan ? times?.plannedArrival !== plan.at || times.began !== plan.began || times.actualArrival !== undefined : JSON.stringify(times) !== JSON.stringify(last.get(c))) problems.push(`${c} has ${JSON.stringify(times)} at ${time}, and planned ${plan?.at}`);
        if ((plan !== undefined) !== ![NONE, ARRIVED].includes(legOf(c))) problems.push(`${c} is on leg ${legOf(c)} at ${time}`);
        if (plan && plan.at < time) seen.late += 1;
        if (plan && legOf(c) === RIDE) seen.riding += 1;
        if (plan && legOf(c) === DRIVE) seen.driving += 1;
      }
      const some = people.filter((c) => c % 50 === 0 || (planned.get(c)?.length && c % 5 === 0));
      expect(some.map(onPage)).toEqual(some.map((c) => timesOf(sim, c)));
      if (time === clock(0, 17, 20)) {
        const rest = unwrap(await restoreSimulation(await sim.save(), config, [...modules(), createScript(['mobility'], () => undefined)], options));
        expect([...planned.values()].filter(({ length }) => length > 0).length).toBeGreaterThan(50);
        expect(people.map((c) => timesOf(rest, c))).toEqual(people.map((c) => timesOf(sim, c)));
      }
    }
    expect(problems).toEqual([]);
    // All of it did happen.
    const happened = { ...came, ...seen, again, cameOut };
    expect(Object.entries(happened).filter(([, count]) => count <= 20)).toEqual([]);
  }, SLOW);
});

describe('one traveller of the district', () => {
  const core = editedCore(({ bus }) => (bus['capacity'] = 1));
  const [home, office, grocery] = ['south-apartments-1', 'west-office', 'grocery-a'].map((id) => placeIn(loadCore(), id)) as [number, number, number];
  const NOON = clock(0, 12);

  it('keeps the first planned time after a full bus, and is late before they arrive', () => {
    const arrivals: [number, number, number][] = [];
    let expected = 0;
    const { sim, mobility } = createCity(core, (f, _, m) => ({
      steps: [
        [NOON, () => [0, 1].forEach((c) => f.request.requestEntry(c, home, 'sleep'))],
        [NOON + MINUTE, () => ((expected = NOON + MINUTE + m.read.options(0, office).ride!), m.request.start(1, office, 'ride'))],
        [NOON + MINUTE + 1, () => m.request.start(0, office, 'ride')],
      ],
      onDenied: (who, to) => m.request.start(who, to, 'walk'),
      onArrived: (who, place) => arrivals.push([who, place, sim.now]),
    }));
    sim.advanceTo(simTime(NOON));
    expect(mobility.read.journeyTimes(0)).toBeUndefined();
    sim.advanceTo(simTime(NOON + 2 * MINUTE));
    const times = mobility.read.journeyTimes(0)!;
    expect(times).toEqual({ began: NOON + MINUTE + 1, plannedArrival: expected });
    // The bus of 12:10 has one seat. They walk, and are not there when they thought they would be.
    sim.advanceTo(simTime(expected + MINUTE));
    expect(arrivals.map(([who]) => who)).toEqual([1]);
    expect(mobility.read.journeyTimes(1)!.actualArrival).toBe(arrivals[0]![2]);
    expect(mobility.read.journeyTimes(0)).toEqual(times);
    sim.advanceTo(simTime(expected + 30 * MINUTE));
    expect(mobility.read.journeyTimes(0)).toEqual({ ...times, actualArrival: arrivals[1]![2] });
  });

  it('has a new planned time when they go to another place from a stop, and nobody hears that they came to the first one', () => {
    const arrivals: number[] = [];
    const { sim, mobility } = createCity(core, (f, _, m) => ({
      steps: [
        [NOON, () => [0, 1].forEach((c) => f.request.requestEntry(c, home, 'sleep'))],
        [NOON + MINUTE, () => m.request.start(1, office, 'ride')],
        [NOON + MINUTE + 1, () => m.request.start(0, office, 'ride')],
      ],
      onDenied: (who) => {
        began = sim.now;
        expected = began + m.read.options(who, grocery).walk;
        m.request.start(who, grocery, 'walk');
      },
      onArrived: (who, place) => who === 0 && arrivals.push(place),
    }));
    let [began, expected] = [0, 0];
    sim.advanceTo(simTime(NOON + 11 * MINUTE));
    const { plannedArrival } = mobility.read.journeyTimes(0)!;
    expect(expected).toBeGreaterThan(0);
    expect(mobility.read.journeyTimes(0)).toEqual({ began, plannedArrival: expected });
    sim.advanceTo(simTime(NOON + 60 * MINUTE));
    expect(arrivals).toEqual([grocery]);
    expect(mobility.read.journeyTimes(0)).toEqual({ began, plannedArrival, actualArrival: plannedArrival });
  });
});

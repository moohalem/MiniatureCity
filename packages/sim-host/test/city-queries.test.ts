/** What a page can ask about the city (Phase 1 PR 12), on the real district. */
import { POSTING_REASONS } from '@cityscape/economy';
import { DAY, MINUTE, simTime } from '@cityscape/kernel';
import type { MobilityPorts } from '@cityscape/mobility';
import { PROTOCOL_VERSION } from '@cityscape/protocol';
import { describe, expect, it } from 'vitest';
import { cityQueries, loadCity, startWorker, WORKER_QUERY_KINDS, type CityCitizen, type CityMap, type CityNow } from '../src/index.js';
import { accountsOf, clock, CORE_TEXT, createDistrict, editedCore, loadCore, placeIn, type City } from './city-support.js';
import { cell, dutyOf, homeOf, legOf, PEOPLE, stageOf } from './people-support.js';
import { citizensOf, facilitiesOf, start } from './town-support.js';
import { ManualTimers, ManualWall, RecordingScope } from './worker.js';

const SLOW = 60_000;
const core = loadCore();
const { district } = core.sections;
const ask = cityQueries(core);
const map = ({ sim }: City): CityMap => ask['city.map'](sim, {}) as CityMap;
const now = ({ sim }: City): CityNow => ask['city.now'](sim, {}) as CityNow;
const citizen = ({ sim }: City, c: number): CityCitizen => ask['city.citizen'](sim, { citizen: c }) as CityCitizen;

it('`city.now` shows everybody exactly once, all day, and changes nothing', () => {
  const [city, unasked] = [createDistrict(core, { audit: 'off' }), createDistrict(core, { audit: 'off' })];
  let [riders, waited] = [0, 0];
  /** The leg of somebody, or of whoever takes them along. */
  const leg = (c: number): number => legOf(city, city.mobility.read.leaderOf(c) ?? c);
  for (let minute = 0; minute <= 24 * 60; minute++) {
    city.sim.advanceTo(simTime(minute * MINUTE));
    const { now: time, holiday, facilities, travellers, vehicles, waiting } = now(city);
    const atStops = PEOPLE.filter((c) => leg(c) === 3);
    const away = PEOPLE.filter((c) => city.facilities.read.placeOf(c) === undefined);
    const wrong = [
      time !== minute * MINUTE,
      holiday,
      travellers.map((t) => t.citizen).join() !== away.join(),
      facilities.some(({ awake }, f) => awake !== PEOPLE.filter((c) => city.facilities.read.placeOf(c) === f && citizen(city, c).activity !== 'sleep').length),
      facilities.some(({ open, inside }, f) => inside !== PEOPLE.filter((c) => city.facilities.read.placeOf(c) === f).length || open !== city.facilities.read.isOpen(f)),
      vehicles.flatMap((b) => b.riders).sort((a, b) => a - b).join() !== PEOPLE.filter((c) => legOf(city, c) === 4).join(),
      vehicles.some((b) => b.riders.some((c) => !travellers.some((t) => t.citizen === c && t.x === b.x && t.y === b.y))),
      waiting.flat().reduce((a, b) => a + b, 0) !== atStops.length,
      [...atStops, ...vehicles.flatMap((b) => b.riders)].some((c) => citizen(city, c).line !== 0),
      // The first bus leaves at 06:00, and the last one, of 21:30, takes 10:53.
      (minute < 6 * 60 || minute > 21 * 60 + 40) !== (vehicles.length === 0),
    ];
    if (wrong.includes(true)) expect([minute, wrong]).toEqual([minute, wrong.map(() => false)]);
    riders += vehicles.reduce((n, b) => n + b.riders.length, 0);
    waited += atStops.length;
  }
  expect(riders).toBeGreaterThan(100);
  expect(waited).toBeGreaterThan(100);
  unasked.sim.advanceTo(city.sim.now);
  expect(city.minutes).toEqual(unasked.minutes);
}, SLOW);

it('`city.now` says when it is a holiday', () => {
  const city = createDistrict(core, { audit: 'off', invariants: 'off' });
  const holidays = [0, 1, 2, 3, 4, 5].filter((day) => (city.sim.advanceTo(simTime(clock(day, 12))), now(city).holiday));
  expect(holidays).toEqual([3]);
}, SLOW);

it('all questions pass the ownership audit, with people on the bus', () => {
  // 48 people, three households of each kind. A parent and a child ride a bus at 07:58.
  const pack = editedCore(({ households }) => {
    for (const h of households) h['count'] = 3;
  });
  const [city, unasked] = [createDistrict(pack), createDistrict(pack)];
  let riders = 0;
  for (let minute = 7 * 60 + 50; minute <= 8 * 60; minute++) {
    city.sim.advanceTo(simTime(minute * MINUTE));
    map(city);
    riders += now(city).vehicles.reduce((n, b) => n + b.riders.length, 0);
    for (let c = 0; c < 48; c++) citizen(city, c);
  }
  expect(riders).toBeGreaterThan(0);
  unasked.sim.advanceTo(city.sim.now);
  expect(city.minutes).toEqual(unasked.minutes);
}, SLOW);

it('shows cars and everybody in them, and says where the car of a driver is', () => {
  const sim = start(undefined, undefined, 'garden-suburb');
  const { carOf, carStands, positionOf } = sim.readPorts<MobilityPorts['read']>('mobility');
  const { placeOf } = facilitiesOf(sim);
  const everybody = Array.from({ length: citizensOf(sim).count() }, (_, c) => c);
  const person = (c: number): CityCitizen => ask['city.citizen'](sim, { citizen: c }) as CityCitizen;
  let [families, most] = [0, 0];
  for (let minute = 7 * 60; minute <= 9 * 60; minute += 2) {
    sim.advanceTo(simTime(minute * MINUTE));
    const { travellers, cars, facilities } = ask['city.now'](sim, {}) as CityNow;
    expect(facilities.map((f) => f.cars)).toEqual(facilities.map((_, f) => everybody.filter((c) => carStands(c)?.facility === f).length));
    // A car park says which car is in which space, and everything else has none.
    facilities.forEach(({ parked }, f) => {
      expect(parked?.filter(({ comes }) => comes !== true).map(({ citizen, space }) => ({ citizen, space })).sort((a, b) => a.citizen - b.citizen)).toEqual(sim.world!.spaces(f) === 0 ? undefined : everybody.flatMap((c) => (carStands(c)?.facility === f ? [{ citizen: c, space: carStands(c)!.space }] : [])));
    });
    expect(travellers.map((t) => t.citizen)).toEqual(everybody.filter((c) => placeOf(c) === undefined));
    for (const { citizen: c, x, y } of travellers) expect({ x, y }).toEqual(positionOf(c));
    expect(cars.map((car) => car.people[0]!).sort((a, b) => a - b)).toEqual(everybody.filter((c) => carOf(c) === 'road'));
    for (const { people: [driver, ...others] } of cars) {
      expect(person(driver!)).toMatchObject({ car: 'road', activity: 'walk', company: others });
      for (const c of others) expect(person(c)).not.toHaveProperty('car');
      families += others.length > 0 ? 1 : 0;
    }
    most = Math.max(most, cars.length);
  }
  expect(families).toBeGreaterThan(0);
  expect(most).toBeGreaterThan(10);
  const [driver, place] = everybody.map((c) => [c, carStands(c)] as const).find(([, car]) => car?.space !== undefined)!;
  expect(person(driver).car).toBe(place!.facility);
}, SLOW);

it('`city.map` is the district of the pack', () => {
  const { footways, facilities, lines, streets } = map(createDistrict(core));
  const node = (id: string): { x: number; y: number } => {
    const { x, y } = district.nodes.find((n) => n.id === id)!;
    return { x, y };
  };
  const footway = (ends: readonly { x: number; y: number }[]): string => ends.map(({ x, y }) => `${x},${y}`).sort().join(' ');
  expect(footways.map(footway).sort()).toEqual(district.edges.map((e) => footway(e.map(node))).sort());
  const holds = (type: string): number => Object.values(core.sections.facilityTypes.find((t) => t.id === type)!.capacity).reduce((sum, n) => sum + n, 0);
  expect(facilities).toEqual(district.facilities.map(({ type, footprint }) => ({ type, people: holds(type), footprint: footprint.map(([x, y]) => ({ x, y })) })));
  expect(streets).toEqual([]);
  const path = district.route.map((p) => ('stop' in p ? node(p.stop) : { x: p[0], y: p[1] }));
  // The way back to the first point is not in the pack.
  expect(lines).toEqual([{ kind: 'bus', path: [...path, path[0]], stops: path.filter((_, i) => 'stop' in district.route[i]!) }]);
});

it('`city.citizen` tells how somebody is doing: asleep, on the way and at work', () => {
  const city = createDistrict(core, { audit: 'off' });
  // Without children, whom they would take to school first.
  const worker = PEOPLE.find((c) => city.economy.read.positionOf(c)?.facility === placeIn(core, 'west-office') && !PEOPLE.some((m) => stageOf(city, m) === 'child' && cell(city, m, 'household') === cell(city, c, 'household')))!;
  const [home, duty] = [homeOf(city, worker), dutyOf(core, city, worker)!.place];
  const household = cell(city, worker, 'household');
  const money = (): number => city.economy.read.balance(household);
  const others = (some: (c: number) => boolean): number[] => PEOPLE.filter((c) => c !== worker && some(c));
  const same = { stage: 'adult', home, duty, family: others((c) => cell(city, c, 'household') === household), company: [] };

  const { hunger: atStart, portions, friends, ...asleep } = citizen(city, worker);
  // Friends work at the same place.
  expect(friends.length).toBeGreaterThan(0);
  expect(friends.filter((f) => dutyOf(core, city, f)?.place !== duty)).toEqual([]);
  expect(asleep).toEqual({ ...same, activity: 'sleep', place: home, money: money(), week: city.economy.read.lastWeek(household) });
  expect(portions).toBe(core.sections.portions.start * PEOPLE.filter((c) => cell(city, c, 'household') === household).length);
  expect(atStart).toBe(core.sections.needs.hunger.start);

  const until = (activity: string): CityCitizen => {
    while (citizen(city, worker).activity !== activity) city.sim.advanceTo(simTime(city.sim.now + MINUTE));
    return citizen(city, worker);
  };
  const walking = until('walk');
  expect(walking).toMatchObject({ ...same, goal: 'work', money: money() });
  expect('place' in walking).toBe(false);
  expect(city.sim.now).toBeLessThan(clock(0, 9));
  const working = until('work');
  expect(working).toMatchObject({ ...same, place: duty });
  expect('goal' in working).toBe(false);
  // An hour without food.
  city.sim.advanceTo(simTime(city.sim.now + 60 * MINUTE));
  expect(citizen(city, worker).hunger).toBeLessThan(working.hunger);
}, SLOW);

it('`city.citizen` and `city.money` say what a household, a business and the city got and paid after the first payday, with the payments of the second one', () => {
  const city = createDistrict(core, { audit: 'off' });
  const accounts = accountsOf(core);
  const money = (args: Parameters<(typeof ask)['city.money']>[1]): unknown => ask['city.money'](city.sim, args);
  const nothing = Object.fromEntries([...POSTING_REASONS, 'unpaid'].map((reason) => [reason, 0]));
  expect(money({})).toEqual({ money: city.balances()[accounts.city], week: nothing });

  // On Friday at noon. Its payments belong to the week before it.
  const payday = clock(4, 12);
  city.sim.advanceTo(simTime(payday + 7 * DAY));
  const week = (account: number): unknown => {
    const sums: Record<string, number> = { ...nothing };
    for (const { time, from, to, amount, reason } of city.postings()) {
      if (time <= payday || time > payday + 7 * DAY) continue;
      if (from === account) sums[reason]! -= amount;
      if (to === account) sums[reason]! += amount;
    }
    return sums;
  };
  const balance = (account: number): number => city.balances()[account]!;
  expect(money({})).toEqual({ money: balance(accounts.city), week: week(accounts.city) });
  const businesses = core.sections.district.facilities.flatMap(({ type }, f) => (core.sections.facilityTypes.find((t) => t.id === type)!.capacity.staff > 0 ? [f] : []));
  expect(businesses.length).toBeGreaterThan(3);
  for (const facility of businesses) expect(money({ facility })).toEqual({ money: balance(accounts.business(facility)), week: week(accounts.business(facility)) });
  for (const c of PEOPLE) {
    const account = accounts.household(cell(city, c, 'household'));
    expect(citizen(city, c)).toMatchObject({ money: balance(account), week: week(account) });
  }
  const home = core.sections.district.facilities.findIndex(({ type }) => type === 'house');
  for (const facility of [home, -1, 0.5, '1', core.sections.district.facilities.length]) expect(typeof money({ facility })).toBe('string');
}, SLOW);

describe('in the worker', () => {
  const v = PROTOCOL_VERSION;
  const scope = new RecordingScope();
  startWorker({ ...loadCity(CORE_TEXT, 1), paused: true, wall: new ManualWall(), timers: new ManualTimers() }, scope);
  let id = 0;
  const query = (kind: string, args: Record<string, unknown> = {}): unknown => {
    scope.send({ v, t: 'query', request: { v, id: ++id, kind, args } });
    return scope.of('query-result').at(-1)!['response'];
  };

  it('are named in `ready`, and answered while paused', () => {
    expect(scope.of('ready')[0]).toMatchObject({ queryKinds: [...WORKER_QUERY_KINDS, 'city.map', 'city.now', 'city.moves', 'city.citizen', 'city.money', 'city.stop'], paused: true });
    const city = createDistrict(core);
    const retiree = PEOPLE.find((c) => stageOf(city, c) === 'retiree')!;
    const answer = query('city.citizen', { citizen: retiree });
    expect(answer).toEqual({ v, id, ok: true, result: citizen(city, retiree) });
    expect(answer).not.toHaveProperty('result.duty');
    expect(query('city.now')).toEqual({ v, id, ok: true, result: now(city) });
    expect(query('city.map')).toEqual({ v, id, ok: true, result: map(city) });
    expect(query('host.config')).toMatchObject({ ok: true });
  });

  it('refuse an unknown citizen or argument', () => {
    for (const wrong of [100, -1, 0.5, '1', null]) expect(query('city.citizen', { citizen: wrong })).toMatchObject({ ok: false, error: { code: 'bad-args' } });
    for (const kind of ['city.citizen', 'city.now', 'city.map']) expect(query(kind, { bus: 1 })).toMatchObject({ ok: false, error: { code: 'bad-args', message: 'unknown argument(s): bus' } });
    for (const since of [-1, '1', undefined]) expect(query('city.moves', { ...(since === undefined ? {} : { since }) })).toMatchObject({ ok: false, error: { code: 'bad-args' } });
    expect(query('city.citizen')).toMatchObject({ ok: false, error: { code: 'bad-args' } });
  });
});

it('`readPorts` refuses a domain without ports', () => {
  expect(() => createDistrict(core).sim.readPorts('nobody')).toThrow('exposes no ports');
});

it('`loadCity` refuses a broken pack', () => {
  expect(() => loadCity('{}', 1)).toThrow('core pack');
});

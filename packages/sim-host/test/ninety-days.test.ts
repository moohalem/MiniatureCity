/**
 * T1 of PHASE_8_PLAN.md §9.1, an early look at scenario 7: 90 days of a large city of each character, with random events and all invariants every
 * hour. The same run again has the same state at each hour, and so has a run that was saved on day 45, loaded and went on. If two runs differ, it
 * says from which minute. The numbers of the scenario are printed beside their limits. One that is missed is a result, and does not fail.
 *
 * It takes about half an hour for each city, so it has a project of its own: `CITIES=grid-city SEED=1 pnpm test:ninety-days`. `DAYS` makes it shorter.
 */
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { CityEventsPorts } from '@cityscape/cityevents';
import type { EconomyPorts } from '@cityscape/economy';
import { DAY, HOUR, MINUTE, simTime, unwrap } from '@cityscape/kernel';
import type { MobilityPorts } from '@cityscape/mobility';
import { expect, it } from 'vitest';
import { createSimulation, InvariantError, loadCity, restoreSimulation, type Simulation } from '../src/index.js';
import { CORE_TEXT, kindOfDay, loadCore } from './city-support.js';
import { cells, CITIES_TEXT, citizensOf, facilitiesOf } from './town-support.js';

const DAYS = Number(process.env['DAYS'] ?? 90);
const SEED = Number(process.env['SEED'] ?? 1);
const CITIES = (process.env['CITIES'] ?? 'grid-city,old-town,garden-suburb').split(',');
const SIZE = process.env['SIZE'] ?? 'city';
/** In the middle of a minute of the rush hour, on the way to work. */
const SAVED = Math.floor(DAYS / 2) * DAY + 8 * HOUR + 12_345;
const COMMAND = (city: string): string => `CITIES=${city} SEED=${SEED} DAYS=${DAYS} SIZE=${SIZE} pnpm test:ninety-days`;

const { facilityTypes, economy } = loadCore().sections;
const COMPANIES = facilityTypes.filter(({ id }) => id in economy.costs).length;
const LATE = 3 * MINUTE;

const cityOf = (character: string) => loadCity(CORE_TEXT, SEED, { packText: CITIES_TEXT, character, size: SIZE }, true);
const INVARIANTS = { audit: 'off', invariants: { everyMinutes: 60, onViolation: 'throw' } } as const;
const begin = (character: string): Simulation => {
  const { config, modules, simulation } = cityOf(character);
  return createSimulation(config, modules(), { ...simulation, ...INVARIANTS });
};
const resume = async (character: string, bytes: Uint8Array): Promise<Simulation> => {
  const { config, modules, simulation } = cityOf(character);
  return unwrap(await restoreSimulation(bytes, config, modules(), { ...simulation, ...INVARIANTS }));
};

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;
const clock = (t: number): string => `day ${Math.floor(t / DAY)}, ${new Date(t).toISOString().slice(11, 16)}`;
/** In MB, without garbage. */
async function memory(): Promise<number> {
  for (let i = 0; i < 5; i++) {
    gc();
    await new Promise((r) => setImmediate(r));
  }
  const { heapUsed, external } = process.memoryUsage();
  return (heapUsed + external) / 1e6;
}

/** What scenario 7 asks for, for one day. */
interface Row {
  readonly day: number;
  readonly jobs: number;
  /** The share of the pupils at school at 11:00, on a school day. */
  school?: number;
  readonly median: number;
  /** On the day after a payday: the share of the bills of the households that stayed unpaid in the week, and the companies that needed money. */
  readonly unpaid?: number;
  readonly helped?: number;
  /** Of the buses and trains on the road, every ten minutes, on a weekday without a broken bus. */
  onTime?: number;
}

/** Goes on to the last day, and hears of each hour and each day. */
async function live(sim: Simulation, hour: (h: number, hash: number) => void, row: (r: Row) => void, day?: (d: number, ms: number) => Promise<void>): Promise<void> {
  const people = Array.from({ length: citizensOf(sim).count() }, (_, c) => c);
  const { describe: person } = citizensOf(sim);
  const { placeOf } = facilitiesOf(sim);
  const { positionOf } = sim.readPorts<EconomyPorts['read']>('economy');
  const { vehicles } = sim.readPorts<MobilityPorts['read']>('mobility');
  const { list } = sim.readPorts<CityEventsPorts['read']>('cityevents');
  const world = sim.world!;
  const households = sim.stores.table('household').count;
  const pupils = people.filter((c) => ['child', 'student'].includes(person(c).stage)).map((c) => ({ c, school: person(c).duty }));
  const firstHousehold = 1 + world.facilityCount + 1 + COMPANIES;
  let [all, late, broken, school, ms] = [0, 0, false, undefined as number | undefined, 0];
  for (let at = Math.floor(sim.now / (10 * MINUTE)) + 1; at <= DAYS * 144; at++) {
    const started = performance.now();
    sim.advanceTo(simTime(at * 10 * MINUTE));
    ms += performance.now() - started;
    for (const v of vehicles()) [all, late] = [all + 1, late + Number(v.late > LATE)];
    broken ||= list().some((e) => 'line' in e.at && e.begins <= sim.now && e.ends > sim.now);
    if (at % 6 !== 0) continue;
    hour(at / 6, sim.stateHash().global);
    const d = Math.floor((at - 1) / 144);
    if (at % 144 === 66 && kindOfDay(d) === 'weekday') school = pupils.filter((p) => placeOf(p.c) === p.school).length / pupils.length;
    if (at % 144 !== 0) continue;
    const balances = Array.from({ length: households }, (_, h) => cells(sim, 'account', 'balance').get(firstHousehold + h)).sort((a, b) => a - b);
    // Friday is payday. The first one ends a part of a week.
    const paid = d % 7 === 4 && d > 6;
    const week = (column: string, first: number, count: number): number[] => Array.from({ length: count }, (_, i) => Math.abs(cells(sim, 'week', column).get(first + i)));
    const sum = (column: string): number => week(column, firstHousehold, households).reduce((a, b) => a + b, 0);
    row({
      day: d,
      jobs: people.filter((c) => positionOf(c) !== undefined).length,
      ...(school === undefined ? {} : { school }),
      median: balances[balances.length >> 1]! / 100,
      ...(paid ? { unpaid: sum('unpaid') / (sum('unpaid') + sum('rent') + sum('car')), helped: week('funding', firstHousehold - COMPANIES, COMPANIES).filter((x) => x > 0).length } : {}),
      ...(kindOfDay(d) === 'weekday' && !broken && all > 0 ? { onTime: 1 - late / all } : {}),
    });
    await day?.(d, ms);
    [all, late, broken, school, ms] = [0, 0, false, undefined, 0];
  }
}

/** Both runs again up to the hour in which they differ, and that hour minute by minute. */
async function firstMinute(hour: number, one: () => Promise<Simulation>, other: () => Promise<Simulation>): Promise<string> {
  const [a, b] = [await one(), await other()];
  const from = Math.max(a.now, b.now, (hour - 1) * HOUR);
  for (let t = Math.ceil(from / MINUTE) * MINUTE; t <= hour * HOUR; t += MINUTE) {
    for (const sim of [a, b]) sim.advanceTo(simTime(t));
    const [x, y] = [a.stateHash(), b.stateHash()];
    if (x.global === y.global) continue;
    const domains = [...x.perDomain].filter(([d, h]) => y.perDomain.get(d) !== h).map(([d]) => d);
    return `${clock(t)}, in ${domains.join(', ') || 'the host'}`;
  }
  return `not found again in hour ${hour}: the runs differ from time to time`;
}

const percent = (x: number): string => `${(100 * x).toFixed(1)}%`;

it.each(CITIES)('90 days of a %s', async (character) => {
  const where = `${character} ${SIZE}, seed ${SEED}. Again: ${COMMAND(character)}`;
  const hashes: number[] = [];
  const rows: Row[] = [];
  const [weeks, mb]: [number[], Map<number, number>] = [[], new Map()];
  const guarded = async (name: string, run: () => Promise<void>): Promise<void> => {
    try {
      await run();
    } catch (e) {
      const at = e instanceof InvariantError ? `on ${clock(e.time)}, ` : '';
      throw new Error(`${name} of ${where}: ${at}${(e as Error).message}`, { cause: e });
    }
  };
  let first: Simulation | undefined = begin(character);
  const jobsAtStart = Array.from({ length: citizensOf(first).count() }, (_, c) => c).filter((c) => first!.readPorts<EconomyPorts['read']>('economy').positionOf(c) !== undefined).length;
  await guarded('The first run', () =>
    live(first!, (h, hash) => void (hashes[h] = hash), (r) => void rows.push(r), async (d, ms) => {
      weeks[Math.floor(d / 7)] = (weeks[Math.floor(d / 7)] ?? 0) + ms;
      if ([7, 37, 67, DAYS].includes(d + 1)) mb.set(d + 1, await memory());
    }),
  );
  first = undefined;

  /** The hours and the numbers of another run, against the first one. */
  const same = async (name: string, sim: Simulation, again: () => Promise<Simulation>): Promise<void> => {
    let differs = 0;
    const others: Row[] = [];
    const from = Math.ceil(sim.now / DAY);
    await guarded(name, () => live(sim, (h, hash) => void (differs ||= hash === hashes[h] ? 0 : h), (r) => void others.push(r)));
    if (differs > 0) throw new Error(`${name} of ${where}: it differs from the first run since ${await firstMinute(differs, async () => begin(character), again)}`);
    expect(others.filter(({ day }) => day >= from)).toEqual(rows.filter(({ day }) => day >= from));
  };
  const saved = begin(character);
  saved.advanceTo(simTime(SAVED));
  const bytes = await saved.save();
  await same('The run after loading', await resume(character, bytes), () => resume(character, bytes));
  await same('The second run', begin(character), async () => begin(character));

  const least = (key: 'school' | 'onTime'): number => Math.min(...rows.map((r) => r[key] ?? 1));
  const most = (key: 'unpaid' | 'helped'): number => Math.max(0, ...rows.map((r) => r[key] ?? 0));
  const onTime = rows.flatMap((r) => r.onTime ?? []);
  const last = rows.at(-1)!;
  // The same day of the week after the first full week, because payday is on Friday.
  const early = rows.find(({ day }) => day >= 7 && day % 7 === last.day % 7) ?? last;
  const growth = [[7, 37], [37, 67]].flatMap(([a, b]) => (mb.has(a!) && mb.has(b!) ? [mb.get(b!)! / mb.get(a!)! - 1] : []));
  // The first week plans from nothing, and the last is not whole.
  const whole = weeks.slice(1, Math.floor(DAYS / 7));
  const [before, after] = [whole.slice(0, 4), whole.slice(-4)].map((some) => some.reduce((a, b) => a + b, 0) / some.length) as [number, number];
  const lines: [string, string, string, boolean][] = [
    ['Everybody keeps their job', `${last.jobs} of ${jobsAtStart}`, 'all', rows.every((r) => r.jobs === jobsAtStart)],
    ['Pupils at school at 11:00, the worst day', percent(least('school')), '97%', least('school') >= 0.97],
    [`Median balance of a household, on days ${early.day} and ${last.day}`, `${early.median.toFixed(0)} and ${last.median.toFixed(0)}`, 'grows or stays', last.median >= 0.99 * early.median],
    ['Bills of households that stayed unpaid, the worst week', percent(most('unpaid')), '1%', most('unpaid') <= 0.01],
    ['Companies that needed money, the worst week', `${most('helped')} of ${COMPANIES}`, 'none', most('helped') === 0],
    ['Buses and trains at most 3 minutes late, the worst of the weekdays without a broken bus', `${percent(least('onTime'))} (${onTime.length} days)`, '85%', least('onTime') >= 0.85],
    ['Memory, growth in 30 days after day 7', growth.map(percent).join(', ') || 'too short', '5%', growth.every((g) => g <= 0.05)],
    ['Time for a week, the last four beside weeks 2 to 5', whole.length < 8 ? 'too short' : `${(after / before).toFixed(2)} times`, 'constant (1.10)', whole.length < 8 || after <= 1.1 * before],
  ];
  console.log([
    `${DAYS} days of a ${where}`,
    `invariants every hour: no violation. State on the last day: ${hashes.at(-1)!.toString(16).padStart(8, '0')}, the same three times: ${hashes.length - 1} hours, again, and after loading on day ${Math.floor(SAVED / DAY)} (${(bytes.length / 1e6).toFixed(1)} MB)`,
    `memory in MB: ${[...mb].map(([d, m]) => `day ${d} ${m.toFixed(0)}`).join(', ')}`,
    ...lines.map(([what, value, limit, ok]) => `${ok ? 'met   ' : 'MISSED'} ${what}: ${value} (limit ${limit})`),
  ].join('\n'));
  if (process.env['GITHUB_ACTIONS'] !== undefined) for (const [what, value, limit, ok] of lines) if (!ok) console.log(`\n::warning::${character}: ${what}: ${value} (limit ${limit})`);
}, 5 * HOUR);

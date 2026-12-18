/**
 * Save/load and replay (T6.3, SD-3, SD-5, A0-3): a snapshot taken between instants and restored
 * into a fresh host continues exactly as the uninterrupted run, at every later minute hash.
 */
import { commandLogFromNdjson, DAY, HOUR, MINUTE, simTime, type SimTime } from '@cityscape/kernel';
import { restoreSimulation, type MinuteRecord, type Simulation, type WallBudget } from '@cityscape/sim-host';
import { describe, expect, it } from 'vitest';
import { createToyRun, hashTrail, toyConfig, toyModules, type ToyDomain, type ToyRunOptions } from '../src/index.js';

const SMALL: ToyRunOptions = { toy: { agents: 1_000 } };
/** Generous: coverage instrumentation makes these runs several times slower. */
const SLOW = 300_000;

/** A budget that allows exactly `n` instants (then stops between instants). */
const instants = (n: number): WallBudget => ({ left: () => n-- > 0 });

/** Small deterministic PRNG for picking save points (test code only). */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

interface Restored {
  readonly sim: Simulation;
  readonly toy: ToyDomain;
  readonly minutes: MinuteRecord[];
}

async function saveAndRestore(sim: Simulation, o: ToyRunOptions, includeLog = false): Promise<Restored> {
  const bytes = await sim.save({ includeLog });
  const minutes: MinuteRecord[] = [];
  const modules = toyModules(o);
  const r = await restoreSimulation(bytes, toyConfig(o), modules, { onMinute: (m) => minutes.push(m), audit: 'always' });
  if (!r.ok) throw new Error(`restore failed: ${r.error.code}: ${r.error.message}`);
  expect(r.value.stateHash().global).toBe(sim.stateHash().global);
  expect(r.value.now).toBe(sim.now);
  return { sim: r.value, toy: modules[0] as ToyDomain, minutes };
}

const after = (trail: readonly MinuteRecord[], t: number) => hashTrail(trail.filter((m) => m.time > t));

describe('save/load equivalence (SD-3)', () => {
  it(
    'fixed checkpoints: day 2 12:00, inside a micro window, on a window-open instant (continue to day 3)',
    async () => {
      const end = 2 * DAY;
      // Checkpoints in time order; capture is pure, so one run can be saved at each of them.
      const checkpoints = [6 * HOUR + 5 * MINUTE + 37, 18 * HOUR, DAY + 12 * HOUR, DAY + 18 * HOUR + 60];
      const ref = createToyRun(SMALL);
      const snaps: Uint8Array[] = [];
      for (const cp of checkpoints) {
        ref.sim.advanceTo(simTime(cp));
        snaps.push(await ref.sim.save());
      }
      ref.sim.advanceTo(simTime(end));
      for (const [i, cp] of checkpoints.entries()) {
        const minutes: MinuteRecord[] = [];
        const r = await restoreSimulation(snaps[i] ?? new Uint8Array(), toyConfig(SMALL), toyModules(SMALL), { onMinute: (m) => minutes.push(m) });
        if (!r.ok) throw new Error(r.error.message);
        // Day 2 12:00 continues to day 3 00:00; the others continue for six game hours.
        const until = cp === DAY + 12 * HOUR ? end : cp + 6 * HOUR;
        r.value.advanceTo(simTime(until));
        const tail = hashTrail(ref.minutes.filter((m) => m.time > cp && m.time <= until));
        expect(tail.length).toBeGreaterThan(300);
        expect(hashTrail(minutes)).toEqual(tail);
        expect(r.value.checkInvariants()).toEqual([]);
        if (until === end) {
          expect(r.value.stateHash().global).toBe(ref.sim.stateHash().global);
          expect(r.value.telemetry().microSteps).toBe(ref.sim.telemetry().microSteps);
        }
      }
    },
    SLOW,
  );

  it(
    'random save points at arbitrary instant boundaries, chained (save, load, save again …)',
    async () => {
      const end = 4 * HOUR;
      const ref = createToyRun(SMALL);
      ref.sim.advanceTo(simTime(end));
      const rnd = lcg(7);
      let cur: Restored = createToyRun(SMALL);
      const seen: MinuteRecord[] = [];
      let saves = 0;
      while (cur.sim.now < end) {
        // Stop after a random number of instants, wherever that is (also at sub-ms grid edges).
        cur.sim.advanceTo(simTime(end), instants(1 + Math.floor(rnd() * 4000)));
        seen.push(...cur.minutes.splice(0));
        if (cur.sim.now >= end) break;
        cur = await saveAndRestore(cur.sim, SMALL);
        saves++;
      }
      expect(saves).toBeGreaterThan(5);
      expect(hashTrail(seen)).toEqual(hashTrail(ref.minutes));
      expect(cur.sim.stateHash().global).toBe(ref.sim.stateHash().global);
    },
    SLOW,
  );

  it('every boundary across a busy stretch, one instant at a time (cascades, messages, micro grid)', async () => {
    const start = 6 * HOUR + 40;
    const end = 6 * HOUR + 3 * MINUTE;
    const ref = createToyRun(SMALL);
    ref.sim.advanceTo(simTime(end));
    let cur: Restored = createToyRun(SMALL);
    cur.sim.advanceTo(simTime(start));
    cur.minutes.splice(0);
    let steps = 0;
    const seen: MinuteRecord[] = [];
    while (cur.sim.now < end) {
      cur.sim.advanceTo(simTime(end), instants(1));
      seen.push(...cur.minutes.splice(0));
      cur = await saveAndRestore(cur.sim, SMALL);
      steps++;
    }
    // The window opened at 06:00:00.050 and materialises at the next grid instant: many micro steps.
    expect(steps).toBeGreaterThan(1_500);
    expect(hashTrail(seen)).toEqual(after(ref.minutes, start));
    expect(cur.sim.stateHash().global).toBe(ref.sim.stateHash().global);
  }, SLOW);

  it('pending commands, recurring events and far-queue events survive a save', async () => {
    const o = SMALL;
    const pokes: [number, number][] = [
      [30 * MINUTE, 3],
      [30 * MINUTE, 4],
      [45 * MINUTE + 1, 3],
    ];
    const drive = (sim: Simulation, from: number, to: number) => {
      for (const [t, agent] of pokes) {
        if (t < from || t >= to) continue;
        sim.advanceTo(simTime(t));
        sim.submit({ k: 'poke', agent });
      }
      sim.advanceTo(simTime(to));
    };
    const ref = createToyRun(o);
    drive(ref.sim, 0, 3 * HOUR);

    // Save right after submitting (the commands apply at now + 1 ms: still pending in the snapshot).
    const run = createToyRun(o);
    drive(run.sim, 0, 30 * MINUTE);
    run.sim.submit({ k: 'poke', agent: 3 });
    run.sim.submit({ k: 'poke', agent: 4 });
    expect(run.sim.nextCommandTime()).toBe(30 * MINUTE + 1);
    const farPending = run.toy.probe.stats.col('farPending')[0] ?? 0;
    expect(farPending).toBeGreaterThan(0);
    const back = await saveAndRestore(run.sim, o, true);
    expect(back.sim.nextCommandTime()).toBe(30 * MINUTE + 1);
    expect(back.toy.probe.stats.col('farPending')[0]).toBe(farPending);
    drive(back.sim, 30 * MINUTE + 1, 3 * HOUR);
    expect(hashTrail(back.minutes)).toEqual(after(ref.minutes, 30 * MINUTE));
    expect(back.sim.stateHash().global).toBe(ref.sim.stateHash().global);
    // Recurring quarter-hour events kept firing after the load, at the same times.
    expect(back.toy.probe.stats.col('quarters')[0]).toBe(ref.toy.probe.stats.col('quarters')[0]);
    expect(back.toy.probe.stats.col('pokes')[0]).toBe(3);
    // The log saved with the snapshot continues: it holds every command of the run, once.
    expect(back.sim.commandLog.toNdjson()).toBe(ref.sim.commandLog.toNdjson());
  });

  it('a snapshot with synthetic 50k-row stores round-trips exactly', async () => {
    const o: ToyRunOptions = { toy: { agents: 200, windows: [] }, synthetic: { rows: 50_000 } };
    const run = createToyRun(o);
    run.sim.advanceTo(simTime(20 * MINUTE));
    const bytes = await run.sim.save();
    expect(bytes.byteLength).toBeGreaterThan(50_000 * 8);
    const back = await saveAndRestore(run.sim, o);
    const ref = createToyRun(o);
    ref.sim.advanceTo(simTime(HOUR));
    back.sim.advanceTo(simTime(HOUR));
    expect(back.sim.stateHash().global).toBe(ref.sim.stateHash().global);
  }, SLOW);
});

describe('live commands versus command-log replay (SD-5, A0-3)', () => {
  const pokeAt = (sim: Simulation, schedule: readonly (readonly [number, number])[], until: number) => {
    for (const [t, agent] of schedule) {
      sim.advanceTo(simTime(t));
      sim.submit({ k: 'poke', agent });
    }
    sim.advanceTo(simTime(until));
  };
  const schedule: [number, number][] = [
    [MINUTE, 1],
    [MINUTE, 2],
    [17 * MINUTE + 3, 999],
    [17 * MINUTE + 3, 5_000], // not an agent: logged and replayed, ignored by the toy
    [HOUR + 12, 0],
  ];

  it('replaying the NDJSON log from the seed reproduces every minute hash', () => {
    const live = createToyRun(SMALL);
    pokeAt(live.sim, schedule, 2 * HOUR);
    const text = live.sim.commandLog.toNdjson();
    expect(text.split('\n')).toHaveLength(schedule.length + 1);
    const log = commandLogFromNdjson(text, live.sim.commandKinds);
    if (!log.ok) throw new Error(log.error.message);
    const replay = createToyRun(SMALL, { replay: log.value });
    replay.sim.advanceTo(simTime(2 * HOUR));
    expect(hashTrail(replay.minutes)).toEqual(hashTrail(live.minutes));
    expect(replay.sim.stateHash().global).toBe(live.sim.stateHash().global);
    expect(replay.sim.commandLog.toNdjson()).toBe(text);
  });

  it('save → load → more commands: the full log replayed from the seed gives the same run', async () => {
    const live = createToyRun(SMALL);
    pokeAt(live.sim, schedule.slice(0, 3), 40 * MINUTE);
    const back = await saveAndRestore(live.sim, SMALL, true);
    pokeAt(back.sim, schedule.slice(4), 2 * HOUR);
    const log = commandLogFromNdjson(back.sim.commandLog.toNdjson(), back.sim.commandKinds);
    if (!log.ok) throw new Error(log.error.message);
    expect(log.value.size).toBe(4);
    const replay = createToyRun(SMALL, { replay: log.value });
    replay.sim.advanceTo(simTime(2 * HOUR));
    expect(hashTrail(replay.minutes)).toEqual([...hashTrail(live.minutes), ...hashTrail(back.minutes)]);
    expect(replay.sim.stateHash().global).toBe(back.sim.stateHash().global);
  });

  it('host save/load commands never enter the command log', async () => {
    const live = createToyRun(SMALL);
    pokeAt(live.sim, schedule.slice(0, 2), 10 * MINUTE);
    const before = live.sim.commandLog.toNdjson();
    await live.sim.save({ includeLog: true });
    expect(live.sim.commandLog.toNdjson()).toBe(before);
    const t: SimTime = live.sim.now;
    expect(t).toBe(10 * MINUTE);
  });
});

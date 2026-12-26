/** Watches every bus and train of a run, and everybody who takes one, for the tests of Phase 5: how late they are, who waits how long, and who changes. */
import { DAY, HOUR, MINUTE } from '@cityscape/kernel';
import type { Simulation } from '../src/index.js';
import { upTo, type Doors } from './cars-support.js';
import { cells, citizensOf } from './town-support.js';

const [WAIT, RIDE, ALONG] = [3, 4, 5];
const LATE = 3 * MINUTE;

/** `doors` is that of `startWithCrossings`. Call `look` once a minute, too. */
export function watchLines(sim: Simulation, doors: Doors) {
  const world = sim.world!;
  const people = upTo(citizensOf(sim).count());
  const duty = people.map((c) => (citizensOf(sim).describe(c).stage === 'adult' ? citizensOf(sim).describe(c).duty : undefined));
  const isTrain = (line: number): boolean => world.lineKind(line) === 'train';
  /** Every time that a vehicle opened its doors. `boarded` and `left` are people. */
  const stops: { time: number; line: number; late: number; boarded: number; left: number; aboard: number }[] = [];
  /** How long somebody stood at a stop until they got on, also if full buses left without them. */
  const waits: number[] = [];
  /** Who was left behind, where, since when they stand there, when a bus last left without them, and how long they waited in vain at stops before this one. */
  const leftBehind = new Map<number, { node: number; since: number; until: number; inVain: number }>();
  type Journey = { day: number; toWork: boolean; lines: number[]; waited: number };
  const journeys: Journey[] = [];
  const current = new Map<number, Journey>();
  const vainOf = (earlier?: { since: number; until: number; inVain: number }): number => (earlier === undefined ? 0 : earlier.inVain + earlier.until - earlier.since);
  const riders = new Map<number, number[]>();
  /** For each day, how many ways to work began. */
  const toWork: number[] = [];
  const before = people.map(() => -1);

  doors.opened = ({ vehicle, line, stop, late, isLast }) => {
    const [leg, on, end, lineOf, board, facility, leader] = ['leg', 'vehicle', 'end', 'line', 'board', 'facility', 'leader'].map((column) => cells(sim, 'journey', column)) as [Cell, Cell, Cell, Cell, Cell, Cell, Cell];
    const was = riders.get(vehicle) ?? [];
    const aboard: number[] = [];
    const all: number[] = [];
    const counts = { boarded: 0, left: 0 };
    const node = world.stopNode(line, stop);
    // The table has rows up to the last person who ever went somewhere.
    for (let c = 0; c < sim.stores.table('journey').count; c++) {
      const [state, lead] = leg.get(c) === ALONG ? [leg.get(leader.get(c)), leader.get(c)] : [leg.get(c), c];
      if (state === WAIT && lineOf.get(lead) === line && board.get(lead) === stop && end.get(lead) < sim.now) {
        counts.left += 1;
        // They look again and get a new `end`, also if they stay.
        const earlier = leftBehind.get(c);
        if (lead !== c) continue;
        if (earlier?.node === node) earlier.until = sim.now;
        else leftBehind.set(c, { node, since: end.get(c), until: sim.now, inVain: vainOf(earlier) });
      }
      if (state !== RIDE || on.get(lead) !== vehicle || isLast) continue;
      all.push(c);
      if (!was.includes(c)) counts.boarded += 1;
      if (lead !== c) continue;
      aboard.push(c);
      if (was.includes(c)) continue;
      const earlier = leftBehind.get(c);
      leftBehind.delete(c);
      const waited = sim.now - (earlier?.node === node ? earlier.since : end.get(c));
      waits.push(waited);
      // Somebody who gave up at one stop has waited there too.
      const inVain = earlier?.node === node ? earlier.inVain : vainOf(earlier);
      let journey = current.get(c);
      if (journey === undefined) {
        journey = { day: Math.floor(sim.now / DAY), toWork: facility.get(c) === duty[c], lines: [], waited: 0 };
        current.set(c, journey);
        journeys.push(journey);
      }
      journey.lines.push(line);
      journey.waited += waited + inVain;
    }
    riders.set(vehicle, all);
    stops.push({ time: sim.now, line, late, ...counts, aboard: all.length });
  };

  const look = (minute: number): void => {
    const [leg, facility] = [cells(sim, 'journey', 'leg'), cells(sim, 'journey', 'facility')];
    for (let c = 0; c < sim.stores.table('journey').count; c++) {
      const goal = leg.get(c) === 0 ? -1 : facility.get(c);
      if (goal !== before[c] && goal >= 0 && goal === duty[c]) toWork[Math.floor(minute / 1440)] = (toWork[Math.floor(minute / 1440)] ?? 0) + 1;
      if (goal !== before[c]) {
        current.delete(c);
        leftBehind.delete(c);
      }
      before[c] = goal;
    }
  };

  /** Of the stops on Monday and Tuesday, or in one hour of Tuesday, how many were reached more than three minutes late. */
  const lateShare = (which: 'bus' | 'train' | 'all', hour?: number): number => {
    const some = stops.filter(({ time, line }) => (which === 'all' || isTrain(line) === (which === 'train')) && (hour === undefined ? time < 2 * DAY : Math.floor(time / HOUR) === 24 + hour));
    return some.filter(({ late }) => late > LATE).length / some.length;
  };
  return {
    look,
    lateShare,
    /** For one day: the share of the ways to work with a line, and how many people took a bus and the train on one journey. */
    onDay: (day: number) => {
      const some = journeys.filter((j) => j.day === day);
      return { toWork: some.filter((j) => j.toWork).length / toWork[day]!, busAndTrain: some.filter(({ lines }) => lines.some(isTrain) && !lines.every(isTrain)).length };
    },
    changeShare: () => journeys.filter(({ lines }) => lines.length > 1).length / journeys.length,
    stops,
    waits: { atStop: waits, onJourney: () => journeys.map((j) => j.waited) },
  };
}

type Cell = ReturnType<typeof cells>;

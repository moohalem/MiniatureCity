/** People on foot in the rain (PHASE_6_PLAN.md §5.4). Their way stays the same. Rain only cuts it into pieces with new times: hurry to a roof, wait there, hurry on. */
import { MINUTE } from '@cityscape/kernel';
import type { Lights } from './junctions.js';
import { SPEED, type Place, type Zebra } from './pavement.js';
import type { Point } from './route.js';

/** How somebody goes on from where their line begins: at the usual speed, in a hurry, or in a hurry with a wait under the next roof, if there is one. */
export const [WALKS, HURRIES, LOOKS_FOR_ROOF] = [0, 1, 2];

/** How many times as fast as usual somebody hurries. */
const HURRY = 1.6;
/** In metres: how far ahead people look for a roof, and how far beside their way it can be. */
const [LOOKS, BESIDE] = [60, 0.5];
const LONGEST_WAIT = 5 * MINUTE;
/** Metres are added up in more than one way, so the last digits can differ. */
const NEARLY = 0.01;

/** Half of the people have one. A family goes under that of the one who leads. The number spreads neighbours well. */
export const hasUmbrella = (traveller: number): boolean => Math.imul(traveller, 2_654_435_761) >= 0;

/** The metres from the point `i` of a line with times to the next one. */
const stepOf = (line: readonly number[], i: number): number => {
  const [dx, dy] = [line[3 * i + 3]! - line[3 * i]!, line[3 * i + 4]! - line[3 * i + 1]!];
  return Math.sqrt(dx * dx + dy * dy);
};

/** How many metres of a line somebody has behind them at `time`. */
export function metresAt(line: readonly number[], time: number): number {
  let metres = 0;
  for (let i = 0; 3 * i + 3 < line.length && line[3 * i + 2]! < time; i++) {
    const [from, to] = [line[3 * i + 2]!, line[3 * i + 5]!];
    metres += stepOf(line, i) * (time < to ? (time - from) / (to - from) : 1);
  }
  return metres;
}

export interface Rain {
  /**
   * The points with their times of somebody who has `done` metres of the way behind them at `start`, and goes on as `pace` says. `way` is the
   * whole way with the times of somebody who walks it at the usual speed, and `zebras` are the zebra crossings on it.
   */
  onward(way: readonly number[], zebras: readonly Zebra[], start: number, done: number, pace: number): number[];
}

/** Roofs are at the doors and stops `places`. `inFrontOf` are the points of the pavement from which people go to a door. */
export function createRain(places: readonly Place[], inFrontOf: readonly Point[], lights: Lights): Rain {
  const roofs = places.map((place, i): Point => (place.arm === undefined ? inFrontOf[i]! : place));
  /** In squares with sides of `LOOKS`, column by column from the south-west corner. */
  const squares: Point[][] = [];
  const least = (values: readonly number[]): number => values.reduce((a, b) => Math.min(a, b), 0);
  const [west, south] = [least(roofs.map(({ x }) => x)), least(roofs.map(({ y }) => y))];
  const [column, row] = [(x: number): number => Math.floor((x - west) / LOOKS), (y: number): number => Math.floor((y - south) / LOOKS)];
  const rows = 1 + roofs.reduce((most, { y }) => Math.max(most, row(y)), 0);
  for (const roof of roofs) (squares[column(roof.x) * rows + row(roof.y)] ??= []).push(roof);

  /** How many metres after the point `i` the first roof is on the way to the next point, from `from` metres on. */
  const roofAfter = (way: readonly number[], i: number, from: number): number => {
    const [ax, ay, bx, by, length] = [way[3 * i]!, way[3 * i + 1]!, way[3 * i + 3]!, way[3 * i + 4]!, stepOf(way, i)];
    const [x, y] = [(bx - ax) / length, (by - ay) / length];
    let first = Infinity;
    for (let sx = column(Math.min(ax, bx) - BESIDE); sx <= column(Math.max(ax, bx) + BESIDE); sx++) {
      for (let sy = row(Math.min(ay, by) - BESIDE); sy <= row(Math.max(ay, by) + BESIDE); sy++) {
        for (const roof of squares[sx * rows + sy] ?? []) {
          const [dx, dy] = [roof.x - ax, roof.y - ay];
          const along = dx * x + dy * y;
          if (Math.abs(dx * y - dy * x) <= BESIDE && along >= from - NEARLY && along <= length + NEARLY) first = Math.min(first, Math.max(from, Math.min(length, along)));
        }
      }
    }
    return first;
  };

  return {
    onward: (way, zebras, start, done, pace) => {
      const count = way.length / 3;
      const speed = SPEED * (pace === WALKS ? 1 : HURRY);
      const line: number[] = [];
      let time = start;
      /** Whoever is on a zebra crossing goes to the other side first, and looks for a roof from there. */
      let looksFrom = done;
      let isLooking = pace === LOOKS_FOR_ROOF;
      /** From here on, they are at their goal. */
      let atGoal = -stepOf(way, count - 2);
      for (let i = 0; i + 1 < count; i++) atGoal += stepOf(way, i);
      let far = 0;
      for (let i = 0; i + 1 < count; i++) {
        const length = stepOf(way, i);
        const [ax, ay] = [way[3 * i]!, way[3 * i + 1]!];
        const [before, after] = [far, far + length];
        far = after;
        if (length === 0 || (after <= done + NEARLY && i + 2 < count)) continue;
        const go = (metres: number, at: number): void => {
          const part = metres / length;
          line.push(ax + (way[3 * i + 3]! - ax) * part, ay + (way[3 * i + 4]! - ay) * part, at);
        };
        let here = Math.min(length, Math.max(0, done - before));
        if (line.length === 0) go(here, time);
        const zebra = zebras.find(({ point }) => point === i);
        if (zebra !== undefined && here > NEARLY) {
          time += (length - here) / (SPEED * HURRY);
          looksFrom = after;
        } else {
          if (zebra !== undefined) {
            const starts = lights.walk(zebra.node, time, length / speed);
            if (starts > time) go(here, (time = starts));
          } else if (isLooking && before + here <= looksFrom + LOOKS) {
            const roof = roofAfter(way, i, here);
            if (before + roof <= looksFrom + LOOKS && before + roof < atGoal - NEARLY) {
              time += (roof - here) / speed;
              go(roof, time);
              go(roof, (time += LONGEST_WAIT));
              here = roof;
              isLooking = false;
            }
          }
          time += (length - here) / speed;
        }
        go(length, time);
      }
      return line.length > 0 ? line : [way.at(-3)!, way.at(-2)!, start];
    },
  };
}

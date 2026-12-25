/** The board that every generated city is made of (PHASE_2_PLAN.md §4), before it is bent. */
import type { Rng } from '@cityscape/kernel';

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The number of blocks from west to east, and from south to north. */
export interface Board {
  readonly nx: number;
  readonly ny: number;
}

/** Where a point of the board is in the city, in metres. `s` goes from 0 to `nx`, and `t` from 0 to `ny`. */
export type Place = (s: number, t: number) => Point;

/** A piece of street between two crossings: from `[i, j]` to the next one in the east, or in the north. */
export interface Street {
  readonly i: number;
  readonly j: number;
  readonly east: boolean;
}

/** A lot on the board. The side between the first two points is its front. */
export interface BoardLot {
  readonly block: number;
  readonly outline: readonly (readonly [s: number, t: number])[];
}

/** To the nearest whole number. A half goes up. */
export const round = (n: number): number => Math.floor(n + 0.5);

/** The line of the main street, which runs from west to east. */
export const mainStreet = ({ ny }: Board): number => round(ny / 2);

/** Puts the items in random order. */
export function shuffle(items: unknown[], rng: Rng): void {
  for (let k = items.length - 1; k > 0; k--) {
    const other = rng.int(0, k + 1);
    [items[k], items[other]] = [items[other], items[k]];
  }
}

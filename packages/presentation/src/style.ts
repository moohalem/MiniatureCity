/** The numbers that make the characters look different (PHASE_6_PLAN.md §1.1). All of it is decoration. */

import type { Design, Use } from './types.js';

/** Metres. They move to the `cities` pack when the simulation needs them too (§4.1). */
export const ROAD_WIDTH = { main: 13, other: 7 } as const;
export const PAVEMENT_WIDTH = 3;
/** From the edge of the road to the middle of a bus that stands in its bay. */
export const BAY = 0.4;
/** In each direction. */
export const LANES = { main: 2, other: 1 } as const;
export const PATH_WIDTH = 3;

export interface HouseStyle {
  /** At least and at most. 0 for a place without a house. */
  readonly floors: readonly [number, number];
  /** This many more in the middle of the city, and fewer towards its edge. */
  readonly towers?: number;
  /** The largest width and depth, in metres. */
  readonly size: readonly [number, number];
  /** Metres between the pavement and the house, where there is room. */
  readonly garden?: number;
  /** With a pitched roof. */
  readonly pitched?: boolean;
}

export interface Style {
  /** What is on the ground of a block between and behind the houses. */
  readonly ground: 'grass' | 'paving';
  /** The share of the buildings with grass around them. */
  readonly green: number;
  readonly hedges?: boolean;
  /** Plastered walls and red roofs. */
  readonly old?: boolean;
  readonly stations: Design;
  /** What is on lots without a building. Together 1. */
  readonly free: Readonly<Partial<Record<Use, number>>>;
  /** By facility type. */
  readonly houses: Readonly<Record<string, HouseStyle>>;
  /** For every other type. */
  readonly other: HouseStyle;
}

const OPEN: Style['houses'] = { park: { floors: [0, 0], size: [40, 40] }, 'swimming-pool': { floors: [0, 0], size: [30, 25] }, 'car-park': { floors: [0, 0], size: [0, 0] } };

const STYLES: Readonly<Record<string, Style>> = {
  'grid-city': {
    stations: 'glass',
    ground: 'paving',
    green: 0.35,
    free: { courtyard: 0.38, meadow: 0.38, playground: 0.24 },
    houses: {
      ...OPEN,
      apartments: { floors: [4, 8], size: [30, 18] },
      house: { floors: [3, 4], size: [14, 14] },
      office: { floors: [5, 9], towers: 22, size: [30, 28] },
      school: { floors: [3, 3], size: [40, 24] },
    },
    other: { floors: [3, 5], size: [30, 22] },
  },
  'old-town': {
    stations: 'brick',
    old: true,
    ground: 'paving',
    green: 0.3,
    free: { courtyard: 0.3, square: 0.2, garden: 0.3, meadow: 0.12, playground: 0.08 },
    houses: {
      ...OPEN,
      apartments: { floors: [3, 4], size: [30, 13], pitched: true },
      house: { floors: [2, 3], size: [12, 11], pitched: true },
      office: { floors: [3, 4], size: [30, 14], pitched: true },
      school: { floors: [2, 3], size: [40, 15], pitched: true },
    },
    other: { floors: [2, 3], size: [30, 13], pitched: true },
  },
  'garden-suburb': {
    stations: 'garden',
    ground: 'grass',
    green: 1,
    hedges: true,
    free: { garden: 0.7, meadow: 0.18, playground: 0.12 },
    houses: {
      ...OPEN,
      apartments: { floors: [2, 3], size: [22, 13], garden: 4, pitched: true },
      house: { floors: [1, 2], size: [13, 10], garden: 5, pitched: true },
      office: { floors: [2, 3], size: [26, 18] },
      school: { floors: [2, 2], size: [40, 18] },
    },
    other: { floors: [1, 2], size: [24, 16] },
  },
};

/** The authored district looks like a suburb with larger apartment houses. */
const DISTRICT: Style = { ...STYLES['garden-suburb']!, houses: { ...STYLES['garden-suburb']!.houses, apartments: { floors: [4, 6], size: [50, 24] } } };

export const styleOf = (character: string): Style => STYLES[character] ?? DISTRICT;

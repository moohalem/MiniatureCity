/** The numbers that make the characters look different (PHASE_6_PLAN.md §1.1). All of it is decoration. */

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
  /** By facility type. */
  readonly houses: Readonly<Record<string, HouseStyle>>;
  /** For every other type. */
  readonly other: HouseStyle;
}

const OPEN: Style['houses'] = { park: { floors: [0, 0], size: [40, 40] }, 'swimming-pool': { floors: [0, 0], size: [30, 25] } };

const STYLES: Readonly<Record<string, Style>> = {
  'grid-city': {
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

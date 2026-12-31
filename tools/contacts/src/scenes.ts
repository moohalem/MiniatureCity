/** What is counted: the cities and times of the last count of Phase 8 (PHASE_8_REPORT.md §6). */

/** What a scene looks for. `street`: people and vehicles. `places`: how far everybody is from where the simulation has them. */
export type Look = 'street' | 'engines' | 'vehicle places' | 'people places';

export interface Scene {
  readonly name: string;
  readonly look: Look;
  readonly character: string;
  readonly seed: number;
  readonly size: 'city' | 'town';
  /** In hours since midnight. */
  readonly from: number;
  readonly minutes: number;
  /** How far the city goes from one picture to the next, in ms: 17 is 1×, and 83 is 5×, at 60 pictures a second. */
  readonly step: number;
  /** A concert in the first park, planned at 02:00. It ends about 21:00. */
  readonly concert: boolean;
  /** Is it one of the six windows in which the pairs before Phase 7 were counted? */
  readonly isWindow: boolean;
}

const [ONCE, FIVE_TIMES, PLACES] = [17, 83, 100];
export const CHARACTERS = ['garden-suburb', 'grid-city', 'old-town'];
const TEN_PAST = 17 + 1 / 6;

const clock = (hour: number): string => `${String(Math.floor(hour)).padStart(2, '0')}:${String(Math.round((hour % 1) * 60)).padStart(2, '0')}`;

export function sceneOf(look: Look, character: string, seed: number, from: number, minutes: number, step: number, { concert = false, isWindow = false, size = 'city' as const }: Partial<Pick<Scene, 'concert' | 'isWindow' | 'size'>> = {}): Scene {
  const name = `${look}, ${character} ${seed}, ${clock(from)} for ${minutes} min${step === ONCE ? ' at 1×' : ''}${concert ? ', concert' : ''}`;
  return { name, look, character, seed, size, from, minutes, step, concert, isWindow };
}

export const SCENES: readonly Scene[] = [
  ...['garden-suburb', 'grid-city'].flatMap((character) =>
    [1, 2, 3, 4, 5, 6].flatMap((seed) => [
      sceneOf('street', character, seed, 17, 10, FIVE_TIMES, { isWindow: seed === 1 }),
      sceneOf('street', character, seed, TEN_PAST, 20, FIVE_TIMES),
    ]),
  ),
  sceneOf('street', 'old-town', 1, 17, 10, FIVE_TIMES, { isWindow: true }),
  ...CHARACTERS.map((character) => sceneOf('street', character, 1, 8, 10, FIVE_TIMES, { isWindow: true })),
  sceneOf('street', 'garden-suburb', 6, 17, 10, ONCE),
  sceneOf('street', 'grid-city', 5, 17, 10, ONCE),
  ...CHARACTERS.flatMap((character) => [
    sceneOf('street', character, 1, 21, 10, ONCE, { concert: true }),
    sceneOf('engines', character, 1, 17, 13, FIVE_TIMES),
    ...[1, 3, 4].map((seed) => sceneOf('vehicle places', character, seed, 17, 10, PLACES)),
    sceneOf('vehicle places', character, 1, 21, 10, PLACES, { concert: true }),
    sceneOf('people places', character, 1, 17, 10, PLACES),
  ]),
];

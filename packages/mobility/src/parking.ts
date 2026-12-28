/** The spaces in the car parks (PHASE_7_PLAN.md §5.2): which are near to a building, and which are free. */
import type { WorldView } from '@cityscape/world';
import { distancesFrom } from './route.js';

export interface Space {
  /** The facility that is the car park. */
  readonly park: number;
  readonly space: number;
}

export interface Parking {
  /** A free space in the nearest car park of the building that has one; `undefined` if its cars stand beside it, or nothing near is free. */
  nearest(facility: number): Space | undefined;
  /** The walk to the nearest car park of the building, with or without a free space, or 0. People count with it when they plan their day. */
  usualWalk(facility: number): number;
  take(park: number, space: number): void;
  free(park: number, space: number): void;
}

/**
 * Who has which space is in the table of the cars, and `taken` reads it there. Here it is only counted, from the first question on, so nothing of it is saved.
 * `needsSpace`: do the cars of this building look for a car park? They go at most `longest` metres from it.
 */
export function createParking(world: WorldView, needsSpace: (facility: number) => boolean, walkingTime: (metres: number) => number, longest: number, taken: () => readonly (readonly [park: number, space: number])[]): Parking {
  const facilities = Array.from({ length: world.facilityCount }, (_, f) => f);
  const parks = facilities.filter((f) => world.spaces(f) > 0);
  /** For each building, its car parks from the nearest on. */
  let near: (readonly { readonly park: number; readonly metres: number }[])[] | undefined;
  const parksNear = (facility: number): readonly { readonly park: number; readonly metres: number }[] => {
    if (near === undefined) {
      const lists = facilities.map((): { park: number; metres: number }[] => []);
      const buildings = facilities.filter((f) => world.spaces(f) === 0 && needsSpace(f));
      for (const park of parks) {
        const distances = distancesFrom(world, world.entrance(park, 0), longest);
        for (const f of buildings) if (distances[world.entrance(f, 0)]! <= longest) lists[f]!.push({ park, metres: distances[world.entrance(f, 0)]! });
      }
      near = lists.map((list) => list.sort((a, b) => a.metres - b.metres || a.park - b.park));
    }
    return near[facility]!;
  };

  /** For each car park, 1 for each space that somebody has. */
  let spaces: Uint8Array[] | undefined;
  const all = (): Uint8Array[] => {
    if (spaces !== undefined) return spaces;
    spaces = [];
    for (const park of parks) spaces[park] = new Uint8Array(world.spaces(park));
    for (const [park, space] of taken()) spaces[park]![space] = 1;
    return spaces;
  };
  return {
    nearest: (facility) => {
      for (const { park } of parksNear(facility)) {
        const space = all()[park]!.indexOf(0);
        if (space >= 0) return { park, space };
      }
      return undefined;
    },
    usualWalk: (facility) => {
      const [first] = parksNear(facility);
      return first === undefined ? 0 : walkingTime(first.metres);
    },
    take: (park, space) => void (all()[park]![space] = 1),
    free: (park, space) => void (all()[park]![space] = 0),
  };
}

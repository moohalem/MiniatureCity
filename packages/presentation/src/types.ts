/** What a layout is made of. In metres, with `y` to the north. */
import type { Point, Rectangle } from './geometry.js';

/** What the view needs to know about a city. The answer to `city.map` has all of it. */
export interface BusStop extends Point {
  readonly angle: number;
  readonly calls: readonly { readonly line: number; readonly stop: number }[];
}

/** A stop with its sign and, if there is room, its shelter. Both are so many metres further along the street than the middle of the place where people wait. */
export interface PlacedStop extends BusStop {
  readonly sign: number;
  readonly shelter?: number;
}

export interface CityPlan {
  readonly footways: readonly (readonly [Point, Point])[];
  /** A car park has `spaces`. The side between the first two points of its footprint is its front. */
  readonly facilities: readonly { readonly type: string; readonly spaces?: number; readonly footprint: readonly Point[] }[];
  readonly lines: readonly { readonly kind: string; readonly path: readonly Point[]; readonly stops: readonly Point[] }[];
  /** Where people wait for a bus, and the direction in which it drives on. `calls`: which lines stop here, at which of their stops. */
  readonly busStops: readonly BusStop[];
  /** The side between the first two points of a lot is its front. */
  readonly lots: readonly (readonly Point[])[];
  /** From crossing to crossing. */
  readonly streets: readonly { readonly path: readonly Point[]; readonly main: boolean }[];
  /** With traffic lights: the two ends of the zebra crossing on each of their streets. */
  readonly crossings: readonly { readonly streets: readonly { readonly zebra: readonly [Point, Point] }[] }[];
}

export interface House extends Rectangle {
  /** Index in the facilities of the map. */
  readonly facility: number;
  readonly type: string;
  /** 0 for a place without a house, such as a park. */
  readonly floors: number;
  readonly pitched: boolean;
  /** How many cars a car park has room for. */
  readonly spaces?: number;
}

/** One side of all streets around a block, or around the whole city. */
export interface Block {
  /** Where the road ends and the pavement begins, counterclockwise around a block and clockwise around the city. */
  readonly kerb: readonly Point[];
  /** Where the pavement ends. It has as many points as `kerb`, and they belong together. */
  readonly ground: readonly Point[];
}

/** The part of a lot that is clear of roads and pavements. */
export interface Ground {
  readonly outline: readonly Point[];
  /** The direction of the front of the lot. What is behind the front is on the left of it. */
  readonly front: number;
  /** In the lot, behind its front. */
  readonly house?: House;
}

/** What `city.moves` says about somebody or something outside of the buildings. */
export interface Moves {
  readonly now: number;
  readonly raining: boolean;
  readonly complete: boolean;
  readonly states: readonly State[];
}

export type Kind = 'person' | 'car' | 'bus' | 'train' | 'rescue';

export type State = { readonly kind: Kind; readonly id: number; readonly from: number; readonly umbrella?: true; readonly broken?: true } & (
  /** x, y, time, and again. */
  | { readonly does: 'moves'; readonly line: readonly number[] }
  | { readonly does: 'waits'; readonly x: number; readonly y: number; readonly at: { readonly line: number; readonly stop: number } | { readonly facility: number } }
  | { readonly does: 'comes along'; readonly with: { readonly kind: Kind; readonly id: number } }
  | { readonly does: 'ends'; readonly facility?: number }
);

/** The look of a station. */
export type Design = 'glass' | 'brick' | 'garden';

/** Stairs from a pavement to a platform. */
export interface Stair {
  /** The platform on the left of the track, or on the right. */
  readonly side: -1 | 1;
  readonly top: Point;
  readonly foot: Point;
  /** The direction of the way down. */
  readonly way: number;
  /** On which side of that way the houses are, and not the street: 1 for the left one. */
  readonly inside: -1 | 1;
  /** Where the bridge from the platform to the stairs is: along the track, and how far beside it the stairs are. */
  readonly u: number;
  readonly v: number;
}

export interface Station extends Point {
  /** The direction of the track. */
  readonly angle: number;
  readonly design: Design;
  /** At most one for each platform. */
  readonly stairs: readonly Stair[];
  /** Where one platform has no stairs, a bridge over the track leads to the other one, at this end of the station. */
  readonly bridge?: -1 | 1;
  readonly pillars: readonly { readonly u: number; readonly v: number }[];
}

/** Where everything is. */
export interface Layout extends Decoration {
  readonly west: number;
  readonly east: number;
  readonly south: number;
  readonly north: number;
  readonly blocks: readonly Block[];
  /** What is outside of all streets. Missing in a place without any. */
  readonly outside?: Block;
  /** Straight pieces of paths that are not along a street. */
  readonly paths: readonly (readonly [Point, Point])[];
  readonly houses: readonly House[];
  /** What is between and behind the houses. */
  readonly ground: 'grass' | 'paving';
  /** With plastered walls and red roofs. */
  readonly old: boolean;
  readonly stations: readonly Station[];
  readonly busStops: readonly PlacedStop[];
}

export type Surface = 'grass' | 'paving' | 'asphalt' | 'gravel' | 'sand' | 'soil' | 'water';

/** A piece of ground with another surface. */
export interface Patch {
  readonly outline: readonly Point[];
  readonly surface: Surface;
  /** On another patch. */
  readonly over?: boolean;
}

/** A park, with the place where a stage can stand, and the things among which people stand. */
export interface Park {
  readonly facility: number;
  readonly outline: readonly Point[];
  readonly stage: Rectangle;
  readonly taken: readonly Rectangle[];
}

/** A concert today in a park with so many people in it. Before and after the evening, nobody is drawn there. */
export interface Concert {
  readonly facility: number;
  readonly people: number;
}

/** Paint on a road or a car park. */
export interface Marking extends Rectangle {
  readonly pattern: 'line' | 'dashes' | 'middle' | 'zebra';
  /** As high as the lots, and not on a road. */
  readonly raised?: boolean;
}

/** The post of a lamp. It leans over the road, which is on the left of `angle`. */
export interface Lamp extends Point {
  readonly angle: number;
}

/** An index in the list of trees of the view (trees.ts). */
export const SPECIES = { oak: 0, maple: 1, autumn: 2, birch: 3, fir: 4 } as const;

export interface Tree extends Point {
  readonly species: number;
  /** Times the usual size, which is about 5 m. */
  readonly size: number;
}

/** A simple box that stands on the ground. */
export interface Thing extends Rectangle {
  readonly kind: 'hedge' | 'wood' | 'metal' | 'stone' | 'toy' | 'sign';
  /** How far it goes up, and how far above the ground it begins. */
  readonly height: number;
  readonly from?: number;
  /** It can be seen from far away. */
  readonly isLarge?: true;
}

/** Where a car can stand. In a car park, `lane` is the middle of its lane at the pavement, with the direction into the car park. */
export interface Place extends Point {
  readonly angle: number;
  readonly lane?: Point & { readonly angle: number };
}

/** For each building, where cars can stand beside it. In a car park, they are its spaces, in the order of their numbers. */
export type Parking = readonly (readonly Place[])[];

/** Whose car is in which space of a car park. `comes`: it is still on its way there. */
export interface ParkedCar {
  readonly facility: number;
  readonly space: number;
  readonly citizen: number;
  readonly comes?: true;
}

export type Use = 'garden' | 'meadow' | 'courtyard' | 'square' | 'playground';

/** A lot that no building of the simulation uses. */
export interface FreeLot {
  readonly outline: readonly Point[];
  readonly use: Use;
}

export interface Decoration {
  readonly lamps: readonly Lamp[];
  readonly markings: readonly Marking[];
  readonly patches: readonly Patch[];
  readonly trees: readonly Tree[];
  readonly things: readonly Thing[];
  readonly freeLots: readonly FreeLot[];
  readonly parks: readonly Park[];
  readonly parking: Parking;
}

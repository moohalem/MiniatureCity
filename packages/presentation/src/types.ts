/** What a layout is made of. In metres, with `y` to the north. */
import type { Point, Rectangle } from './geometry.js';

/** What the view needs to know about a city. The answer to `city.map` has all of it. */
export interface CityPlan {
  readonly footways: readonly (readonly [Point, Point])[];
  readonly facilities: readonly { readonly type: string; readonly footprint: readonly Point[] }[];
  readonly lines: readonly { readonly kind: string; readonly path: readonly Point[] }[];
  /** The side between the first two points of a lot is its front. */
  readonly lots: readonly (readonly Point[])[];
  /** From crossing to crossing. */
  readonly streets: readonly { readonly path: readonly Point[]; readonly main: boolean }[];
}

export interface House extends Rectangle {
  /** Index in the facilities of the map. */
  readonly facility: number;
  readonly type: string;
  /** 0 for a place without a house, such as a park. */
  readonly floors: number;
  readonly pitched: boolean;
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
  /** In the lot, behind its front. */
  readonly house?: House;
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
}

export type Surface = 'grass' | 'paving' | 'asphalt' | 'gravel' | 'sand' | 'soil' | 'water';

/** A piece of ground with another surface. */
export interface Patch {
  readonly outline: readonly Point[];
  readonly surface: Surface;
  /** On another patch. */
  readonly over?: boolean;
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
  readonly kind: 'hedge' | 'wood' | 'metal' | 'stone' | 'toy';
  /** How far it goes up, and how far above the ground it begins. */
  readonly height: number;
  readonly from?: number;
}

export type Use = 'garden' | 'meadow' | 'courtyard' | 'square' | 'car park' | 'playground';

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
}

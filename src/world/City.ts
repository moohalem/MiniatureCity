/**
 * Plain-data description of a generated city. Nothing here references
 * Three.js: the renderer turns these records into meshes, and simulation
 * systems query them directly.
 */
import type { CityConfig } from '../core/Config';
import type { RoadNetwork } from './RoadNetwork';

export type RGB = readonly [number, number, number];

/** Compass side of a rectangle. 0 = +x (east), 1 = +z (south), 2 = −x (west), 3 = −z (north). */
export type Side = 0 | 1 | 2 | 3;
export const SIDE_DIR: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export const rectW = (r: Rect): number => r.x1 - r.x0;
export const rectD = (r: Rect): number => r.z1 - r.z0;
export const rectCx = (r: Rect): number => (r.x0 + r.x1) / 2;
export const rectCz = (r: Rect): number => (r.z0 + r.z1) / 2;
export function rectContains(outer: Rect, inner: Rect, eps = 1e-6): boolean {
  return inner.x0 >= outer.x0 - eps && inner.x1 <= outer.x1 + eps && inner.z0 >= outer.z0 - eps && inner.z1 <= outer.z1 + eps;
}
export function rectsOverlap(a: Rect, b: Rect, eps = 1e-6): boolean {
  return a.x0 < b.x1 - eps && b.x0 < a.x1 - eps && a.z0 < b.z1 - eps && b.z0 < a.z1 - eps;
}
export function rectHas(r: Rect, x: number, z: number): boolean {
  return x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
}

export type District = 'downtown' | 'commercial' | 'residential' | 'industrial';
export const DISTRICTS: readonly District[] = ['downtown', 'commercial', 'residential', 'industrial'];

export type BlockKind = 'buildings' | 'park' | 'civic-plaza' | 'school';

export type BuildingCategory =
  | 'detached'
  | 'terraced'
  | 'apartment'
  | 'commercial'
  | 'office'
  | 'highrise'
  | 'industrial'
  | 'school'
  | 'hospital'
  | 'police'
  | 'fire'
  | 'civic';

export const CATEGORY_LABEL: Record<BuildingCategory, string> = {
  detached: 'Detached house',
  terraced: 'Terraced house',
  apartment: 'Apartment block',
  commercial: 'Shops',
  office: 'Office building',
  highrise: 'High-rise tower',
  industrial: 'Industrial works',
  school: 'School',
  hospital: 'Hospital',
  police: 'Police station',
  fire: 'Fire station',
  civic: 'Town hall',
};

/** Surface material families; the renderer maps each to roughness/metalness. */
export type MatKind =
  | 'asphalt'
  | 'concrete'
  | 'paving'
  | 'grass'
  | 'soil'
  | 'sand'
  | 'plaster'
  | 'brick'
  | 'roof'
  | 'metal'
  | 'glass'
  | 'wood'
  | 'water'
  | 'paint'
  | 'rubber'
  | 'foliage'
  | 'glow';

/** Procedural window pattern for wall faces (rendered in the facade shader). */
export const FacadeStyle = {
  None: 0,
  Punched: 1,
  Curtain: 2,
  Shopfront: 3,
  Industrial: 4,
  House: 5,
  /** Whole surface glows at night (lamp heads, signs). */
  Glow: 9,
} as const;
export type FacadeStyle = (typeof FacadeStyle)[keyof typeof FacadeStyle];

export interface Facade {
  style: FacadeStyle;
  floorH: number;
  bay: number;
  seed: number;
}

export type Shape = 'box' | 'gable' | 'hip' | 'pyramid' | 'cylinder' | 'dome' | 'wedge' | 'cone';

/**
 * A single solid. (cx, cz) is the footprint centre, y the base height; sx/sy/sz are
 * full extents before rotation `ry` (radians about +y). Roof shapes run their ridge
 * along local x.
 */
export interface Primitive {
  shape: Shape;
  cx: number;
  y: number;
  cz: number;
  sx: number;
  sy: number;
  sz: number;
  ry: number;
  color: RGB;
  mat: MatKind;
  facade?: Facade;
  /** Segment count for round shapes. */
  segments?: number;
  /** Skip the bottom face (things resting on the ground). Default true. */
  noBottom?: boolean;
}

export interface Lot {
  id: number;
  blockId: number;
  rect: Rect;
  /** Side of the lot that faces the street. */
  front: Side;
  district: District;
  buildingId: number | null;
}

export interface Block {
  id: number;
  i: number;
  j: number;
  /** Curb-to-curb footprint (includes the sidewalk ring). */
  rect: Rect;
  /** Buildable area inside the sidewalk. */
  inner: Rect;
  district: District;
  kind: BlockKind;
  lots: number[];
}

/** A walkable path segment inside a block (park paths). */
export interface Walkway {
  block: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

export interface Building {
  id: number;
  lotId: number;
  blockId: number;
  category: BuildingCategory;
  district: District;
  name: string;
  address: string;
  floors: number;
  height: number;
  /** Union of the parts' footprints. */
  footprint: Rect;
  front: Side;
  parts: Primitive[];
  /** Approximate residents or workers, for the inspector. */
  occupants: number;
  /** Street entrance: a point on the front wall, reachable in a straight line from the sidewalk. */
  door: { x: number; z: number };
}

export type TreeKind = 'round' | 'conifer' | 'poplar' | 'bush';

export interface Tree {
  kind: TreeKind;
  x: number;
  y: number;
  z: number;
  scale: number;
  rot: number;
  /** Index into the foliage palette. */
  tint: number;
}

export type PropKind = 'lamp' | 'bench' | 'hydrant' | 'bin';

export interface Prop {
  kind: PropKind;
  x: number;
  y: number;
  z: number;
  rot: number;
}

export interface CityStats {
  buildingsByCategory: Partial<Record<BuildingCategory, number>>;
  blocksByDistrict: Partial<Record<District | 'park' | 'civic', number>>;
  population: number;
  jobs: number;
  trees: number;
}

export interface City {
  config: Readonly<CityConfig>;
  seed: string;
  roads: RoadNetwork;
  blocks: Block[];
  lots: Lot[];
  buildings: Building[];
  /** Ground-level surfaces: roads, markings, sidewalks, plazas, parks, base. */
  ground: Primitive[];
  /** Small static details that are not buildings (park features, fences, sports fields). */
  details: Primitive[];
  trees: Tree[];
  props: Prop[];
  /** Walkable paths inside parks. */
  walkways: Walkway[];
  /** Outer extent of the street grid. */
  bounds: Rect;
  /** Extent of the diorama base, including the green margin. */
  baseBounds: Rect;
  /** Height of the sidewalk / lot surface above the road. */
  curbHeight: number;
  stats: CityStats;
}

/** @cityscape/presentation: the city in 3D (PHASE_6_PLAN.md §2). It gets answers of the simulation, and none of its code. */
export { layoutCity, SMALLEST_HOUSE } from './layout.js';
export { PAVEMENT_WIDTH, ROAD_WIDTH } from './style.js';
export type { Block, CityPlan, House, Layout, Tree, Use } from './types.js';
export { besides, cornersOf, type Point, type Rectangle } from './geometry.js';
export { eyeOf, wholeCity, type CameraState } from './camera.js';
export { crowdAt, standInsAt, summary, type Recording, type StandIn } from './recording.js';
export { CityView, PARTS, type Part, type Picture } from './view.js';

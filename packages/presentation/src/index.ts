/** @cityscape/presentation: the city in 3D (PHASE_6_PLAN.md §2). It gets answers of the simulation, and none of its code. */
export { layoutCity, SMALLEST_HOUSE } from './layout.js';
export { LANES, PAVEMENT_WIDTH, ROAD_WIDTH } from './style.js';
export type { Block, CityPlan, House, Layout, Moves, ParkedCar, State, Tree, Use } from './types.js';
export { besides, contains, cornersOf, type Point, type Rectangle } from './geometry.js';
export { busesAt, shelterOf } from './bus-stop.js';
export { doorsOf } from './pick.js';
export { footprintOf, solidsOf, solidsOfPlatforms, solidsOfStair, touches } from './station.js';
export { eyeOf, wholeCity, type CameraState } from './camera.js';
export { crowdAt, summary } from './speed.js';
export { CityView, PARTS, type Part, type Picked, type Picture, type Target } from './view.js';
export { QUALITY, type Level } from './quality.js';
export type { Drawn } from './life.js';
export { LENGTH, Motion, STAIRS, touch, type Mover } from './motion.js';

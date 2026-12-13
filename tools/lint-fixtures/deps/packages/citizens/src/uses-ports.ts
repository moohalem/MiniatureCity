// expect: clean
import type { MobilityPorts } from '../../mobility/src/ports';
import { WORLD } from '../../world/src/index';
export const use = (m: MobilityPorts): number => m.startJourney() + WORLD;

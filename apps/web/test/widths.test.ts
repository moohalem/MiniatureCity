import { readFileSync } from 'node:fs';
import { LANES, PAVEMENT_WIDTH, ROAD_WIDTH } from '@cityscape/presentation';
import { expect, it } from 'vitest';

it('the 3D city has the same roads, lanes and pavements as the simulation', () => {
  const { sections } = JSON.parse(readFileSync(new URL('../../../packs/cities/pack.json', import.meta.url), 'utf8')) as { sections: { streets: { road: Record<string, number>; pavement: number; lanes: Record<string, number> } } };
  expect(sections.streets).toMatchObject({ road: { mainStreet: ROAD_WIDTH.main, otherStreets: ROAD_WIDTH.other }, pavement: PAVEMENT_WIDTH, lanes: { mainStreet: LANES.main, otherStreets: LANES.other } });
});

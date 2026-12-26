import { readFileSync } from 'node:fs';
import { PAVEMENT_WIDTH, ROAD_WIDTH } from '@cityscape/presentation';
import { expect, it } from 'vitest';

it('the 3D city has the same roads and pavements as the simulation', () => {
  const { sections } = JSON.parse(readFileSync(new URL('../../../packs/cities/pack.json', import.meta.url), 'utf8')) as { sections: { streets: { road: Record<string, number>; pavement: number } } };
  expect(sections.streets).toMatchObject({ road: { mainStreet: ROAD_WIDTH.main, otherStreets: ROAD_WIDTH.other }, pavement: PAVEMENT_WIDTH });
});

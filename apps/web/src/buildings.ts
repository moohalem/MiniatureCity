/** What the 3D view shows of the buildings, and who is a small child, from the answer to `city.now`. */
import type { CityView } from '@cityscape/presentation';
import type { CityMap, CityNow } from '@cityscape/sim-host';

export const buildingsOf = (map: CityMap, now: CityNow): Parameters<CityView['city']>[0] => ({
  windows: now.facilities.map(({ awake }, f) => Math.min(1, awake / Math.max(1, map.facilities[f]!.people))),
  cars: now.facilities.map(({ cars }) => cars),
  parked: now.facilities.flatMap(({ parked = [] }, facility) => parked.map((car) => ({ facility, ...car }))),
  smoke: now.events.filter(({ type, until }) => type === 'fire-alarm' && now.now < until).map(({ facility }) => facility!),
  children: now.travellers.filter(({ child }) => child === true).map(({ citizen }) => citizen),
});

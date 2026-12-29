/** What the 3D view shows of the buildings, and who is a small child, from the answer to `city.now`. */
import type { CityView } from '@cityscape/presentation';
import type { CityMap, CityNow } from '@cityscape/sim-host';

export const buildingsOf = (map: CityMap, now: CityNow): Parameters<CityView['city']>[0] => ({
  windows: now.facilities.map(({ awake }, f) => Math.min(1, awake / Math.max(1, map.facilities[f]!.people))),
  cars: now.facilities.map(({ cars }) => cars),
  parked: now.facilities.flatMap(({ parked = [] }, facility) => parked.map((car) => ({ facility, ...car }))),
  smoke: now.events.filter(({ type, until }) => type === 'fire-alarm' && now.now < until).map(({ facility }) => facility!),
  // The stage stands there all day. The audience comes in the hour before, and goes in a few minutes.
  concerts: now.events.filter(({ type }) => type === 'park-concert').map(({ facility, from, until }) => ({ facility: facility!, people: now.now > from - 3_600_000 && now.now < until + 600_000 ? now.facilities[facility!]!.inside : 0 })),
  children: now.travellers.filter(({ child }) => child === true).map(({ citizen }) => citizen),
});

/** Generated cities in the real host, a world without a bus, and a save of Phase 1 (Phase 2 step 1). */
import { readFileSync } from 'node:fs';
import { createSnapshotWriter, DAY, readSnapshot, simTime, unwrap, type JsonValue } from '@cityscape/kernel';
import { GENERATOR_VERSION } from '@cityscape/worldgen';
import { describe, expect, it } from 'vitest';
import { createSimulation, loadCity, restoreSimulation, type CityChoice, type CityMap, type CityNow, type Simulation } from '../src/index.js';
import { clock, CORE_TEXT, createDistrict, editedCore, pinned, restoreDistrict } from './city-support.js';
import { PEOPLE } from './people-support.js';

const SLOW = 120_000;
const CITIES_TEXT = readFileSync(new URL('../../../packs/cities/pack.json', import.meta.url), 'utf8');
const OLD_TOWN: CityChoice = { packText: CITIES_TEXT, character: 'old-town', size: 'town' };
const start = (seed: number, choice?: CityChoice, more: object = {}): Simulation => {
  const { config, modules, simulation } = loadCity(CORE_TEXT, seed, choice);
  return createSimulation({ ...config, ...more }, modules(), simulation);
};

// District, seed 1, Monday at 17:15. Commit 9768900 saved the first one, and 6c8a54a the last one before the payday of Phase 8.
it.each([['0.7.0', 'phase-1-monday'], ['0.20.0', 'core-0.20.0-monday']])('refuses a save made with version %s of the core pack, and names both versions', async (version, file) => {
  const bytes = new Uint8Array(readFileSync(new URL(`./fixtures/${file}.save`, import.meta.url)));
  const { config, modules, simulation } = loadCity(CORE_TEXT, 1);
  expect(await restoreSimulation(bytes, config, modules(), simulation)).toEqual({
    ok: false,
    error: { code: 'incompatible', message: `the snapshot was made with version ${version} of the 'core' data pack, and this build has version 0.21.0: people live by other rules now, so older runs cannot go on` },
  });
});

it('people live a whole day without a bus, also after a save', async () => {
  const pack = editedCore((sections) => ((sections.district as unknown as { route: unknown[] }).route = []));
  const [city, first] = [createDistrict(pack, { audit: 'off' }), createDistrict(pack, { audit: 'off' })];
  let journeys = 0;
  for (let minute = 5 * 60; minute <= 24 * 60; minute += 5) {
    city.sim.advanceTo(simTime(clock(0, 0, minute)));
    expect(city.mobility.read.vehicles()).toEqual([]);
    for (const c of PEOPLE) {
      const inside = city.facilities.read.placeOf(c);
      if (inside === undefined) journeys += 1;
      else expect(city.mobility.read.options(c, inside === 0 ? 1 : 0)).not.toHaveProperty('ride');
    }
  }
  expect(journeys).toBeGreaterThan(100);

  first.sim.advanceTo(simTime(clock(0, 8, 10)));
  const rest = await restoreDistrict(await first.sim.save(), pack, { audit: 'off' });
  rest.sim.advanceTo(simTime(DAY));
  expect(rest.sim.stateHash()).toEqual(city.sim.stateHash());
}, SLOW);

it('the household list can be used several times, or not at all', () => {
  // One household of each kind: 16 people.
  const pack = editedCore(({ households }) => {
    for (const h of households) h['count'] = 1;
  });
  const people = (settings?: JsonValue): number => {
    const domains = settings === undefined ? {} : { citizens: settings };
    const { modules } = loadCity(CORE_TEXT, 1);
    const sim = createSimulation({ ...pinned(pack), domains }, modules(), { packs: [pack] });
    return sim.readPorts<{ count(): number }>('citizens').count();
  };
  expect([people(), people({ householdLists: 1 }), people({ householdLists: 3 }), people({ householdLists: 0 })]).toEqual([16, 16, 48, 0]);
  for (const wrong of [{ householdLists: -1 }, { householdLists: 1, cars: 101 }, { households: 1 }, 2]) expect(() => people(wrong)).toThrow();
});

describe('a generated city', () => {
  it('is what the config says', () => {
    const town = start(1, OLD_TOWN);
    expect(town.config).toMatchObject({
      format: 1,
      sizePreset: 'town',
      city: { character: 'old-town', generator: GENERATOR_VERSION },
      domains: { citizens: { householdLists: 10, cars: 40 } },
      dataPacks: [{ id: 'cities' }, { id: 'core' }],
    });
    expect(start(2, OLD_TOWN).world!.hash).not.toBe(town.world!.hash);
  });

  it('answers `city.map` with its measurements and buildings, and `city.now` with people at home', () => {
    const { queries } = loadCity(CORE_TEXT, 1, OLD_TOWN);
    const sim = start(1, OLD_TOWN);
    const { measurements, footways, lots, facilities, lines, streets } = queries['city.map'](sim, {}) as CityMap;
    expect(facilities).toHaveLength(226);
    expect(facilities.filter(({ spaces }) => spaces !== undefined)).toHaveLength(36);
    expect(facilities.at(-1)!.type).toBe('car-park');
    // Nine blocks with four points each, there and back. The bus ends where it began.
    expect(lines).toHaveLength(1);
    const { kind, path, stops } = lines[0]!;
    expect([kind, path.length, stops.length]).toEqual(['bus', 2 * 9 * 4 + 1, 5]);
    expect(stops[4]).toEqual(stops[0]);
    expect(measurements).toMatchObject({ blocks: 62, junctions: 64, fourWayJunctions: 26, lots: 486, buildings: 190, beds: 1403, apartmentBeds: 848, businesses: 20, mainStreetBusinesses: 7 });
    // Each street has four footways. The main street crosses nine blocks, and the bus drives on it.
    expect(streets).toHaveLength(footways.length / 4);
    const main = streets.filter((street) => street.main);
    expect(main.map((street) => street.path.length)).toEqual(Array.from({ length: 9 }, () => 5));
    expect(path).toEqual(expect.arrayContaining(main.flatMap((street) => street.path)));
    expect(lots.map((outline) => outline.length)).toEqual(lots.map(() => 4));
    expect(lots).toHaveLength(486);
    expect(lots[7]![1]).toEqual({ x: sim.world!.lotX(7, 1), y: sim.world!.lotY(7, 1) });
    expect(footways.length).toBe(4 * (2 * 9 * 10 - (81 - 62)));
    const now = queries['city.now'](sim, {}) as CityNow;
    expect(now).toMatchObject({ now: 0, travellers: [], vehicles: [] });
    expect(now.facilities.reduce((sum, { inside }) => sum + inside, 0)).toBe(1000);
    const district = queries['city.map'](start(1), {});
    expect(district).toMatchObject({ lots: [] });
    expect(district).not.toHaveProperty('measurements');
  });

  it('refuses an unknown character, an unknown size, another generator version and a missing or wrong pack', () => {
    expect(() => start(1, { ...OLD_TOWN, character: 'new-town' })).toThrow("no character 'new-town'");
    expect(() => start(1, { ...OLD_TOWN, size: 'village' })).toThrow("no size 'village'");
    expect(() => start(1, OLD_TOWN, { city: { character: 'old-town', generator: 1 } })).toThrow(`needs version 1 of the generator, and this build has version ${GENERATOR_VERSION}`);
    const { config, modules, simulation } = loadCity(CORE_TEXT, 1, OLD_TOWN);
    const cities = { config: { ...config, dataPacks: [config.dataPacks[0]!] }, packs: [simulation.packs[0]!] };
    expect(() => createSimulation(cities.config, modules(), cities)).toThrow("needs the 'core' data pack");
    // The district, with a character in its config.
    expect(() => start(1, undefined, { sizePreset: 'town', city: { character: 'old-town', generator: GENERATOR_VERSION } })).toThrow("needs the 'cities' data pack");
    expect(() => loadCity(CORE_TEXT, 1, { ...OLD_TOWN, packText: CORE_TEXT })).toThrow('cities pack');
  });

  it('refuses a save from another generator version and names both, and a save without a config', async () => {
    const reader = unwrap(await readSnapshot(await start(1, OLD_TOWN).save()));
    const saved = reader.header.config as { readonly [key: string]: JsonValue };
    /** The answer to the save with this config in its header. */
    const load = async (header: JsonValue) => {
      const w = createSnapshotWriter();
      w.header({ ...reader.header, config: header });
      for (const id of reader.chunkIds) {
        const c = reader.chunk(id)!;
        w.chunk(id, c.schemaVersion, c.bytes);
      }
      const { config, modules, simulation } = loadCity(CORE_TEXT, 1, OLD_TOWN);
      return restoreSimulation(await w.finish(), config, modules(), simulation);
    };
    const refusal = (message: string) => ({ ok: false, error: { code: 'incompatible', message } });
    expect(await load({ ...saved, city: { character: 'old-town', generator: 1 } })).toMatchObject(refusal(`the city of the snapshot was made by version 1 of the generator, and this build has version ${GENERATOR_VERSION}`));
    expect(await load({ ...saved, dataPacks: [null] })).toMatchObject(refusal('the snapshot was taken with a different SimConfig'));
    expect(await load(null)).toMatchObject(refusal('the snapshot was taken with a different SimConfig'));
  });
});

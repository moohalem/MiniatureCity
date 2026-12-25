import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createSimulation, minuteCheckpoint, parseRunRecord, simConfigIdentity, simTime, type Checkpoint, type MinuteRecord, type RunRecordHeader } from '@cityscape/sim-host';
import { browserRecordText, checkParams, cliRunArgs, DEFAULT_PARAMS, detailDifferences, districtHashes, generatedHashes, harnessConfig, harnessModules, paramsFromEnv } from '../src/index.js';

describe('harness parameters', () => {
  it('validates parameters', () => {
    expect(checkParams({ seed: 1, agents: 2, minutes: 3, micro: false })).toEqual({ seed: 1, agents: 2, minutes: 3, micro: false });
    expect(() => checkParams(null)).toThrow('must be an object');
    expect(() => checkParams([])).toThrow('must be an object');
    expect(() => checkParams({ ...DEFAULT_PARAMS, poke: true })).toThrow('unknown harness parameter(s): poke');
    expect(() => checkParams({ ...DEFAULT_PARAMS, seed: -1 })).toThrow('seed');
    expect(() => checkParams({ ...DEFAULT_PARAMS, agents: 0 })).toThrow('agents');
    expect(() => checkParams({ ...DEFAULT_PARAMS, minutes: 1.5 })).toThrow('minutes');
    expect(() => checkParams({ ...DEFAULT_PARAMS, micro: 1 })).toThrow('micro');
  });

  it('reads the environment over the defaults', () => {
    expect(paramsFromEnv({})).toEqual(DEFAULT_PARAMS);
    expect(paramsFromEnv({ CHROME_DETERMINISM_SEED: '9', CHROME_DETERMINISM_AGENTS: '', CHROME_DETERMINISM_MINUTES: '4320', CHROME_DETERMINISM_MICRO: '0' })).toEqual({ ...DEFAULT_PARAMS, seed: 9, minutes: 4320, micro: false });
    expect(paramsFromEnv({ CHROME_DETERMINISM_MICRO: '1' }).micro).toBe(true);
    expect(() => paramsFromEnv({ CHROME_DETERMINISM_AGENTS: '1e3' })).toThrow('CHROME_DETERMINISM_AGENTS must be a whole number');
    expect(() => paramsFromEnv({ CHROME_DETERMINISM_MICRO: 'yes' })).toThrow('CHROME_DETERMINISM_MICRO must be 0 or 1');
  });

  it('names the same run as the headless CLI', () => {
    expect(cliRunArgs({ seed: 3, agents: 10, minutes: 60, micro: true })).toEqual(['--seed', '3', '--agents', '10', '--minutes', '60']);
    expect(cliRunArgs({ seed: 3, agents: 10, minutes: 60, micro: false })).toEqual(['--seed', '3', '--agents', '10', '--no-micro', '--minutes', '60']);
    expect(cliRunArgs({ city: true, seed: 3, minutes: 60 })).toEqual(['--city', '--seed', '3', '--minutes', '60']);
    expect(cliRunArgs({ city: true, generated: { character: 'old-town', size: 'town' }, seed: 3, minutes: 60 })).toEqual(['--city', '--seed', '3', '--character', 'old-town', '--size', 'town', '--minutes', '60']);
    const p = { seed: 3, agents: 10, minutes: 2, micro: false };
    const sim = createSimulation(harnessConfig(p), harnessModules(p));
    sim.advanceTo(simTime(120_000));
    expect(sim.config.domains).toEqual({ toy: { agents: 10, windows: [] } });
  });
});

describe('browser run records', () => {
  const p = { seed: 5, agents: 20, minutes: 3, micro: true };
  const config = harnessConfig(p);
  const minutes: MinuteRecord[] = [];
  const sim = createSimulation(config, harnessModules(p), { onMinute: (r) => minutes.push(r) });
  sim.advanceTo(simTime(180_000));
  const header: RunRecordHeader = {
    kind: 'cityscape.run-record',
    format: 1,
    config: JSON.parse(JSON.stringify(config)) as RunRecordHeader['config'],
    configId: simConfigIdentity(config),
    until: 180_000,
    detail: 'domains',
    detailEvery: 1,
    reproduce: ['--seed', '5'],
    producer: 'cityscape-headless/phase-0',
  };
  const checkpoints = minutes.map((m) => JSON.parse(JSON.stringify(minuteCheckpoint(m))) as Checkpoint);

  it('writes a complete, parseable record with the browser config', () => {
    const text = browserRecordText(header, { config: header.config, configId: header.configId, now: 180_000, dropped: 0, checkpoints });
    const r = parseRunRecord(text);
    expect(r.ok && [r.value.complete, r.value.end, r.value.checkpoints.length, r.value.header.producer]).toEqual([true, 180_000, 3, 'cityscape-chrome-worker/phase-0']);
  });

  it('refuses dropped minutes and invalid browser values', () => {
    expect(() => browserRecordText(header, { config: header.config, configId: header.configId, now: 180_000, dropped: 1, checkpoints })).toThrow('dropped 1 minute');
    expect(() => browserRecordText(header, { config: header.config, configId: header.configId, now: 180_000, dropped: 0, checkpoints: [{ t: 'x' }] })).toThrow('not a valid run record');
  });

  it('lists differing domains, contributors, stores and segments', () => {
    const a: Checkpoint = { t: 1, global: 1, domains: { toy: 1, other: 2 }, contributors: { commands: 3 }, stores: { 'toy/a': { hash: 1, segments: { x: 1, y: 2 } }, 'toy/b': { hash: 5 } } };
    expect(detailDifferences(a, a)).toEqual([]);
    const b: Checkpoint = { t: 1, global: 2, domains: { toy: 9, other: 2 }, contributors: { commands: 4, rng: 1 }, stores: { 'toy/a': { hash: 2, segments: { x: 1, y: 3 } }, 'toy/c': { hash: 1 } } };
    expect(detailDifferences(a, b)).toEqual(['toy', 'contributor:commands', 'contributor:rng', 'toy/a', 'toy/a#y', 'toy/b', 'toy/c']);
    expect(detailDifferences({ t: 1, global: 1, domains: {} }, { t: 1, global: 1, domains: {} })).toEqual([]);
  });
});

describe('districtHashes', () => {
  it('returns the world hash of the core pack, and refuses a pack that does not load', () => {
    const text = readFileSync(new URL('../../../packs/core/pack.json', import.meta.url), 'utf8');
    expect(districtHashes(text).world.toString(16)).toBe('59587ac4');
    expect(() => districtHashes('{}')).toThrow('core pack');
  });
});

it('generatedHashes returns the world hash of every generated city', () => {
  const [core, cities] = ['core', 'cities'].map((id) => readFileSync(new URL(`../../../packs/${id}/pack.json`, import.meta.url), 'utf8')) as [string, string];
  const hashes = Object.entries(generatedHashes(core, cities)).map(([name, hash]) => `${name} ${hash.toString(16).padStart(8, '0')}`);
  // The golden hashes of packages/worldgen/test/city.test.ts.
  expect(hashes).toEqual(['grid-city town 0a02183b', 'grid-city city ed1d91bc', 'old-town town 90713599', 'old-town city d9ea3dcc', 'garden-suburb town f1edeee7', 'garden-suburb city 4787ae51']);
});

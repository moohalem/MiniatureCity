import { describe, expect, it } from 'vitest';
import {
  createSimulation,
  detailCheckpoint,
  minuteCheckpoint,
  parseRunRecord,
  recordLine,
  RUN_RECORD_FORMAT,
  RUN_RECORD_KIND,
  storeKey,
  type MinuteRecord,
  type RunRecordHeader,
} from '../src/index.js';
import { at, config, createProbe } from './support.js';

const header = (over: Partial<Record<keyof RunRecordHeader, unknown>> = {}): string =>
  JSON.stringify({ kind: RUN_RECORD_KIND, format: RUN_RECORD_FORMAT, config: {}, configId: 7, until: 120_000, detail: 'columns', detailEvery: 1, reproduce: ['--seed', '1'], producer: 'test', ...over });

describe('hashDetail', () => {
  it('breaks the state hash down to domains, contributors, stores and segments', () => {
    const p = createProbe();
    p.plan = [[50, p.ids.tick, 1]];
    const sim = createSimulation(config(), [p]);
    sim.advanceTo(at(100));
    const d = sim.hashDetail();
    const h = sim.stateHash();
    expect(d.time).toBe(100);
    expect(d.global).toBe(h.global);
    expect(d.domains).toEqual([{ name: 'probe', hash: h.perDomain.get('probe') }]);
    expect(d.contributors.map((c) => c.name)).toEqual(['scheduler', 'bus', 'commands', 'clock']);
    expect(d.stores).toHaveLength(1);
    const s = d.stores[0];
    expect(s?.domain).toBe('probe');
    expect(s?.store).toBe('probeRow');
    expect(s?.kind).toBe('table');
    expect(s?.segments.map((g) => g.name)).toEqual(['v', 'n', '$meta', '$gen', '$live', '$free']);
    // A write to one column changes that column's hash only.
    const row = p.table.alloc();
    const after1 = sim.hashDetail().stores[0]?.segments.map((g) => g.hash) ?? [];
    p.table.col('v')[p.table.index(row)] = 3;
    const after2 = sim.hashDetail().stores[0]?.segments ?? [];
    expect(after2.filter((g, i) => g.hash !== after1[i]).map((g) => g.name)).toEqual(['v']);
  });

  it('builds checkpoints at each detail level', () => {
    const sim = createSimulation(config(), [createProbe()]);
    const minutes: MinuteRecord[] = [];
    const s2 = createSimulation(config(), [createProbe()], { onMinute: (r) => minutes.push(r) });
    s2.advanceTo(at(60_000));
    const d = sim.hashDetail();
    expect(detailCheckpoint(d, 'domains')).toEqual({ t: 0, global: d.global, domains: { probe: d.domains[0]?.hash } });
    const st = detailCheckpoint(d, 'stores');
    expect(Object.keys(st.stores ?? {})).toEqual([storeKey('probe', 'probeRow')]);
    expect(st.stores?.['probe/probeRow']?.segments).toBeUndefined();
    expect(st.contributors?.['clock']).toBeTypeOf('number');
    const col = detailCheckpoint(d, 'columns');
    expect(Object.keys(col.stores?.['probe/probeRow']?.segments ?? {})).toEqual(['v', 'n', '$meta', '$gen', '$live', '$free']);
    const m = minutes[0] as MinuteRecord;
    expect(minuteCheckpoint(m)).toEqual({ t: 60_000, global: m.hash, domains: { probe: m.perDomain.get('probe') } });
  });
});

describe('run records', () => {
  const cp = (t: number, g = 1): string => recordLine({ t, global: g, domains: { toy: g } });

  it('parses a complete record and a cut-short one', () => {
    const text = `${header()}\n${cp(60_000)}${cp(120_000)}${recordLine({ end: { t: 120_000, checkpoints: 2 } })}`;
    const r = parseRunRecord(text);
    expect(r.ok && r.value.complete).toBe(true);
    expect(r.ok && r.value.end).toBe(120_000);
    expect(r.ok && r.value.checkpoints.map((c) => c.t)).toEqual([60_000, 120_000]);
    const cut = parseRunRecord(`${header()}\n${cp(60_000)}`);
    expect(cut.ok && cut.value.complete).toBe(false);
    expect(cut.ok && cut.value.end).toBeUndefined();
  });

  it('rejects malformed input with the line number', () => {
    const bad = (text: string): unknown => {
      const r = parseRunRecord(text);
      return r.ok ? 'ok' : r.error;
    };
    expect(bad('')).toEqual({ line: 0, message: 'run record is empty' });
    expect(bad('{')).toMatchObject({ line: 1, message: 'not valid JSON' });
    expect(bad('{"kind":"x"}')).toMatchObject({ line: 1, message: expect.stringContaining('not a run record') });
    expect(bad(header({ format: 2 }))).toMatchObject({ message: expect.stringContaining('unsupported run-record format') });
    expect(bad(header({ config: 1 }))).toMatchObject({ message: expect.stringContaining('config') });
    expect(bad(header({ configId: -1 }))).toMatchObject({ message: expect.stringContaining('configId') });
    expect(bad(header({ until: 1.5 }))).toMatchObject({ message: expect.stringContaining('until') });
    expect(bad(header({ detail: 'all' }))).toMatchObject({ message: expect.stringContaining('detail must be') });
    expect(bad(header({ detailEvery: 0 }))).toMatchObject({ message: expect.stringContaining('detailEvery') });
    expect(bad(header({ reproduce: [1] }))).toMatchObject({ message: expect.stringContaining('reproduce') });
    expect(bad(header({ producer: 3 }))).toMatchObject({ message: expect.stringContaining('producer') });
    const h = `${header()}\n`;
    expect(bad(`${h}[1]`)).toMatchObject({ line: 2, message: 'line must be an object' });
    expect(bad(`${h}{"t":-1,"global":1,"domains":{}}`)).toMatchObject({ line: 2, message: expect.stringContaining('t must be') });
    expect(bad(`${h}{"t":1,"global":2e10,"domains":{}}`)).toMatchObject({ message: expect.stringContaining('global') });
    expect(bad(`${h}{"t":1,"global":1,"domains":{"a":"x"}}`)).toMatchObject({ message: 'domains.a must be a u32 hash' });
    expect(bad(`${h}{"t":1,"global":1,"domains":[]}`)).toMatchObject({ message: 'domains must be an object' });
    expect(bad(`${h}{"t":1,"global":1,"domains":{},"contributors":{"c":-1}}`)).toMatchObject({ message: 'contributors.c must be a u32 hash' });
    expect(bad(`${h}{"t":1,"global":1,"domains":{},"stores":1}`)).toMatchObject({ message: 'stores must be an object' });
    expect(bad(`${h}{"t":1,"global":1,"domains":{},"stores":{"a/b":{}}}`)).toMatchObject({ message: 'stores.a/b.hash must be a u32 hash' });
    expect(bad(`${h}{"t":1,"global":1,"domains":{},"stores":{"a/b":{"hash":1,"segments":{"v":null}}}}`)).toMatchObject({ message: 'stores.a/b.segments.v must be a u32 hash' });
    expect(bad(`${h}${cp(2)}${cp(2)}`)).toMatchObject({ line: 3, message: expect.stringContaining('must increase') });
    expect(bad(`${h}${cp(2)}{"end":{"t":2,"checkpoints":3}}`)).toMatchObject({ line: 3, message: expect.stringContaining('end line') });
    expect(bad(`${h}{"end":{"t":0,"checkpoints":0}}\n${cp(2)}`)).toMatchObject({ line: 3, message: 'nothing may follow the end line' });
    expect(bad(1 as unknown as string)).toMatchObject({ line: 0 });
  });
});

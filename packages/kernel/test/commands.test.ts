import { describe, expect, it } from 'vitest';
import {
  canonicalJson,
  checkCommand,
  CommandLog,
  commandLogFromNdjson,
  CommandQueue,
  KernelError,
  MAX_COMMAND_DEPTH,
  simTime,
  type Command,
  type CommandValue,
  type StampedCommand,
} from '../src/index.js';

const KINDS = ['poke', 'closeRoad'] as const;
type Cmd = { k: 'poke'; agent: number } | { k: 'closeRoad'; links: number[]; until?: number };

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof KernelError ? e.code : `other: ${String(e)}`;
  }
  return 'no error';
};

describe('CommandQueue: live stamping (D1)', () => {
  it('stamps applyAt = receivedAt + 1 ms and a global cseq', () => {
    const q = new CommandQueue<Cmd & Command>({ kinds: KINDS });
    const a = q.submit({ k: 'poke', agent: 1 }, simTime(0));
    const b = q.submit({ k: 'poke', agent: 2 }, simTime(0));
    const c = q.submit({ k: 'closeRoad', links: [3, 4] }, simTime(250));
    expect([a.applyAt, a.cseq, b.applyAt, b.cseq, c.applyAt, c.cseq]).toEqual([1, 0, 1, 1, 251, 2]);
    expect([q.pending, q.nextCseq, q.nextDueTime()]).toEqual([3, 3, 1]);
    expect(Object.isFrozen(a) && Object.isFrozen(a.cmd) && Object.isFrozen((c.cmd as { links: number[] }).links)).toBe(true);
  });

  it('takeDue returns commands with identical applyAt in cseq order, never early', () => {
    const q = new CommandQueue({ kinds: KINDS });
    for (let i = 0; i < 3; i++) q.submit({ k: 'poke', agent: i }, simTime(9));
    q.submit({ k: 'poke', agent: 9 }, simTime(20));
    expect(q.takeDue(simTime(5))).toEqual([]);
    const due = q.takeDue(simTime(10));
    expect(due.map((c) => [c.applyAt, c.cseq, c.cmd['agent']])).toEqual([
      [10, 0, 0],
      [10, 1, 1],
      [10, 2, 2],
    ]);
    expect(q.nextDueTime()).toBe(21);
    expect(code(() => q.takeDue(simTime(30)))).toBe('state'); // the host skipped instant 21
    expect(q.takeDue(simTime(21)).length).toBe(1);
    expect([q.pending, q.nextDueTime()]).toEqual([0, Infinity]);
  });

  it('rejects invalid commands and backwards receivedAt without changing state', () => {
    const q = new CommandQueue({ kinds: KINDS });
    q.submit({ k: 'poke', agent: 1 }, simTime(100));
    const bad: unknown[] = [
      null,
      [1],
      { k: 'nope' },
      { k: 7 },
      { k: 'poke', agent: Number.NaN },
      { k: 'poke', agent: () => 1 },
      { k: 'poke', when: new Date(0) },
      { k: 'poke', big: 10n },
      { k: 'poke', u: undefined },
    ];
    for (const c of bad) expect(code(() => q.submit(c as Command, simTime(100)))).toBe('range');
    expect(code(() => q.submit({ k: 'poke', agent: 1 }, simTime(99)))).toBe('state');
    expect(code(() => q.submit({ k: 'poke', agent: 1 }, -1 as never))).toBe('range');
    expect(code(() => q.submit({ k: 'poke', agent: 1 }, 1.5 as never))).toBe('range');
    expect([q.pending, q.nextCseq]).toEqual([1, 1]);
    expect(code(() => new CommandQueue({ kinds: [''] }))).toBe('range');
  });

  it('validate returns typed errors without queuing', () => {
    const q = new CommandQueue({ kinds: KINDS });
    const r1 = q.validate({ k: 'nope' });
    const r2 = q.validate('x');
    const r3 = q.validate({ k: 'poke', x: Number.POSITIVE_INFINITY });
    expect([r1.ok, r2.ok, r3.ok]).toEqual([false, false, false]);
    if (!r1.ok && !r2.ok && !r3.ok) expect([r1.error.code, r2.error.code, r3.error.code]).toEqual(['unknown-kind', 'not-an-object', 'bad-value']);
    let deep: CommandValue = 1;
    for (let i = 0; i < MAX_COMMAND_DEPTH + 1; i++) deep = [deep];
    const r4 = checkCommand({ k: 'poke', deep }, KINDS);
    expect(r4.ok).toBe(false);
    expect(q.pending).toBe(0);
  });

  it('copies commands: later changes by the submitter are not seen', () => {
    const q = new CommandQueue({ kinds: KINDS });
    const links = [1, 2];
    const s = q.submit({ k: 'closeRoad', links }, simTime(0));
    links.push(3);
    expect(s.cmd['links']).toEqual([1, 2]);
  });
});

describe('CommandLog and replay', () => {
  function liveRun() {
    const log = new CommandLog();
    const q = new CommandQueue({ kinds: KINDS, log });
    q.submit({ k: 'closeRoad', until: 5, links: [7] }, simTime(0));
    q.submit({ k: 'poke', agent: 3 }, simTime(0));
    q.submit({ k: 'poke', agent: 4 }, simTime(40));
    return { log, q };
  }

  it('appends live submissions and writes canonical NDJSON', () => {
    const { log } = liveRun();
    expect(log.size).toBe(3);
    expect(log.toNdjson()).toBe(
      '{"applyAt":1,"cmd":{"k":"closeRoad","links":[7],"until":5},"cseq":0}\n' +
        '{"applyAt":1,"cmd":{"agent":3,"k":"poke"},"cseq":1}\n' +
        '{"applyAt":41,"cmd":{"agent":4,"k":"poke"},"cseq":2}\n',
    );
    expect(new CommandLog().toNdjson()).toBe('');
  });

  it('round-trips through NDJSON and replays at the same instants in the same order', () => {
    const live = liveRun();
    const parsed = commandLogFromNdjson(live.log.toNdjson(), KINDS);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.toNdjson()).toBe(live.log.toNdjson());
    const replay = new CommandQueue({ kinds: KINDS });
    for (const c of parsed.value.entries()) replay.enqueue(c);
    const drain = (q: CommandQueue) => {
      const out: [number, number, string][] = [];
      for (let t = q.nextDueTime(); t !== Infinity; t = q.nextDueTime()) {
        for (const c of q.takeDue(simTime(t))) out.push([c.applyAt, c.cseq, canonicalJson(c.cmd)]);
      }
      return out;
    };
    expect(replay.hash()).toBe(live.q.hash()); // nothing applied yet on either side
    expect(drain(replay)).toEqual(drain(live.q));
    expect([replay.applied, live.q.applied]).toEqual([3, 3]);
    expect(replay.hash()).toBe(live.q.hash());
  });

  it('enqueue rejects gaps, reordering and invalid commands; live submits continue after replay', () => {
    const q = new CommandQueue({ kinds: KINDS });
    const c = (applyAt: number, cseq: number, cmd: Command = { k: 'poke', agent: 0 }): StampedCommand =>
      ({ applyAt: simTime(applyAt), cseq, cmd });
    expect(code(() => q.enqueue(c(5, 1)))).toBe('state');
    q.enqueue(c(5, 0));
    expect(code(() => q.enqueue(c(4, 1)))).toBe('state');
    expect(code(() => q.enqueue(c(0, 1)))).toBe('state');
    expect(code(() => q.enqueue(c(6, 1, { k: 'nope' })))).toBe('range');
    q.enqueue(c(6, 1));
    expect(code(() => q.submit({ k: 'poke', agent: 1 }, simTime(3)))).toBe('state'); // before the replayed stamps
    expect(q.submit({ k: 'poke', agent: 1 }, simTime(5)).cseq).toBe(2);
    expect(code(() => new CommandLog().append(c(1, 0)))).toBe('no error');
    const log = new CommandLog();
    log.append(c(5, 0));
    expect(code(() => log.append(c(5, 2)))).toBe('state');
    expect(code(() => log.append(c(4, 1)))).toBe('state');
  });

  it('rejects malformed NDJSON with the line number, never throwing', () => {
    const cases: [string, number][] = [
      ['{"applyAt":1,"cmd":{"k":"poke"},"cseq":0}', 1], // missing final newline
      ['not json\n', 1],
      ['[1]\n', 1],
      ['{"applyAt":1,"cmd":{"k":"poke"}}\n', 1],
      ['{"applyAt":1,"cmd":{"k":"poke"},"cseq":0,"x":1}\n', 1],
      ['{"applyAt":0,"cmd":{"k":"poke"},"cseq":0}\n', 1],
      ['{"applyAt":1.5,"cmd":{"k":"poke"},"cseq":0}\n', 1],
      ['{"applyAt":1,"cmd":{"k":"poke"},"cseq":-1}\n', 1],
      ['{"applyAt":1,"cmd":{"k":"nope"},"cseq":0}\n', 1],
      ['{"applyAt":1,"cmd":{"k":"poke"},"cseq":0}\n{"applyAt":2,"cmd":{"k":"poke"},"cseq":2}\n', 2],
      ['{"applyAt":5,"cmd":{"k":"poke"},"cseq":0}\n{"applyAt":2,"cmd":{"k":"poke"},"cseq":1}\n', 2],
      ['{"applyAt":1,"cmd":{"k":"poke"},"cseq":0}\n\n', 2],
    ];
    for (const [text, line] of cases) {
      const r = commandLogFromNdjson(text, KINDS);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.line).toBe(line);
    }
    expect(commandLogFromNdjson(42 as unknown as string, KINDS).ok).toBe(false);
    const empty = commandLogFromNdjson('', KINDS);
    expect(empty.ok && empty.value.size === 0).toBe(true);
    // A log may start mid-run (after a snapshot): the first cseq need not be 0.
    expect(commandLogFromNdjson('{"applyAt":9,"cmd":{"k":"poke"},"cseq":12}\n', KINDS).ok).toBe(true);
  });
});

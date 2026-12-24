/** The `facilities` domain in the real host, on the real district (Phase 1 PR 4). */
import type { EntryResult, FacilitiesPorts } from '@cityscape/facilities';
import { CommandLog, KernelError, MINUTE, simTime } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { clock, createCity, editedCore, loadCore, openMinutes, restoreCity, type CorePack } from './city-support.js';

/** Generous: coverage instrumentation makes the week several times slower. */
const SLOW = 60_000;
const core = loadCore();
/** The world index of a facility, by its name in the pack. */
const place = (id: string, pack: CorePack = core): number => {
  const i = pack.sections.district.facilities.findIndex((f) => f.id === id);
  if (i < 0) throw new Error(`no facility '${id}'`);
  return i;
};
const [cafe, school, office, shop, home] = [place('cafe'), place('school'), place('west-office'), place('general-store'), place('north-house')];

/** Runs `ask` for each entry at its time and returns the answers in order. */
function answers(entries: [number, (f: FacilitiesPorts) => EntryResult][]): EntryResult[] {
  const out: EntryResult[] = [];
  const { sim } = createCity(core, (f) => entries.map(([t, ask]) => [t, () => void out.push(ask(f))]));
  sim.advanceTo(simTime(Math.max(...entries.map(([t]) => t))));
  return out;
}
const enter = (traveller: number, facility: number, activity: string) => (f: FacilitiesPorts): EntryResult => f.request.requestEntry(traveller, facility, activity);

describe('entering a facility', () => {
  it('counts each person in the role of their activity', () => {
    const t = clock(0, 9);
    const { sim, facilities } = createCity(core, (f) => [
      [t, () => {
        expect(enter(0, home, 'sleep')(f)).toBe('admitted');
        expect(enter(1, school, 'study')(f)).toBe('admitted');
        expect(enter(2, school, 'work')(f)).toBe('admitted');
        expect(enter(7, cafe, 'eat')(f)).toBe('admitted');
      }],
      [t + 1, () => {
        f.request.leave(7);
        expect(enter(7, office, 'work')(f)).toBe('admitted');
      }],
    ]);
    sim.advanceTo(simTime(t));
    const { occupancy } = facilities.read;
    expect([occupancy(home, 'resident'), occupancy(school, 'student'), occupancy(school, 'staff'), occupancy(cafe, 'visitor')]).toEqual([1, 1, 1, 1]);
    sim.advanceTo(simTime(t + 1));
    expect([occupancy(cafe, 'visitor'), occupancy(office, 'staff')]).toEqual([0, 1]);
  });

  it('is refused while the place is closed: from closing time on, and until opening time', () => {
    expect(
      answers([
        [clock(0, 7) - 1, enter(0, cafe, 'eat')],
        [clock(0, 7), enter(0, cafe, 'eat')],
        [clock(0, 21) - 1, enter(1, cafe, 'eat')],
        [clock(0, 21), enter(2, cafe, 'eat')],
        [clock(5, 12), enter(2, school, 'study')],
      ]),
    ).toEqual(['closed', 'admitted', 'admitted', 'closed', 'closed']);
  });

  it('is refused when the role is full, while other roles still have room', () => {
    const t = clock(0, 12);
    // The general store has room for 3 staff.
    expect(
      answers([
        ...[0, 1, 2, 3].map((i): [number, (f: FacilitiesPorts) => EntryResult] => [t + i, enter(i, shop, 'work')]),
        [t + 4, enter(3, shop, 'shop')],
        [t + 5, (f) => (f.request.leave(1), enter(4, shop, 'work')(f))],
      ]),
    ).toEqual(['admitted', 'admitted', 'admitted', 'full', 'admitted', 'admitted']);
  });

  it('is refused for an activity the place does not offer, open or not', () => {
    expect(answers([[clock(0, 3), enter(0, cafe, 'sleep')], [clock(0, 12), enter(0, cafe, 'sleep')], [clock(0, 13), enter(0, home, 'toString')]])).toEqual(['notEligible', 'notEligible', 'notEligible']);
  });

  it('throws when the caller is wrong', () => {
    const codes: string[] = [];
    const attempt = (fn: () => unknown): void => {
      try {
        fn();
        codes.push('no error');
      } catch (e) {
        codes.push(e instanceof KernelError ? e.code : String(e));
      }
    };
    const { sim } = createCity(core, (f) => [
      [clock(0, 12), () => {
        attempt(() => f.request.leave(0));
        attempt(() => f.request.requestEntry(0, 999, 'eat'));
        attempt(() => f.request.requestEntry(-1, cafe, 'eat'));
        attempt(() => f.read.isOpen(1.5));
        attempt(() => f.request.requestEntry(0, cafe, 'eat'));
        attempt(() => f.request.requestEntry(0, home, 'sleep'));
        attempt(() => f.request.leave(0));
        attempt(() => f.request.leave(0));
      }],
    ]);
    sim.advanceTo(simTime(clock(0, 12)));
    expect(codes).toEqual(['state', 'range', 'range', 'range', 'no error', 'state', 'no error', 'state']);
  });
});

describe('places for an activity', () => {
  it('are those that offer it to visitors, open or not', () => {
    const { facilities } = createCity(core);
    expect(facilities.read.placesFor('shop')).toEqual(['grocery-a', 'grocery-b', 'general-store'].map((id) => place(id)));
    expect(facilities.read.placesFor('eat')).toEqual([cafe]);
    expect(facilities.read.placesFor('sleep')).toEqual([]);
  });

  it('come from the data alone: a new type needs no code (AR6)', () => {
    const pack = editedCore(({ facilityTypes, district }) => {
      facilityTypes.push({ id: 'bakery', hours: { weekday: ['22:00', '13:00'], weekend: null }, activities: { shop: 'visitor', work: 'staff' }, capacity: { staff: 2, visitor: 6, resident: 0, student: 0 } });
      district.facilities.push({ id: 'corner-bakery', type: 'bakery', footprint: [[400, 210], [410, 210], [410, 220]], entrances: ['main-3'] });
    });
    const bakery = place('corner-bakery', pack);
    let answer: EntryResult | undefined;
    const { sim, facilities } = createCity(pack, (f) => [[clock(1, 5), () => (answer = f.request.requestEntry(0, bakery, 'shop'))]]);
    sim.advanceTo(simTime(clock(1, 5)));
    expect(facilities.read.placesFor('shop')).toContain(bakery);
    expect(answer).toBe('admitted');
  });
});

describe('closing with people inside', () => {
  /** Three people in the café from noon; at `t`, somebody else tries to get in before the three have left. */
  const lunch = (t: number, log: unknown[]) => (f: FacilitiesPorts): [number, () => void][] => [
    [clock(0, 12), () => [0, 1, 2].forEach((i) => f.request.requestEntry(i, cafe, i === 0 ? 'work' : 'eat'))],
    [t, () => log.push(f.request.requestEntry(3, cafe, 'eat'), f.read.occupancy(cafe, 'visitor'))],
  ];
  const cafeOnly = (closed: [number, number][]): number[] => closed.filter(([, f]) => f === cafe).map(([t]) => t);

  it('by its hours: one message, and the place is empty in the same instant', () => {
    const log: unknown[] = [];
    const t = clock(0, 21);
    const { sim, facilities, closed } = createCity(core, lunch(t, log));
    sim.advanceTo(simTime(t));
    expect(log).toEqual(['closed', 2]);
    expect(cafeOnly(closed)).toEqual([t]);
    expect([facilities.read.occupancy(cafe, 'visitor'), facilities.read.occupancy(cafe, 'staff')]).toEqual([0, 0]);
  });

  it('by command: the same, and it stays closed until its next opening', () => {
    const log: unknown[] = [];
    const t = clock(0, 15);
    const { sim, facilities, closed } = createCity(core, lunch(t, log));
    sim.advanceTo(simTime(t - 1));
    sim.submit({ k: 'setFacilityOpen', facility: cafe, open: false });
    sim.advanceTo(simTime(t));
    expect(log).toEqual(['closed', 2]);
    expect([facilities.read.occupancy(cafe, 'visitor'), facilities.read.occupancy(cafe, 'staff')]).toEqual([0, 0]);
    // Closing it again, and its closing time at 21:00, change nothing and send nothing.
    sim.submit({ k: 'setFacilityOpen', facility: cafe, open: false });
    sim.advanceTo(simTime(clock(1, 7) - 1));
    expect(cafeOnly(closed)).toEqual([t]);
    expect(facilities.read.isOpen(cafe)).toBe(false);
    sim.advanceTo(simTime(clock(1, 7)));
    expect(facilities.read.isOpen(cafe)).toBe(true);
  });
});

describe('setFacilityOpen', () => {
  it('opens a place until its next closing time', () => {
    const { sim, facilities, closed } = createCity(core);
    sim.advanceTo(simTime(clock(0, 3)));
    sim.submit({ k: 'setFacilityOpen', facility: cafe, open: true });
    sim.advanceTo(simTime(clock(0, 21) - 1));
    expect(facilities.read.isOpen(cafe)).toBe(true);
    expect(closed.filter(([, f]) => f === cafe)).toEqual([]);
    sim.advanceTo(simTime(clock(0, 21)));
    expect(facilities.read.isOpen(cafe)).toBe(false);
  });

  it('is ignored for a home, an unknown facility and a malformed command', () => {
    const { sim, facilities, closed } = createCity(core);
    sim.advanceTo(simTime(clock(0, 12)));
    for (const bad of [{ facility: home, open: false }, { facility: 999, open: false }, { facility: 'cafe', open: false }, { facility: cafe, open: 0 }, { facility: cafe }]) sim.submit({ k: 'setFacilityOpen', ...bad });
    sim.advanceTo(simTime(clock(0, 12, 1)));
    expect(closed).toEqual([]);
    expect([facilities.read.isOpen(home), facilities.read.isOpen(cafe)]).toEqual([true, true]);
  });

  it('is replayed from the command log', () => {
    const until = simTime(clock(1, 8));
    const live = createCity(core);
    for (const [t, open] of [[clock(0, 15), false], [clock(0, 23), true]] as const) {
      live.sim.advanceTo(simTime(t));
      live.sim.submit({ k: 'setFacilityOpen', facility: cafe, open });
    }
    live.sim.advanceTo(until);
    const log = new CommandLog();
    for (const c of live.sim.commandLog.entries()) log.append(c);
    const replay = createCity(core, () => [], { replay: log });
    replay.sim.advanceTo(until);
    expect(replay.minutes).toEqual(live.minutes);
    expect(replay.closed).toEqual(live.closed);
    const untouched = createCity(core);
    untouched.sim.advanceTo(until);
    expect(untouched.minutes).not.toEqual(live.minutes);
  });
});

describe('the district', () => {
  it('opens and closes every facility by its hours for 7 days', () => {
    const { facilityTypes, district } = core.sections;
    const expected = district.facilities.map((f) => openMinutes(facilityTypes.find((t) => t.id === f.type)!.hours));
    const { sim, facilities } = createCity(core);
    const wrong: string[] = [];
    for (let m = 0; m < 7 * 24 * 60; m++) {
      sim.advanceTo(simTime(m * MINUTE));
      expected.forEach((open, f) => {
        if (facilities.read.isOpen(f) !== open[m]) wrong.push(`${district.facilities[f]!.id} at minute ${m}`);
      });
    }
    expect(wrong).toEqual([]);
  }, SLOW);

  it('continues after a save and load exactly like an uninterrupted run, with people inside', async () => {
    const steps = (f: FacilitiesPorts): [number, () => void][] => [
      [clock(0, 9), () => [0, 1, 2, 3].forEach((i) => f.request.requestEntry(i, [home, school, cafe, office][i]!, ['sleep', 'study', 'eat', 'work'][i]!))],
      [clock(0, 13), () => f.request.leave(0)],
      [clock(0, 14), () => f.request.requestEntry(0, shop, 'shop')],
    ];
    const until = simTime(clock(1, 8));
    const whole = createCity(core, steps);
    whole.sim.advanceTo(until);
    const first = createCity(core, steps);
    first.sim.advanceTo(simTime(clock(0, 12) + 1234));
    const rest = await restoreCity(await first.sim.save(), core, steps);
    expect(rest.facilities.read.occupancy(school, 'student')).toBe(1);
    rest.sim.advanceTo(until);
    expect(rest.minutes).toEqual(whole.minutes.slice(-rest.minutes.length));
    expect(rest.minutes).toHaveLength(20 * 60);
    expect(rest.sim.world!.computeHash()).toBe(rest.sim.world!.hash);
  });
});

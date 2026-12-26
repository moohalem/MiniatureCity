import { describe, expect, it } from 'vitest';
import { simTime, type CommandReply } from '@cityscape/sim-host';
import { ClockView, formatClock, formatSpeed, SHELL_SPEEDS, type ButtonElement, type ShellClient, type ShellSpeed, type TextElement } from '../src/clock-view.js';

class Text implements TextElement {
  textContent: string | null = null;
  readonly dataset: Record<string, string | undefined> = {};
}

class Button implements ButtonElement {
  disabled = false;
  readonly attrs: Record<string, string> = {};
  #click: (() => void) | undefined;
  setAttribute(name: string, value: string): void {
    this.attrs[name] = value;
  }
  addEventListener(_type: 'click', listener: () => void): void {
    this.#click = listener;
  }
  click(): void {
    this.#click?.();
  }
}

function view(wall?: () => number) {
  const el = {
    clock: new Text(),
    requested: new Text(),
    achieved: new Text(),
    lowest: new Text(),
    status: new Text(),
    pause: new Button(),
    speeds: Object.fromEntries(SHELL_SPEEDS.map((s) => [s, new Button()])) as Record<ShellSpeed, Button>,
  };
  return { el, view: new ClockView(el, wall) };
}

/** A fake client that answers time control like the worker does. */
function fakeClient(o: { refuse?: boolean; reject?: boolean } = {}) {
  const sent: unknown[] = [];
  let speed = 5;
  let paused = false;
  const client: ShellClient = {
    command(c) {
      sent.push(c);
      if (o.reject === true) return Promise.reject(new Error('worker gone'));
      if (o.refuse === true) return Promise.resolve<CommandReply>({ ok: false, error: { code: 'busy', path: '$', message: 'busy' } });
      if (c.k === 'setSpeed') speed = c.speed;
      if (c.k === 'pause') paused = true;
      if (c.k === 'resume') paused = false;
      return Promise.resolve<CommandReply>({ ok: true, outcome: { k: 'time-control', speed, paused } });
    },
  };
  return { client, sent };
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('formatting', () => {
  it('formats the game clock and speeds', () => {
    expect(formatClock(0)).toBe('Day 1 · 00:00:00');
    expect(formatClock(86_400_000 + 3_723_999)).toBe('Day 2 · 01:02:03');
    expect(formatSpeed(0)).toBe('0×');
    expect(formatSpeed(Number.NaN)).toBe('0×');
    expect(formatSpeed(0.999)).toBe('1.00×');
    expect(formatSpeed(49.97)).toBe('50.0×');
    expect(formatSpeed(600.4)).toBe('600×');
  });
});

describe('ClockView', () => {
  it('writes the achieved speed slowly enough to read it, and keeps the lowest one', async () => {
    let wall = 0;
    const { el, view: v } = view(() => wall);
    const { client } = fakeClient();
    v.bind(client);
    v.ready(5, false);
    const frame = (at: number, now: number, speed: number): void => {
      wall = at;
      v.frame({ now: simTime(now), speed, schema: 1, seq: 0, attentionVersion: 0 });
    };
    frame(100, 0, 0.5);
    frame(400, 0, 3);
    expect([el.achieved.textContent, el.achieved.dataset['speed'], el.lowest.textContent]).toEqual(['0.50×', '3', null]);
    // From two seconds after the start.
    frame(2100, 60_000, 4.8);
    frame(2200, 120_000, 4.1);
    frame(3000, 180_000, 5);
    expect([el.achieved.textContent, el.lowest.textContent]).toEqual(['5.00×', '4.10× (Day 1 · 00:02:00)']);

    // A pause is not slow, and does not change it.
    el.pause.click();
    await settle();
    frame(9000, 180_000, 0);
    expect([el.achieved.textContent, el.lowest.textContent]).toEqual(['0×', '4.10× (Day 1 · 00:02:00)']);
    // Another speed begins again.
    el.speeds[600].click();
    await settle();
    expect(el.lowest.textContent).toBe('–');
    frame(10_900, 240_000, 80);
    expect(el.lowest.textContent).toBe('–');
    frame(11_000, 300_000, 590);
    expect(el.lowest.textContent).toBe('590× (Day 1 · 00:05:00)');
  });

  it('starts disabled, enables on ready and shows frames', () => {
    const { el, view: v } = view();
    expect(el.pause.disabled).toBe(true);
    expect(el.status.textContent).toBe('starting…');
    v.ready(5, false);
    expect(SHELL_SPEEDS.map((s) => el.speeds[s].disabled)).toEqual(SHELL_SPEEDS.map(() => false));
    expect(el.requested.textContent).toBe('5×');
    expect(el.speeds[5].attrs['aria-pressed']).toBe('true');
    expect(el.status.dataset['state']).toBe('running');
    v.frame({ schema: 1, seq: 0, now: simTime(61_000), speed: Math.fround(4.98), attentionVersion: 0 });
    expect(el.clock.textContent).toBe('Day 1 · 00:01:01');
    expect(el.clock.dataset['now']).toBe('61000');
    expect(el.achieved.textContent).toBe('4.98×');
  });

  it('sends pause, setSpeed and resume, and shows the requested state', async () => {
    const { el, view: v } = view();
    const { client, sent } = fakeClient();
    v.bind(client);
    v.ready(5, false);
    el.pause.click();
    await settle();
    expect(el.requested.textContent).toBe('paused (5×)');
    expect(el.pause.attrs['aria-pressed']).toBe('true');
    expect(el.status.textContent).toBe('paused');
    el.speeds[600].click(); // from pause: set speed, then resume
    await settle();
    expect(sent).toEqual([{ k: 'pause' }, { k: 'setSpeed', speed: 600 }, { k: 'resume' }]);
    expect(el.requested.textContent).toBe('600×');
    expect(el.requested.dataset['paused']).toBe('false');
    el.speeds[600].click(); // already at 600 and running: nothing to send
    await settle();
    expect(sent).toHaveLength(3);
    el.pause.click();
    await settle();
    el.speeds[600].click(); // same speed while paused: only resume
    await settle();
    expect(sent.slice(3)).toEqual([{ k: 'pause' }, { k: 'resume' }]);
  });

  it('shows refusals, failed sends and fatal errors', async () => {
    const refused = view();
    refused.view.bind(fakeClient({ refuse: true }).client);
    refused.view.ready(5, true);
    refused.el.speeds[1].click();
    await settle();
    expect(refused.el.status.textContent).toBe('command refused: busy');
    expect(refused.el.status.dataset['state']).toBe('notice');

    const rejected = view();
    rejected.view.bind(fakeClient({ reject: true }).client);
    rejected.view.ready(5, false);
    rejected.el.pause.click();
    await settle();
    expect(rejected.el.status.textContent).toBe('command failed: worker gone');

    const { el, view: v } = view();
    v.error({ source: 'channel', fatal: false, message: 'ignored' });
    expect(el.status.textContent).toBe('starting…');
    v.error({ source: 'worker', fatal: true, message: 'simulation stopped: boom' });
    v.ready(5, false); // too late: stays stopped
    expect(el.status.textContent).toBe('stopped: simulation stopped: boom');
    expect(el.status.dataset['state']).toBe('failed');
    expect(el.pause.disabled).toBe(true);
  });
});

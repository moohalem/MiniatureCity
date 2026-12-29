import { describe, expect, it } from 'vitest';
import type { CameraState, Vector } from '../src/camera.js';
import { boxFor, inRain, lightAt, type Light } from '../src/light.js';

describe('lightAt', () => {
  it('has the sun in the south at noon, and the moon and the lamps at midnight', () => {
    const [noon, midnight] = [lightAt(12), lightAt(0)];
    expect(noon.sun.y).toBeLessThan(0);
    expect(noon.sun.x).toBeCloseTo(0);
    expect([noon.lamps, noon.stars, midnight.lamps, midnight.stars]).toEqual([0, 0, 1, 1]);
    expect(noon.from).toEqual(noon.sun);
    // The light always comes from above.
    for (let hour = 0; hour < 24; hour += 0.25) expect(lightAt(hour).from.up).toBeGreaterThan(-1e-9);
    expect(lightAt(7).sun.x).toBeGreaterThan(0);
    expect(lightAt(17).sun.x).toBeLessThan(0);
    expect(Math.max(...midnight.colour)).toBeLessThan(0.4);
  });

  it('is grey and weaker in the rain, with shadows in the same direction, and with lamps by day', () => {
    for (const hour of [0, 8, 12, 18.5]) {
      const [dry, half, wet] = [0, 0.5, 1].map((rain) => inRain(lightAt(hour), rain)) as [Light, Light, Light];
      expect(dry).toEqual(lightAt(hour));
      expect(wet.from).toEqual(dry.from);
      expect(wet.colour[0]).toBeLessThanOrEqual(dry.colour[0] * 0.3);
      expect(wet.lamps).toBeGreaterThan(0.3);
      const colours = ({ zenith }: Light): number => Math.max(...zenith) - Math.min(...zenith);
      expect(colours(wet)).toBeLessThan(colours(dry) / 2);
      expect([half.lamps >= dry.lamps, half.lamps <= wet.lamps]).toEqual([true, true]);
    }
  });

  it('has no shadows on a rainy night, but nearly as much light', () => {
    for (const hour of [0, 3, 21]) {
      const [dry, half, wet] = [0, 0.5, 1].map((rain) => inRain(lightAt(hour), rain)) as [Light, Light, Light];
      expect(wet.colour).toEqual([0, 0, 0]);
      expect(half.colour[2]).toBeCloseTo(dry.colour[2] / 2);
      expect(wet.above[2]).toBeGreaterThan(dry.above[2]);
    }
    expect(inRain(lightAt(12), 1).colour[0]).toBeGreaterThan(0.2);
  });

  it('changes slowly, also at midnight', () => {
    const numbers = (hour: number): number[] => {
      const { from, colour, zenith, horizon, above, below, lamps } = lightAt(hour);
      // When the sun or the moon goes down, its light is gone before the other one comes.
      return [...colour.flatMap((c) => [c * from.x, c * from.y, c * from.up]), ...colour, ...zenith, ...horizon, ...above, ...below, lamps];
    };
    for (let hour = 0; hour < 24; hour += 0.05) {
      const [before, after] = [numbers(hour), numbers((hour + 0.05) % 24)];
      before.forEach((v, i) => expect(Math.abs(v - after[i]!)).toBeLessThan(0.15));
    }
  });
});

describe('the box with shadows', () => {
  const camera: CameraState = { x: 512.3, y: 771.9, distance: 120, yaw: 0.4, pitch: 0.5 };
  const { from } = lightAt(10);
  const [PIXELS, LARGEST] = [4096, 1500];
  const dot = (a: Vector, b: Vector): number => a.x * b.x + a.y * b.y + a.up * b.up;

  it('moves in whole pixels, so that shadows are calm when the camera moves', () => {
    const start = boxFor(camera, from, PIXELS, LARGEST);
    const flat = Math.hypot(from.x, from.y);
    const right: Vector = { x: -from.y / flat, y: from.x / flat, up: 0 };
    let same = 0;
    for (let k = 1; k <= 200; k++) {
      const next = boxFor({ ...camera, x: camera.x + k * 0.07, y: camera.y - k * 0.03, yaw: camera.yaw + k * 1e-4 }, from, PIXELS, LARGEST);
      expect(next.half).toBe(start.half);
      const moved = { x: next.middle.x - start.middle.x, y: next.middle.y - start.middle.y, up: next.middle.up - start.middle.up };
      const pixels = dot(moved, right) / ((2 * start.half) / PIXELS);
      expect(Math.abs(pixels - Math.round(pixels))).toBeLessThan(1e-6);
      if (pixels === 0 && moved.up === 0) same++;
    }
    // Most small steps of the camera need no new picture of the shadows at all.
    expect(same).toBeGreaterThan(20);
  });

  it('has few sizes, is fine close up, and is large enough for the whole city', () => {
    const halves = Array.from({ length: 400 }, (_, i) => boxFor({ ...camera, distance: 20 + i * 8 }, from, PIXELS, LARGEST).half);
    expect(new Set(halves).size).toBeLessThan(18);
    expect((2 * halves[0]!) / PIXELS).toBeLessThan(0.05);
    expect(halves.at(-1)).toBeGreaterThan(LARGEST);
    // What the camera looks at is always well inside, also from straight above, as for the lamps.
    for (const light of [from, { x: 0, y: 0, up: 1 }]) {
      const { half, middle } = boxFor(camera, light, PIXELS, LARGEST);
      const away = { x: camera.x - middle.x, y: camera.y - middle.y, up: -middle.up };
      expect(Math.sqrt(dot(away, away) - dot(away, light) ** 2)).toBeLessThan(half * 0.5);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { between, drag, eyeOf, groundAt, keepInside, rayThrough, turn, VIEW_ANGLE, wholeCity, zoom, type CameraState } from '../src/camera.js';

const bounds = { west: 0, east: 2000, south: -100, north: 1900 };
const start = wholeCity(bounds, 1.6);

/** Where a point of the ground is in the picture, from -1 to 1. */
function seen(state: CameraState, aspect: number, x: number, y: number): readonly [number, number] {
  const eye = eyeOf(state);
  const [dx, dy, up] = [x - eye.x, y - eye.y, -eye.up];
  const { sin, cos, tan } = Math;
  const flat = -dx * sin(state.yaw) + dy * cos(state.yaw);
  const depth = flat * cos(state.pitch) - up * sin(state.pitch);
  return [(dx * cos(state.yaw) + dy * sin(state.yaw)) / (depth * tan(VIEW_ANGLE / 2) * aspect), (flat * sin(state.pitch) + up * cos(state.pitch)) / (depth * tan(VIEW_ANGLE / 2))];
}

it.each([0.5, 1.6, 3])('`wholeCity` has the whole city in the picture, and it fills a good part of it (aspect %f)', (aspect) => {
  const corners = [[0, -100], [2000, -100], [2000, 1900], [0, 1900]].map(([x, y]) => seen(wholeCity(bounds, aspect), aspect, x!, y!));
  const largest = Math.max(...corners.flat().map(Math.abs));
  expect(largest).toBeLessThan(1);
  expect(largest).toBeGreaterThan(0.7);
});

describe('the camera', () => {
  it('looks to the north from the south, and turns around the city', () => {
    const state = { x: 10, y: 20, distance: 100, yaw: 0, pitch: Math.PI / 6 };
    const eye = eyeOf(state);
    expect([eye.x, eye.y, eye.up].map((v) => Math.round(v))).toEqual([10, -67, 50]);
    // The middle of the picture is the point on the ground, from everywhere.
    for (const yaw of [0, 1, 4]) {
      const turned = turn(state, yaw);
      const middle = groundAt(eyeOf(turned), rayThrough(turned, 1.5, 0, 0))!;
      expect(middle.x).toBeCloseTo(10);
      expect(middle.y).toBeCloseTo(20);
      const side = groundAt(eyeOf(turned), rayThrough(turned, 1.5, 0.5, -0.5))!;
      const [right, above] = seen(turned, 1.5, side.x, side.y);
      expect(right).toBeCloseTo(0.5);
      expect(above).toBeCloseTo(-0.5);
    }
    expect(groundAt(eye, rayThrough({ ...state, pitch: 0.1 }, 1.5, 0, 1))).toBeUndefined();
  });

  it('never goes below the ground, away from the city or out of sight, whatever a hand does', () => {
    let state = start;
    for (let i = 0; i < 2000; i++) {
      // Wild, and always the same.
      const [a, b] = [Math.sin(i * 12.9), Math.sin(i * 78.2)];
      state = keepInside([drag(state, a, b), zoom(state, Math.exp(2 * a), { x: 9000 * b, y: 0 }), turn(state, a, b)][i % 3]!, bounds, 1.6);
      const eye = eyeOf(state);
      expect(eye.up).toBeGreaterThan(2);
      expect(state.x >= 0 && state.x <= 2000 && state.y >= -100 && state.y <= 1900).toBe(true);
      expect(state.distance).toBeLessThanOrEqual(start.distance * 1.3);
    }
  });

  it('keeps what is under a finger while it moves, and what is under the pointer while it zooms', () => {
    const state = { ...start, distance: 300, yaw: 0.7, pitch: 1.5 };
    // From straight above, 10% of the height of the picture is 20% of what goes from -1 to 1.
    const [right, above] = seen(drag(state, 0.1, 0.1), 1, state.x, state.y);
    expect(right).toBeCloseTo(0.2, 2);
    expect(above).toBeCloseTo(-0.2, 1);
    const at = groundAt(eyeOf(state), rayThrough(state, 1, 0.6, 0.4))!;
    const near = zoom(state, 0.5, at);
    expect(near.distance).toBe(150);
    const after = seen(near, 1, at.x, at.y);
    expect(after[0]).toBeCloseTo(0.6);
    expect(after[1]).toBeCloseTo(0.4);
  });

  it('arrives where it goes', () => {
    const goal = { x: 5, y: 5, distance: 50, yaw: 3, pitch: 1 };
    expect(between(start, goal, 0.5).distance).toBe((start.distance + 50) / 2);
    let [state, steps] = [start, 0];
    while (state !== goal && steps < 100) [state, steps] = [between(state, goal, 0.2), steps + 1];
    expect(steps).toBeLessThan(60);
  });
});

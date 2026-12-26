import { PerspectiveCamera, Vector3 } from 'three';
import { expect, it } from 'vitest';
import type { CameraState } from '../src/camera.js';
import { chance } from '../src/geometry.js';
import { aim, near, wideSight } from '../src/sight.js';

it('has everything in the wide sight that a camera sees which is still near', () => {
  let n = 0;
  const between = (a: number, b: number): number => a + chance(n++) * (b - a);
  let [seen, missing] = [0, 0];
  for (let i = 0; i < 3000; i++) {
    const [aspect, distance] = [between(0.6, 2.4), 20 * Math.exp(between(0, 5))];
    const at: CameraState = { x: 0, y: 0, distance, yaw: between(0, 6), pitch: between(0.12, 1.5) };
    const step = (): number => between(-0.03, 0.03) * distance;
    const next = { x: step(), y: step(), distance: distance + step(), yaw: at.yaw + between(-0.05, 0.05), pitch: at.pitch + between(-0.05, 0.05) };
    if (!near(at, next)) continue;
    const [camera, sight] = [new PerspectiveCamera(), wideSight(at, aspect)];
    aim(camera, next, aspect);
    for (let k = 0; k < 20; k++) {
      // Most of them at the edges of the picture, and where a city can be.
      const [right, up] = [between(-1.5, 1.5), between(-1.5, 1.5)].map((v) => Math.min(1, Math.max(-1, v))) as [number, number];
      const point = new Vector3(right, up, between(-1, 1)).unproject(camera);
      if (point.y < 0 || point.y > 100 || Math.hypot(point.x, point.z) > 3000) continue;
      seen++;
      if (!sight.containsPoint(point)) missing++;
    }
  }
  expect(seen).toBeGreaterThan(3000);
  expect(missing).toBe(0);
});

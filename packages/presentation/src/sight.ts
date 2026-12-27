/** What a camera sees. The things in sight are chosen for a little more than that, so that they need not be chosen again for every picture. */
import { Frustum, Matrix4, PerspectiveCamera, type Camera } from 'three';
import { eyeOf, VIEW_ANGLE, type CameraState } from './camera.js';

/** Each choice sends all things to the graphics chip, and that picture can come late. So it is rare, and the sight is wide enough for it. They are chosen again when the camera has moved by this part of its distance, or turned by this angle. */
const [MOVED, TURNED] = [0.12, 0.12];

/** Puts a camera where a state says. */
export function aim(camera: PerspectiveCamera, at: CameraState, aspect: number): void {
  const eye = eyeOf(at);
  camera.fov = (VIEW_ANGLE * 180) / Math.PI;
  camera.aspect = aspect;
  camera.near = Math.max(0.5, at.distance * 0.02);
  camera.far = at.distance + 10_000;
  camera.position.set(eye.x, eye.up, -eye.y);
  camera.lookAt(at.x, 0, -at.y);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

/** So high is the water in a puddle, between the road and the pavement, in metres. */
const WATER = 0.08;

/** Puts a camera below the street that sees what the water in it shows to the other one. */
export function mirrored(camera: PerspectiveCamera, at: CameraState, aspect: number): void {
  aim(camera, at, aspect);
  camera.position.y = 2 * WATER - camera.position.y;
  camera.lookAt(at.x, 2 * WATER, -at.y);
  camera.updateMatrixWorld();
}

/** The planes around everything that a camera sees. */
export const sightOf = (camera: Camera): Frustum => new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));

/** Everything that the camera sees from here, and from everywhere that is still `near`. */
export function wideSight(at: CameraState, aspect: number): Frustum {
  const camera = new PerspectiveCamera();
  aim(camera, at, aspect);
  camera.fov += 20;
  camera.aspect = aspect + 0.25;
  camera.near = 0.1;
  camera.translateZ(at.distance * 0.35);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return sightOf(camera);
}

export const near = (a: CameraState, b: CameraState): boolean => Math.hypot(a.x - b.x, a.y - b.y, a.distance - b.distance) < MOVED * Math.min(a.distance, b.distance) && Math.abs(a.yaw - b.yaw) + Math.abs(a.pitch - b.pitch) < TURNED;

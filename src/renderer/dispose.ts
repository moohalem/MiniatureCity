import * as THREE from 'three';

/**
 * Release the GPU buffers of every InstancedMesh under a group. Geometries and
 * materials are disposed by their owners; the per-instance matrix and colour
 * buffers are only freed by `InstancedMesh.dispose()`.
 */
export function disposeInstances(group: THREE.Object3D): void {
  group.traverse((o) => {
    if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
  });
}

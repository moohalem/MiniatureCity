// Instanced vehicle rear tail/brake wash and active emergency ground spill.
attribute vec4 iSpill; // rgb = linear colour * intensity, w = kind (0 = rear brake wash, 1 = emergency radial spill)
varying vec2 vUv;
varying vec4 vSpill;
varying float vFogDepth;

void main() {
  vUv = uv;
  vSpill = iSpill;
  vec4 p = vec4(position, 1.0);
#ifdef USE_INSTANCING
  p = instanceMatrix * p;
#endif
  vec4 mv = modelViewMatrix * p;
  vFogDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}

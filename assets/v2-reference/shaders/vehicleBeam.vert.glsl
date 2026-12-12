// Instanced dual-headlight beam quad on the road (+x local = forward, ±z = across).
attribute vec4 iBeam; // x: intensity, y: lampSepNorm (0.1..0.45), z: unused, w: unused
varying vec2 vUv;
varying vec3 vColor;
varying float vIntensity;
varying float vSep;
varying float vFogDepth;

void main() {
  vUv = uv;
  vIntensity = iBeam.x;
  vSep = iBeam.y;
#ifdef USE_INSTANCING_COLOR
  vColor = instanceColor;
#else
  vColor = vec3(1.0, 0.94, 0.80);
#endif
  vec4 p = vec4(position, 1.0);
#ifdef USE_INSTANCING
  p = instanceMatrix * p;
#endif
  vec4 mv = modelViewMatrix * p;
  vFogDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}

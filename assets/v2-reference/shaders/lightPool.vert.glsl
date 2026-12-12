attribute float aBackFade;
varying vec2 vUv;
varying float vFogDepth;
varying float vLampSeed;
varying float vBackFade;

void main() {
  vUv = uv;
  vBackFade = aBackFade;
  vec4 p = vec4(position, 1.0);
#ifdef USE_INSTANCING
  p = instanceMatrix * p;
  vLampSeed = fract(sin(float(gl_InstanceID) * 12.9898) * 43758.5453);
#else
  vLampSeed = 0.5;
#endif
  vec4 mv = modelViewMatrix * p;
  vFogDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}

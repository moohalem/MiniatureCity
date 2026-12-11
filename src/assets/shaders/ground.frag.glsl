// Shared declarations for the ground/road surface shader (asphalt, sidewalks, grass, ponds).
uniform float uTime;
uniform float uWet;
uniform float uPuddle;
uniform float uRain;
uniform float uRipples;
uniform float uPuddleSeed;
uniform float uPuddleQuality;
uniform float uRippleQuality;
uniform float uRippleEnergy;
uniform float uFogDensity;
uniform vec4 uRoadGrid;
// Phase 7C bounded y = 0 planar reflection uniforms
uniform sampler2D uPlanarRefl;
uniform mat4 uReflMatrix;
uniform vec2 uReflTexelSize;
uniform float uReflStrength;
uniform float uReflTaps;
varying vec3 vMat;
varying vec3 vCityPos;
varying vec3 vCityNormal;

float cityHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float cityNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = cityHash(i);
  float b = cityHash(i + vec2(1.0, 0.0));
  float c = cityHash(i + vec2(0.0, 1.0));
  float d = cityHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

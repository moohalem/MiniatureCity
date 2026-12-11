// Shared declarations for the city surface shader (injected into MeshStandardMaterial).
uniform float uNight;
uniform float uLit;
uniform float uTime;
// Weather: surface wetness, puddle spread, rain intensity, ripples on/off,
// and the road grid (origin x, origin z, pitch, half road width).
uniform float uWet;
uniform float uPuddle;
uniform float uRain;
uniform float uRipples;
uniform float uWinQuality;
uniform float uFogDensity;
uniform vec4 uRoadGrid;
varying vec3 vMat;
varying vec4 vFacade;
varying vec2 vFaceUv;
varying vec2 vFace;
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

// Anti-aliased "x inside [lo, hi]" mask; w is the filter width from fwidth().
float cityBand(float lo, float hi, float x, float w) {
  w = max(w, 1e-4);
  return smoothstep(lo - w, lo + w, x) * (1.0 - smoothstep(hi - w, hi + w, x));
}

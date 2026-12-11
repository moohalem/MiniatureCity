// Soft warm pool of street-lamp light on the ground, progressively activated
// at dusk/night, with per-lamp warmth variation and natural fog attenuation.
uniform float uLampLevel;
uniform float uLampScale;
uniform vec3 uColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uFogDensity;
uniform float uRain;
varying vec2 vUv;
varying float vFogDepth;
varying float vLampSeed;

void main() {
  float d = length(vUv - 0.5) * 2.0;
  // Two-layer falloff: warm bright centre under the luminaire + broad soft skirt.
  float core = pow(max(1.0 - d * 1.45, 0.0), 2.0) * 0.45;
  float skirt = pow(max(1.0 - d, 0.0), 2.2) * 0.72;
  float a = core + skirt;

  // Deterministic subtle warm sodium / warm-LED tint per street lamp.
  vec3 tint = mix(vec3(1.0, 0.90, 0.76), vec3(1.0, 1.04, 1.12), vLampSeed);

  // Atmospheric distance fog softens distant street pools naturally.
  float fogSpan = max(uFogFar - uFogNear, 1.0);
  float fogFactor = clamp((vFogDepth - uFogNear) / fogSpan, 0.0, 1.0);
  float visAtten = (1.0 - fogFactor * 0.88) * (1.0 - 0.22 * uFogDensity);

  float rainSheen = 1.0 + 0.14 * uRain;
  float strength = a * uLampLevel * uLampScale * visAtten * rainSheen * 0.36;
  gl_FragColor = vec4(uColor * tint * strength, 1.0);
}

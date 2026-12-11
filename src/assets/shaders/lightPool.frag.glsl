// Soft, ground-conformed street-lamp illumination pool (road at y = 0.016 m,
// sidewalk at y = curb + 0.012 m, stopping cleanly clear of building walls).
// Harmonizes with the atmospheric beam above and planar reflections on wet roads.
uniform float uLampLevel;
uniform float uLampScale;
uniform vec3 uColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uFogDensity;
uniform float uRain;
uniform float uWet;
varying vec2 vUv;
varying float vFogDepth;
varying float vLampSeed;
varying float vBackFade;

void main() {
  float d = length(vUv - 0.5) * 2.0;
  // Soft two-layer radial falloff: grounded warm centre where the beam meets the road
  // plus a smooth broad skirt with zero hard circular edge.
  float core = exp(-d * d * 5.2) * 0.42;
  float skirt = pow(max(1.0 - d, 0.0), 2.35) * 0.68;
  float edgeMask = smoothstep(1.0, 0.82, d);
  float a = (core + skirt) * edgeMask * vBackFade;

  // Deterministic warm sodium / warm-LED tint matching lampHead and lampBeam.
  vec3 tint = mix(vec3(1.0, 0.90, 0.76), vec3(1.0, 1.04, 1.12), vLampSeed);

  // Atmospheric distance fog softens distant street pools naturally.
  float fogSpan = max(uFogFar - uFogNear, 1.0);
  float fogFactor = clamp((vFogDepth - uFogNear) / fogSpan, 0.0, 1.0);
  float visAtten = (1.0 - fogFactor * 0.88) * (1.0 - 0.18 * uFogDensity);

  // Wet asphalt absorbs slightly more diffuse light while letting planar reflections shine;
  // dry asphalt and damp streets retain a warm, legible localized pool.
  float surfaceResp = mix(1.06, 0.88, uWet) * (1.0 + 0.08 * uRain);
  float strength = a * uLampLevel * uLampScale * visAtten * surfaceResp * 0.42;
  gl_FragColor = vec4(uColor * tint * strength, 1.0);
}

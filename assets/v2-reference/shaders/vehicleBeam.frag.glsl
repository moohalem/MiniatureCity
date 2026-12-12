// Dual-headlight forward road illumination with soft fan spread, twin-lamp
// overlap, smooth longitudinal falloff, fog scatter, and distance fog fade.
// PlaneGeometry rotated -PI/2 around X maps: uv.x = 0 (bumper) -> 1 (far tip),
// uv.y = 0 (left edge) -> 1 (right edge).
uniform float uLightLevel;
uniform float uFogNear;
uniform float uFogFar;
uniform float uFogDensity;
uniform float uRain;
uniform float uTier; // 0 = reduced, 1 = standard, 2 = full
varying vec2 vUv;
varying vec3 vColor;
varying float vIntensity;
varying float vSep;
varying float vFogDepth;

void main() {
  float fwd = clamp(vUv.x, 0.0, 1.0);
  float lat = (vUv.y - 0.5) * 2.0; // -1 .. +1 across beam width

  // Soft longitudinal envelope: smooth fade-in at bumper, smooth exponential decay ahead.
  float nearFade = smoothstep(0.0, 0.09, fwd);
  float farFade = pow(max(1.0 - fwd, 0.0), 1.75 + 0.35 * uFogDensity);

  // Beam widens softly with forward distance and widens further in fog scatter.
  float spread = 0.22 + fwd * (0.64 + 0.16 * uFogDensity);

  float shape;
  if (uTier < 0.5) {
    // Low preset: single soft forward fan.
    float w = abs(lat) / spread;
    shape = exp(-w * w * 2.4);
  } else {
    // Medium/High/Ultra: dual left/right headlamp cones merging naturally ahead.
    float sep = vSep * (1.0 - 0.35 * fwd);
    float dL = (lat + sep) / (spread * 0.72);
    float dR = (lat - sep) / (spread * 0.72);
    float beamL = exp(-dL * dL * 2.6);
    float beamR = exp(-dR * dR * 2.6);
    float core = clamp((beamL + beamR) * 0.78, 0.0, 1.15);
    // Subtle near-lens glare hotspot on Full tier (High/Ultra).
    float hot = uTier > 1.5 ? exp(-fwd * 8.5) * (exp(-dL * dL * 5.0) + exp(-dR * dR * 5.0)) * 0.24 : 0.0;
    shape = core + hot;
  }

  // Soft edge mask so quad borders are never visible.
  float edge = smoothstep(1.0, 0.74, abs(lat)) * smoothstep(1.0, 0.85, fwd);

  // Atmospheric distance fog attenuation.
  float fogSpan = max(uFogFar - uFogNear, 1.0);
  float fogFactor = clamp((vFogDepth - uFogNear) / fogSpan, 0.0, 1.0);
  float visAtten = (1.0 - fogFactor * 0.86) * (1.0 - 0.25 * uFogDensity);

  float rainBoost = 1.0 + 0.15 * uRain;
  float alpha = shape * nearFade * farFade * edge * vIntensity * uLightLevel * visAtten * rainBoost * 0.36;
  gl_FragColor = vec4(vColor * alpha, 1.0);
}

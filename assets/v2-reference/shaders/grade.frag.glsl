// Phase 7D: Linear-HDR cinematic grade before OutputPass tone mapping.
// Includes: optional subtle radial CA, soft highlight roll-off, shadow detail lift,
// restrained temperature/tint/split-toning, saturation, contrast, and toggleable vignette.
uniform sampler2D tDiffuse;
uniform float uSaturation;
uniform float uWarmth;
uniform float uTint;
uniform float uVignette;
uniform float uContrast;
uniform float uHighlightRolloff;
uniform float uShadowLift;
uniform float uChromaticAberration;
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
varying vec2 vUv;

void main() {
  vec2 q = vUv - 0.5;
  float r2 = dot(q, q);

  vec4 src = texture2D(tDiffuse, vUv);
  vec3 c = src.rgb;

  // Optional very restrained radial chromatic aberration (zero extra texture fetches when off)
  if (uChromaticAberration > 0.00001) {
    vec2 caShift = q * (r2 * uChromaticAberration * 3.0);
    float rCh = texture2D(tDiffuse, clamp(vUv + caShift, vec2(0.001), vec2(0.999))).r;
    float bCh = texture2D(tDiffuse, clamp(vUv - caShift, vec2(0.001), vec2(0.999))).b;
    c.r = rCh;
    c.b = bCh;
  }

  c = max(c, vec3(0.0));

  // Soft HDR highlight roll-off knee above linear 1.35: preserves hue while preventing
  // blown-out street lamps, emergency beacons, and wet-road specular highlights.
  if (uHighlightRolloff > 0.001) {
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float knee = 1.35;
    if (lum > knee) {
      float excess = lum - knee;
      float compressed = knee + excess / (1.0 + excess * uHighlightRolloff);
      c *= compressed / max(lum, 1e-4);
    }
  }

  // Gentle shadow toe preservation for readable night architecture
  if (uShadowLift > 0.0001) {
    float l0 = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float shadowMask = exp(-l0 * 6.0);
    c += vec3(uShadowLift) * shadowMask;
  }

  // Saturation
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSaturation);
  c = max(c, vec3(0.0));

  // Contrast around 18% mid-grey (matches Phase 7C baseline at neutral preset)
  c = pow(c / 0.18, vec3(uContrast)) * 0.18;

  // Temperature (warmth) & green/magenta tint
  vec3 wb = vec3(
    1.0 + uWarmth * 0.08 + uTint * 0.04,
    1.0 - uTint * 0.06,
    1.0 - uWarmth * 0.08 + uTint * 0.04
  );
  c *= max(wb, vec3(0.65));

  // Restrained split toning (shadows & highlights)
  float lTone = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float sWeight = 1.0 - smoothstep(0.02, 0.42, lTone);
  float hWeight = smoothstep(0.28, 1.35, lTone);
  c *= max(vec3(1.0) + uShadowTint * sWeight + uHighlightTint * hWeight, vec3(0.7));

  // Toggleable smooth vignette
  if (uVignette > 0.0001) {
    c *= 1.0 - uVignette * smoothstep(0.25, 0.85, r2 * 2.0);
  }

  gl_FragColor = vec4(max(c, vec3(0.0)), src.a);
}

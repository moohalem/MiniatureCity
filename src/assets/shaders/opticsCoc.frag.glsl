// Phase 7D: Reduced-resolution CoC + Karis-weighted prefilter pass for unified DoF & Tilt-Shift.
// Outputs RGB (anti-flicker prefiltered linear HDR) and signed CoC in alpha:
//   alpha < 0 : near-field blur, alpha == 0 : sharp focus, alpha > 0 : far-field or tilt-shift blur.
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform vec2 uTexelSize;      // 1.0 / full-res drawing buffer size
uniform float uAspect;
uniform float uCameraNear;
uniform float uCameraFar;
uniform float uDofActive;
uniform float uFocusDistance;
uniform float uFocusRange;
uniform float uDofBlur;
uniform float uTiltActive;
uniform float uTiltPosition;
uniform float uTiltWidth;
uniform float uTiltSoftness;
uniform vec2 uTiltSinCos;     // (sin(angle), cos(angle))
uniform float uTiltBlur;
varying vec2 vUv;

float linearizeDepth(float d) {
  float z = d * 2.0 - 1.0;
  float denom = max(uCameraFar + uCameraNear - z * (uCameraFar - uCameraNear), 1e-4);
  return (2.0 * uCameraNear * uCameraFar) / denom;
}

float computeDofCoC(float depth01) {
  // Treat cleared sky depth (>= 0.9999) smoothly as maximum far-field
  float lin = depth01 >= 0.9999 ? uCameraFar : linearizeDepth(depth01);
  float halfRange = uFocusRange * 0.5;
  float delta = lin - uFocusDistance;
  float absD = abs(delta);
  if (absD <= halfRange) return 0.0;
  float isFar = step(0.0, delta);
  float falloff = mix(max(uFocusRange * 0.9, uFocusDistance * 0.35), max(uFocusRange * 1.4, uFocusDistance * 0.45), isFar);
  float t = smoothstep(0.0, max(falloff, 1e-3), absD - halfRange);
  return (isFar > 0.5 ? t : -t) * uDofBlur;
}

float computeTiltCoC(vec2 uv) {
  vec2 p = vec2((uv.x - 0.5) * uAspect, uv.y - uTiltPosition);
  float dist = abs(-uTiltSinCos.x * p.x + uTiltSinCos.y * p.y);
  return smoothstep(uTiltWidth, uTiltWidth + max(uTiltSoftness, 1e-3), dist) * uTiltBlur;
}

float karisWeight(vec3 c) {
  float lum = max(dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722)), 0.0);
  return 1.0 / (1.0 + lum * 0.65);
}

void main() {
  vec2 o = uTexelSize * 0.5;
  vec2 uv0 = vUv + vec2(-o.x, -o.y);
  vec2 uv1 = vUv + vec2( o.x, -o.y);
  vec2 uv2 = vUv + vec2(-o.x,  o.y);
  vec2 uv3 = vUv + vec2( o.x,  o.y);

  vec3 c0 = max(texture2D(tDiffuse, uv0).rgb, vec3(0.0));
  vec3 c1 = max(texture2D(tDiffuse, uv1).rgb, vec3(0.0));
  vec3 c2 = max(texture2D(tDiffuse, uv2).rgb, vec3(0.0));
  vec3 c3 = max(texture2D(tDiffuse, uv3).rgb, vec3(0.0));

  float w0 = karisWeight(c0);
  float w1 = karisWeight(c1);
  float w2 = karisWeight(c2);
  float w3 = karisWeight(c3);
  vec3 rgb = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3) / max(w0 + w1 + w2 + w3, 1e-4);

  float coc = 0.0;
  if (uDofActive > 0.5) {
    // Use closest depth of the 2x2 block so foreground silhouettes never bleed background into edges
    float d0 = texture2D(tDepth, uv0).r;
    float d1 = texture2D(tDepth, uv1).r;
    float d2 = texture2D(tDepth, uv2).r;
    float d3 = texture2D(tDepth, uv3).r;
    float dMin = min(min(d0, d1), min(d2, d3));
    float dAvg = 0.25 * (d0 + d1 + d2 + d3);
    float cMin = computeDofCoC(dMin);
    float cAvg = computeDofCoC(dAvg);
    // Prefer near-field minimum depth when in front of focus, averaged depth for far-field smoothness
    coc = cMin < -0.02 ? cMin : cAvg;
  }
  if (uTiltActive > 0.5) {
    float tCoc = computeTiltCoC(vUv);
    if (tCoc > abs(coc)) {
      coc = tCoc;
    }
  }
  gl_FragColor = vec4(rgb, clamp(coc, -1.0, 1.0));
}

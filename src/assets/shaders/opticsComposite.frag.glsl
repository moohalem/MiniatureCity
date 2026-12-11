// Phase 7D: Full-resolution depth/CoC-aware composite blending crisp scene with reduced-res blur.
uniform sampler2D tDiffuse;   // full-res sharp HDR scene
uniform sampler2D tBlur;      // reduced-res blurred RGB + dilated signed CoC
uniform sampler2D tDepth;     // full-res scene depth (sampled only when uDofActive > 0.5)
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
uniform vec2 uTiltSinCos;
uniform float uTiltBlur;
varying vec2 vUv;

float linearizeDepth(float d) {
  float z = d * 2.0 - 1.0;
  float denom = max(uCameraFar + uCameraNear - z * (uCameraFar - uCameraNear), 1e-4);
  return (2.0 * uCameraNear * uCameraFar) / denom;
}

float computeDofCoC(float depth01) {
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

void main() {
  vec4 sharp = texture2D(tDiffuse, vUv);
  vec4 blur = texture2D(tBlur, vUv);

  float coc = 0.0;
  if (uDofActive > 0.5) {
    coc = computeDofCoC(texture2D(tDepth, vUv).r);
  }
  if (uTiltActive > 0.5) {
    float tCoc = computeTiltCoC(vUv);
    if (tCoc > abs(coc)) coc = tCoc;
  }

  // Combine pixel CoC with dilated near-field CoC from blur buffer so foreground edges soften naturally
  float nearDilate = uDofActive > 0.5 ? max(-blur.a, 0.0) : 0.0;
  float effCoc = max(abs(coc), nearDilate * 0.85);
  float blend = smoothstep(0.02, 0.24, effCoc);

  vec3 outRgb = mix(sharp.rgb, blur.rgb, blend);
  gl_FragColor = vec4(max(outRgb, vec3(0.0)), sharp.a);
}

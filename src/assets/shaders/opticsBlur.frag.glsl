// Phase 7D: Depth/CoC-aware separable Gaussian bokeh pass at reduced resolution.
// Prevents sharp foreground silhouettes from bleeding into defocused backgrounds while
// allowing near-field foreground objects to softly dilate over distant backgrounds.
uniform sampler2D tDiffuse;
uniform vec2 uDir;           // (1,0) horizontal or (0,1) vertical
uniform vec2 uInvSize;       // 1.0 / blur-target size
uniform float uMaxRadius;    // max blur radius in blur-target pixels
uniform int uHalfTaps;       // quality-bounded half-width taps (4..10)
uniform float uDofActive;
varying vec2 vUv;

void main() {
  vec4 center = texture2D(tDiffuse, vUv);
  float cCoc = center.a;
  float absC = abs(cCoc);
  float baseRadius = absC * uMaxRadius;

  // When DoF is inactive and center pixel is inside sharp tilt-shift band, skip tap loop completely
  if (uDofActive < 0.5 && baseRadius < 0.18) {
    gl_FragColor = center;
    return;
  }

  // Allow slight search radius on sharp pixels when DoF is active so near-field foreground can bleed smoothly
  float searchRadius = uDofActive > 0.5 ? max(baseRadius, uMaxRadius * 0.28) : baseRadius;
  float tapsF = max(float(uHalfTaps), 1.0);
  vec2 stepUv = uDir * uInvSize * (searchRadius / tapsF);

  vec3 accRgb = center.rgb;
  float accCoc = cCoc;
  float wSum = 1.0;
  float nearBleed = cCoc < 0.0 ? cCoc : 0.0;

  for (int i = 1; i <= 10; i++) {
    if (i > uHalfTaps) break;
    float frac = float(i) / tapsF;
    float gauss = exp(-2.2 * frac * frac);

    for (int s = -1; s <= 1; s += 2) {
      vec4 tap = texture2D(tDiffuse, vUv + stepUv * float(i * s));
      float tCoc = tap.a;
      float absT = abs(tCoc);

      // Weight rejection:
      // 1) If tap is sharper foreground/midground while center is far background, reject tap bleed
      // 2) If center is sharp while tap is far background, reject background haloing onto sharp edge
      // 3) If tap is near-field (tCoc < 0) and larger CoC, allow natural foreground blur dilation
      float w = gauss;
      if (uDofActive > 0.5) {
        if (tCoc < -0.04) {
          // Near-field tap bleeds smoothly according to its own CoC
          float reach = smoothstep(frac * 0.85, frac * 0.85 + 0.25, absT);
          w *= reach;
          if (reach > 0.15) nearBleed = min(nearBleed, tCoc * gauss);
        } else if (absC < 0.04) {
          // Center is sharp and tap is not near-field: do not bleed far background onto sharp subject
          w = 0.0;
        } else if (cCoc > 0.0) {
          // Both far-field: only blend taps with comparable or greater blur (suppresses foreground halo)
          w *= smoothstep(absC * 0.25, absC * 0.85 + 0.04, absT);
        } else {
          // Center is near-field: blend softly with any tap within its disc
          w *= smoothstep(0.0, 0.25, absC);
        }
      } else {
        // Pure tilt-shift: smooth weighting by neighbor CoC to avoid sharp-band haloing
        w *= smoothstep(0.0, 0.2, absT + absC * 0.5);
      }

      accRgb += tap.rgb * w;
      accCoc += tCoc * w;
      wSum += w;
    }
  }

  vec3 outRgb = max(accRgb / max(wSum, 1e-4), vec3(0.0));
  float outCoc = clamp(accCoc / max(wSum, 1e-4), -1.0, 1.0);
  if (nearBleed < outCoc) outCoc = mix(outCoc, nearBleed, 0.55);
  gl_FragColor = vec4(outRgb, outCoc);
}

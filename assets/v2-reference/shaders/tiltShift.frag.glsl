// Separable tilt-shift blur: sharp horizontal band at uFocus, blur growing towards top and bottom.
// Taps are spaced at a quarter of the blur radius so wide blurs stay smooth (no ghosted copies).
uniform sampler2D tDiffuse;
uniform vec2 uDir;
uniform float uAmount;
uniform float uFocus;
uniform vec2 uResolution;
varying vec2 vUv;

void main() {
  float d = abs(vUv.y - uFocus);
  float band = 0.12;
  float k = smoothstep(band, band + 0.38, d);
  float radius = k * uAmount * 7.0 * (uResolution.y / 1080.0);
  if (radius < 0.15) {
    gl_FragColor = texture2D(tDiffuse, vUv);
    return;
  }
  // gaussian with sigma = radius pixels, 17 taps covering ±2 sigma
  vec2 stepUv = uDir / uResolution * (radius * 0.25);
  vec4 c = texture2D(tDiffuse, vUv);
  float wsum = 1.0;
  for (int i = 1; i <= 8; i++) {
    float x = float(i) * 0.25;
    float w = exp(-0.5 * x * x);
    c += (texture2D(tDiffuse, vUv + stepUv * float(i)) + texture2D(tDiffuse, vUv - stepUv * float(i))) * w;
    wsum += 2.0 * w;
  }
  gl_FragColor = c / wsum;
}

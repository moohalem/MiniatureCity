// Linear-HDR colour grade before tone mapping: saturation, gentle contrast, warmth, vignette.
uniform sampler2D tDiffuse;
uniform float uSaturation;
uniform float uWarmth;
uniform float uVignette;
uniform float uContrast;
varying vec2 vUv;

void main() {
  vec4 src = texture2D(tDiffuse, vUv);
  vec3 c = src.rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSaturation);
  // contrast around mid-grey in log-ish space
  c = max(c, 0.0);
  c = pow(c / 0.18, vec3(uContrast)) * 0.18;
  c *= vec3(1.0 + uWarmth * 0.08, 1.0, 1.0 - uWarmth * 0.08);
  vec2 q = vUv - 0.5;
  c *= 1.0 - uVignette * smoothstep(0.25, 0.85, dot(q, q) * 2.0);
  gl_FragColor = vec4(c, src.a);
}

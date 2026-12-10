// Soft pool of lamp light on the ground, faded in at night (additive).
uniform float uNight;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float a = pow(max(1.0 - d, 0.0), 2.2);
  gl_FragColor = vec4(uColor * a * uNight * 0.32, 1.0);
}

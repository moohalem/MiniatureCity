// Gradient sky with sun glow and faint stars at night.
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uNight;
// Cloud cover 0..1 and a slow drift offset.
uniform float uCloud;
uniform float uCloudTime;
// Studio cyclorama: 0 = open sky, 1 = seamless paper sweep.
uniform float uStudio;
uniform vec3 uPaper;
uniform vec3 uPaperTop;
varying vec3 vDir;

float skyHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 below = mix(uHorizon * 0.55, uZenith * 0.35 + uGround * 0.15, 0.6);
  vec3 col = h > 0.0 ? mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55)) : mix(uHorizon, below, smoothstep(0.0, 0.35, -h));
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSunColor * (pow(s, 8.0) * 0.35 + pow(s, 600.0) * 6.0) * (1.0 - 0.9 * uCloud);
  if (uCloud > 0.01 && h > -0.02) {
    // a cloud deck projected on a plane: soft value-noise billows, closing up as cover rises
    vec2 p = d.xz / max(h + 0.12, 0.05) * 1.6 + vec2(uCloudTime * 0.02, uCloudTime * 0.012);
    float n = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) {
      vec2 i0 = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float v00 = skyHash(vec3(i0, 1.0));
      float v10 = skyHash(vec3(i0 + vec2(1.0, 0.0), 1.0));
      float v01 = skyHash(vec3(i0 + vec2(0.0, 1.0), 1.0));
      float v11 = skyHash(vec3(i0 + vec2(1.0, 1.0), 1.0));
      n += a * mix(mix(v00, v10, f.x), mix(v01, v11, f.x), f.y);
      p = p * 2.03 + 3.1;
      a *= 0.5;
    }
    float cover = smoothstep(1.0 - uCloud * 1.05, 1.2 - uCloud * 0.6, n + 0.15 * uCloud);
    vec3 lit = mix(uHorizon, vec3(dot(uHorizon, vec3(0.33))), 0.6) * (1.0 + 0.25 * (1.0 - uNight));
    vec3 cloudCol = mix(lit * 1.08, lit * 0.62, smoothstep(0.4, 1.0, n) * uCloud);
    col = mix(col, cloudCol, cover * smoothstep(-0.02, 0.12, h));
  }
  if (uNight > 0.01 && h > 0.05) {
    vec3 cell = floor(d * 260.0);
    float star = step(0.9965, skyHash(cell));
    col += vec3(star) * uNight * 0.9 * (1.0 - uCloud) * smoothstep(0.05, 0.3, h);
  }
  if (uStudio > 0.0) {
    // paper sweep: the floor colour runs up into the wall, falling off gently towards the top
    float t = smoothstep(-0.02, 0.75, h);
    vec3 paper = mix(uPaper, uPaperTop, t * t * (3.0 - 2.0 * t));
    // a faint warm bounce near the horizon line, like a lamp pointed at the sweep
    paper *= 1.0 + 0.06 * exp(-abs(h) * 9.0);
    col = mix(col, paper, uStudio);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}

// Gradient sky with horizon scattering, smooth solar disc extinction,
// quality-scaled procedural clouds, fog-horizon blending, and night stars.
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunDisc;
uniform float uHorizonGlow;
uniform float uNight;
// Cloud cover 0..1 and a slow drift offset.
uniform float uCloud;
uniform float uCloudTime;
// Atmospheric fog colour and sky-horizon blend factor 0..1.
uniform vec3 uFogColor;
uniform float uFogBlend;
// 0 = reduced (Low), 1 = standard (Medium), 2 = enhanced (High/Ultra).
uniform float uAtmoQuality;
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

float cloudNoise(vec2 p, int octaves) {
  float n = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    if (i >= octaves) break;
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
  return n;
}

void main() {
  vec3 d = normalize(vDir);
  vec3 sun = normalize(uSunDir);
  float h = d.y;
  vec3 below = mix(uHorizon * 0.55, uZenith * 0.35 + uGround * 0.15, 0.6);
  vec3 col = h > 0.0
    ? mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55))
    : mix(uHorizon, below, smoothstep(0.0, 0.35, -h));

  float s = max(dot(d, sun), 0.0);
  float skyClear = max(0.0, 1.0 - 0.88 * uCloud) * (1.0 - 0.75 * uFogBlend);

  // Smooth horizon twilight / golden-hour scattering band along the solar azimuth (Medium+).
  if (uAtmoQuality > 0.5 && uHorizonGlow > 0.001) {
    vec2 dHoriz = normalize(d.xz + vec2(1e-5, 0.0));
    vec2 sHoriz = normalize(sun.xz + vec2(1e-5, 0.0));
    float azAlign = pow(max(dot(dHoriz, sHoriz), 0.0), 2.2);
    float band = exp(-abs(h) * 6.5);
    col += uSunColor * azAlign * band * uHorizonGlow * 0.42 * (1.0 - 0.75 * uCloud);
  }

  // Soft Mie halo + solar disc that fades cleanly to 0 across the horizon.
  col += uSunColor * (pow(s, 8.0) * 0.28 * (0.25 + 0.75 * uSunDisc) + pow(s, 650.0) * 5.2 * uSunDisc) * skyClear;

  if (uCloud > 0.01 && h > -0.02) {
    // Cloud deck projected on a dome plane: octave count scales with atmosphere quality.
    vec2 p = d.xz / max(h + 0.12, 0.05) * 1.6 + vec2(uCloudTime * 0.02, uCloudTime * 0.012);
    int octaves = uAtmoQuality > 1.5 ? 4 : (uAtmoQuality > 0.5 ? 3 : 2);
    float n = cloudNoise(p, octaves);
    float cover = smoothstep(1.0 - uCloud * 1.05, 1.2 - uCloud * 0.6, n + 0.15 * uCloud);
    vec3 lit = mix(uHorizon, vec3(dot(uHorizon, vec3(0.333))), 0.58) * (1.0 + 0.22 * (1.0 - uNight));
    vec3 cloudCol = mix(lit * 1.06, lit * 0.58, smoothstep(0.38, 1.0, n) * uCloud);
    // Enhanced tier adds warm sun-edge silver lining on clouds near the sun direction.
    if (uAtmoQuality > 1.5 && uNight < 0.9) {
      float rim = pow(s, 6.0) * (1.0 - smoothstep(0.55, 0.98, n)) * (1.0 - uNight) * (1.0 - 0.6 * uFogBlend);
      cloudCol += uSunColor * rim * 0.32;
    }
    col = mix(col, cloudCol, cover * smoothstep(-0.02, 0.12, h));
  }

  if (uNight > 0.01 && h > 0.05) {
    vec3 cell = floor(d * 260.0);
    float star = step(0.9965, skyHash(cell));
    float starVis = uNight * (1.0 - uCloud) * (1.0 - 0.85 * uFogBlend);
    col += vec3(star) * starVis * 0.88 * smoothstep(0.05, 0.3, h);
  }

  // Blend low sky seamlessly into atmospheric fog so misty/foggy horizons never show a hard seam.
  if (uFogBlend > 0.005) {
    float fogHeight = 1.0 - smoothstep(-0.04, 0.22 + 0.48 * uFogBlend, h);
    col = mix(col, uFogColor, fogHeight * uFogBlend);
  }

  if (uStudio > 0.0) {
    // Paper sweep: the floor colour runs up into the wall, falling off gently towards the top.
    float t = smoothstep(-0.02, 0.75, h);
    vec3 paper = mix(uPaper, uPaperTop, t * t * (3.0 - 2.0 * t));
    paper *= 1.0 + 0.06 * exp(-abs(h) * 9.0);
    col = mix(col, paper, uStudio);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}

// Runs right after <color_fragment>: surface variation, procedural windows, glow.
float cityWin = 0.0;
vec3 cityEmit = vec3(0.0);
float cityGlow = 0.0;
{
  if (vMat.z > 0.0) {
    float n = cityNoise(vCityPos.xz * 0.6) * 0.6 + cityNoise(vCityPos.xz * 3.3) * 0.4;
    diffuseColor.rgb *= 1.0 + (n - 0.5) * 0.4 * vMat.z;
    // broad patches on upward faces: sun-bleached and lush lawn, worn and fresh asphalt
    if (vCityNormal.y > 0.9 && vMat.z > 0.5) {
      float p = cityNoise(vCityPos.xz * 0.045 + 17.0) * 0.65 + cityNoise(vCityPos.xz * 0.13 - 5.0) * 0.35;
      vec3 c = diffuseColor.rgb;
      float green = clamp((c.g - max(c.r, c.b)) * 6.0, 0.0, 1.0);
      vec3 dry = c * vec3(1.18, 1.04, 0.78);
      vec3 lush = c * vec3(0.86, 0.98, 0.9);
      diffuseColor.rgb = mix(c * (0.93 + 0.14 * p), mix(lush, dry, smoothstep(0.3, 0.75, p)), green);
    }
  }
  // water: darker toward the middle, faint moving caustic bands
  if (vMat.x < 0.07 && vMat.y < 0.01) {
    float wv = cityNoise(vCityPos.xz * 0.45 + vec2(uTime * 0.05, uTime * 0.03));
    diffuseColor.rgb *= 0.8 + 0.35 * wv;
  }
  float style = vFacade.z;
  if (style > 8.5) {
    cityGlow = 1.0;
  } else if (style > 0.5) {
    float W = vFace.x;
    float H = vFace.y;
    float floorH = vFacade.x;
    float bay = vFacade.y;
    float seed = vFacade.w;
    float nb = max(1.0, floor(W / bay + 0.3));
    float bw = W / nb;
    float cx = (vFaceUv.x + W * 0.5) / bw;
    float cy = vFaceUv.y / floorH;
    float cellX = floor(cx);
    float cellY = floor(cy);
    float fx = fract(cx);
    float fy = fract(cy);
    float wx = fwidth(cx) * 0.75;
    float wy = fwidth(cy) * 0.75;
    float m;
    if (style < 1.5) m = cityBand(0.2, 0.8, fx, wx) * cityBand(0.3, 0.82, fy, wy);
    else if (style < 2.5) m = cityBand(0.05, 0.95, fx, wx) * cityBand(0.12, 0.93, fy, wy);
    else if (style < 3.5) m = cellY < 0.5 ? cityBand(0.06, 0.94, fx, wx) * cityBand(0.04, 0.72, fy, wy)
                                          : cityBand(0.2, 0.8, fx, wx) * cityBand(0.3, 0.82, fy, wy);
    else if (style < 4.5) m = cityBand(0.05, 0.95, fx, wx) * cityBand(0.62, 0.84, fy, wy);
    else m = cityBand(0.27, 0.73, fx, wx) * cityBand(0.32, 0.74, fy, wy);
    // keep a solid band at the top of the wall and nothing below ground
    m *= 1.0 - smoothstep(H - 0.55, H - 0.35, vFaceUv.y);
    m *= step(0.05, vFaceUv.y);
    // whole-cell blanks so facades are not perfectly regular
    float r = cityHash(vec2(cellX + seed * 1.37, cellY + seed * 0.71));
    float r2 = cityHash(vec2(cellY * 3.1 + seed, cellX * 1.7 + 0.5));
    cityWin = m;
    vec3 glass = mix(vec3(0.045, 0.06, 0.08), vec3(0.2, 0.26, 0.32), 0.25 + 0.55 * r2);
    if (style > 1.5 && style < 2.5) glass = mix(glass, diffuseColor.rgb * 0.45, 0.3);
    diffuseColor.rgb = mix(diffuseColor.rgb, glass, m);
    // Selective deterministic lit windows at night with smooth dusk/dawn transition
    float shop = (style > 2.5 && style < 3.5 && cellY < 0.5) ? 1.0 : 0.0;
    float floorHash = cityHash(vec2(cellY * 1.9 + seed * 0.53, seed * 2.17));
    float cluster = uWinQuality > 1.5 ? mix(0.82, 1.24, floorHash) : 1.0;
    float occTarget = clamp(uLit * (1.0 + 0.55 * shop) * cluster, 0.0, 0.96);
    float on = smoothstep(r - 0.035, r + 0.035, occTarget);
    // Deterministic multi-tone warm tungsten, soft amber, neutral white, and cool office tint
    float r3 = cityHash(vec2(cellX * 2.3 + seed * 1.9, cellY * 1.3 - seed * 0.4));
    vec3 warmTone = mix(vec3(1.0, 0.66, 0.34), vec3(1.0, 0.84, 0.60), r3);
    vec3 coolTone = mix(vec3(0.76, 0.86, 1.0), vec3(0.58, 0.72, 0.90), r3);
    float coolChance = (style > 1.5 && style < 2.5) ? 0.58 : 0.84;
    vec3 winCol = mix(warmTone, coolTone, step(coolChance, r2));
    // Subtle vertical interior ceiling-to-sill gradient on Standard/Full tiers
    float grad = uWinQuality > 0.5 ? (0.76 + 0.34 * smoothstep(0.15, 0.9, fy)) : 1.0;
    float curtain = (style > 1.5 && style < 2.5) ? 0.52 : 1.0;
    float fogSoft = 1.0 - 0.18 * uFogDensity;
    cityEmit = winCol * on * m * grad * (0.28 + 0.48 * r2) * (1.0 + 0.22 * shop) * curtain * fogSoft;
  }
  // contact darkening at the foot of walls
  if (abs(vCityNormal.y) < 0.5) diffuseColor.rgb *= mix(0.7, 1.0, smoothstep(0.1, 1.4, vCityPos.y));
}

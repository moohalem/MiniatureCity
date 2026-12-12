// Ground surface variation, continuous wet asphalt, organic drainage-guided puddles,
// and rain ripples (runs only on the single batched ground/road mesh).
float cityWetGloss = 0.0;
float cityPuddle = 0.0;
float cityPuddleDepth = 0.0;
float cityRoadRefl = 0.0;
float cityWetRough = 0.9;
float cityAsphaltMicro = 0.5;
vec2 cityRippleGrad = vec2(0.0);
{
  if (vMat.z > 0.0) {
    float n = cityNoise(vCityPos.xz * 0.6) * 0.6 + cityNoise(vCityPos.xz * 3.3) * 0.4;
    diffuseColor.rgb *= 1.0 + (n - 0.5) * 0.4 * vMat.z;
    if (vCityNormal.y > 0.9 && vMat.z > 0.5) {
      float p = cityNoise(vCityPos.xz * 0.045 + 17.0) * 0.65 + cityNoise(vCityPos.xz * 0.13 - 5.0) * 0.35;
      vec3 c = diffuseColor.rgb;
      float green = clamp((c.g - max(c.r, c.b)) * 6.0, 0.0, 1.0);
      vec3 dry = c * vec3(1.18, 1.04, 0.78);
      vec3 lush = c * vec3(0.86, 0.98, 0.9);
      diffuseColor.rgb = mix(c * (0.93 + 0.14 * p), mix(lush, dry, smoothstep(0.3, 0.75, p)), green);
    }
  }
  bool water = vMat.x < 0.07 && vMat.y < 0.01;
  if (water) {
    float wv = cityNoise(vCityPos.xz * 0.45 + vec2(uTime * 0.05, uTime * 0.03));
    diffuseColor.rgb *= 0.8 + 0.35 * wv;
  }
  float up = smoothstep(0.55, 0.95, vCityNormal.y);
  if ((uWet > 0.001 || uPuddle > 0.001) && !water) {
    vec3 c = diffuseColor.rgb;
    float green = clamp((c.g - max(c.r, c.b)) * 6.0, 0.0, 1.0);
    float hard = 1.0 - green * 0.85;
    float macroWear = cityNoise(vCityPos.xz * 0.16 + 7.3);
    float microGrain = cityNoise(vCityPos.xz * 1.45 - 3.1) * 0.65 + cityNoise(vCityPos.xz * 4.2 + 11.7) * 0.35;
    cityAsphaltMicro = microGrain;

    bool isRoadPlane = up > 0.9 && vCityPos.y < 0.06;
    float onRoad = 0.0;
    float dLine = uRoadGrid.w;
    bool inJunction = false;
    vec2 dc = vec2(uRoadGrid.w);
    if (isRoadPlane && uRoadGrid.z > 0.001) {
      vec2 g = (vCityPos.xz - uRoadGrid.xy) / uRoadGrid.z;
      vec2 f = fract(g) * uRoadGrid.z;
      dc = min(f, uRoadGrid.z - f);
      bool onX = dc.x <= uRoadGrid.w;
      bool onZ = dc.y <= uRoadGrid.w;
      if (onX || onZ) {
        onRoad = 1.0;
        inJunction = onX && onZ;
        dLine = inJunction ? min(dc.x, dc.y) : (onX ? dc.x : dc.y);
      }
    }

    float patchShift = (macroWear - 0.5) * 0.32;
    float localWet = smoothstep(0.0, 1.0, uWet * 1.16 + patchShift * (1.0 - uWet * 0.72));
    float wheelTrack = onRoad * exp(-pow((dLine - uRoadGrid.w * 0.42) / (uRoadGrid.w * 0.24), 2.0));
    localWet = clamp(localWet + wheelTrack * uWet * 0.12, 0.0, 1.0);

    float wet = mix(localWet * (0.35 + 0.25 * microGrain), localWet, up);
    float sat = smoothstep(0.18, 0.95, wet);
    diffuseColor.rgb *= 1.0 - wet * mix(0.22, 0.30 + 0.22 * sat, hard);
    cityWetGloss = wet * hard * (0.50 + 0.50 * up);
    cityWetRough = mix(0.15 + microGrain * 0.14 + (1.0 - macroWear) * 0.07, 0.26 + microGrain * 0.12, 1.0 - onRoad);
    cityWetRough = mix(cityWetRough, max(0.12, cityWetRough - 0.04), wheelTrack * sat);

    if (uPuddle > 0.001 && onRoad > 0.5) {
      float hw = uRoadGrid.w;
      float gutter = smoothstep(hw * 0.48, hw * 0.94, dLine);
      float cornerApron = inJunction ? smoothstep(hw * 0.35, hw * 0.92, max(dc.x, dc.y)) * 0.14 : 0.0;
      float drainBias = gutter * 0.24 + wheelTrack * 0.11 + cornerApron;

      vec2 sp = vCityPos.xz + vec2(uPuddleSeed * 1.37, -uPuddleSeed * 0.89);
      vec2 wp = sp;
      if (uPuddleQuality > 0.5) {
        vec2 warp = vec2(
          cityNoise(sp * 0.19 + vec2(5.1, -2.3)) - 0.5,
          cityNoise(sp * 0.19 + vec2(-8.7, 6.4)) - 0.5
        );
        wp += warp * (uPuddleQuality > 1.5 ? 2.6 : 1.7);
      }

      float macro = cityNoise(wp * 0.085 + vec2(3.2, 7.9));
      float meso = cityNoise(wp * 0.24 + vec2(11.0, -4.0));
      float fine = uPuddleQuality > 1.5 ? cityNoise(wp * 0.68 + vec2(-6.3, 13.1)) : 0.5;
      float basin = macro * 0.46 + meso * 0.38 + fine * 0.16;

      float edgeFade = 1.0 - smoothstep(hw * 0.93, hw * 1.0, dLine);
      float level = basin + drainBias - (1.0 - uPuddle) * 0.68;

      cityPuddle = smoothstep(0.47, 0.56, level) * edgeFade;
      cityPuddleDepth = smoothstep(0.50, 0.78, level) * cityPuddle;
      float puddleRim = smoothstep(0.39, 0.50, level) * (1.0 - cityPuddle) * edgeFade;

      diffuseColor.rgb *= 1.0 - puddleRim * 0.18;
      diffuseColor.rgb *= 1.0 - cityPuddle * (0.24 + 0.18 * cityPuddleDepth);
      cityWetGloss = max(cityWetGloss, cityPuddle);
    }

    if (onRoad > 0.5) {
      cityRoadRefl = clamp(max(cityWetGloss, cityPuddle), 0.0, 1.0);
    }

    if (uRipples > 0.5 && uRippleEnergy > 0.005 && onRoad > 0.5) {
      float rippleMask = cityPuddle + (uRippleQuality > 1.5 ? cityWetGloss * 0.16 : 0.0);
      if (rippleMask > 0.01) {
        vec2 gr = vec2(0.0);
        int layers = uRippleQuality > 2.5 ? 4 : (uRippleQuality > 1.5 ? 3 : (uRippleQuality > 0.5 ? 2 : 1));
        for (int k = 0; k < 4; k++) {
          if (k >= layers) break;
          float fk = float(k);
          float scale = 1.35 + fk * 0.62;
          vec2 q = vCityPos.xz * scale + vec2(fk * 3.17, fk * 5.41);
          vec2 cell = floor(q);
          float h = cityHash(cell + fk * 13.7);
          float activeDrop = smoothstep(0.0, 0.18, uRippleEnergy * 1.28 - h);
          if (activeDrop > 0.001) {
            float speed = 0.72 + 0.58 * h + 0.25 * uRippleEnergy;
            float t = fract(uTime * speed + h * 7.13);
            vec2 center = cell + 0.22 + 0.56 * vec2(h, cityHash(cell.yx + 4.3 + fk * 2.9));
            vec2 dv = q - center;
            float r = length(dv);
            float front = t * 0.58;
            float env = exp(-pow((r - front) * 9.5, 2.0)) * smoothstep(0.0, 0.06, t) * pow(1.0 - t, 1.35);
            float wave = sin((r - front) * 44.0) * env;
            gr += (r > 1e-4 ? dv / r : vec2(0.0)) * wave * activeDrop * (1.0 - 0.14 * fk);
          }
        }
        if (uRippleQuality > 2.5 && uRippleEnergy > 0.35) {
          vec2 fq = vCityPos.xz * 7.5;
          float imp = sin(fq.x + uTime * 9.0) * cos(fq.y - uTime * 8.3) * 0.12 * uRippleEnergy;
          gr += vec2(imp, -imp * 0.85) * cityPuddle;
        }
        float amp = (0.38 + 0.62 * uRippleEnergy) * rippleMask;
        cityRippleGrad = gr * amp;
      }
    }
  }
}

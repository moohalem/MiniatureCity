// Runs right after <aomap_fragment> on the ground/road material only:
// controls grazing direct specular blowouts on wet asphalt/puddles and blends
// bounded y = 0 planar reflections with compact low-register anisotropic blur.
if (cityRoadRefl > 0.005) {
  vec3 ds = reflectedLight.directSpecular;
  reflectedLight.directSpecular = mix(ds, ds / (1.0 + ds * 0.75), cityRoadRefl);
}
if (cityRoadRefl > 0.005 && uReflStrength > 0.005) {
  vec4 reflClip = uReflMatrix * vec4(vCityPos.x, 0.0, vCityPos.z, 1.0);
  if (reflClip.w > 0.001) {
    vec2 baseUv = (reflClip.xy / reflClip.w) * 0.5 + 0.5;
    vec2 edge = smoothstep(vec2(0.0), vec2(0.04), baseUv) * (1.0 - smoothstep(vec2(0.96), vec2(1.0), baseUv));
    float inBounds = edge.x * edge.y;
    if (inBounds > 0.001) {
      vec2 microJitter = vec2(cityAsphaltMicro - 0.5, cityNoise(vCityPos.xz * 2.7 + 1.9) - 0.5)
        * (1.0 - cityPuddle) * 0.0045 * cityWetGloss;
      vec2 rippleOff = cityRippleGrad * mix(0.006, 0.028, cityPuddle);
      vec2 uv0 = clamp(baseUv + rippleOff + microJitter, vec2(0.002), vec2(0.998));

      float asphaltRough = clamp(roughnessFactor * (1.0 - cityPuddle * 0.92), 0.0, 0.6);
      float blurV = asphaltRough * (14.0 + 18.0 * asphaltRough) * uReflTexelSize.y;
      float blurU = asphaltRough * 3.2 * uReflTexelSize.x;

      vec3 reflCol = texture2D(uPlanarRefl, uv0).rgb;
      int halfTaps = uReflTaps > 6.5 ? 3 : (uReflTaps > 4.5 ? 2 : (uReflTaps > 2.5 ? 1 : 0));
      if (halfTaps > 0 && blurV > uReflTexelSize.y * 0.45) {
        float wSum = 1.0;
        for (int i = 1; i <= 3; i++) {
          if (i > halfTaps) break;
          float fi = float(i);
          float wt = i == 1 ? 0.68 : (i == 2 ? 0.42 : 0.24);
          float sx = (i == 2 ? -0.32 : 0.28) * blurU;
          vec2 off = vec2(sx, blurV * (0.48 * fi));
          reflCol += (texture2D(uPlanarRefl, clamp(uv0 + off, vec2(0.002), vec2(0.998))).rgb +
                      texture2D(uPlanarRefl, clamp(uv0 - off, vec2(0.002), vec2(0.998))).rgb) * wt;
          wSum += 2.0 * wt;
        }
        reflCol /= wSum;
      }

      reflCol = clamp(reflCol, vec3(0.0), vec3(8.0));

      float NoV = clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0);
      float grazing = pow(1.0 - NoV, 3.3);
      float fWet = mix(0.055, 0.72, grazing) * cityWetGloss * (1.0 - 0.52 * asphaltRough);
      float fPuddle = mix(0.24 + 0.14 * cityPuddleDepth, 0.94, pow(1.0 - NoV, 2.8));
      float fresnel = mix(fWet, fPuddle, cityPuddle);

      float fogSoft = 1.0 - 0.25 * uFogDensity;
      float blend = clamp(inBounds * uReflStrength * mix(cityWetGloss * 0.82, 0.96, cityPuddle), 0.0, 1.0);

      reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, reflCol * fresnel * fogSoft, blend);

      float diffAtten = 1.0 - cityPuddle * fresnel * 0.58 * uReflStrength;
      reflectedLight.directDiffuse *= diffAtten;
      reflectedLight.indirectDiffuse *= diffAtten;
    }
  }
}

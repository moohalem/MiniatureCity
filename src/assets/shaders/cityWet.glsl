// Runs after the facade chunk: rain-wet surfaces and puddles.
// cityWetGloss: how much the surface turns glossy; cityPuddle: standing water (mirror-like).
float cityWetGloss = 0.0;
float cityPuddle = 0.0;
{
  bool water = vMat.x < 0.07 && vMat.y < 0.01;
  if (uWet > 0.001 && !water) {
    float up = smoothstep(0.55, 0.95, vCityNormal.y);
    vec3 c = diffuseColor.rgb;
    float green = clamp((c.g - max(c.r, c.b)) * 6.0, 0.0, 1.0);
    // porous ground (grass, soil) darkens but stays matte; hard surfaces go dark and glossy
    float hard = 1.0 - green * 0.85;
    float n = cityNoise(vCityPos.xz * 0.5 + 3.0);
    float wet = uWet * mix(0.35 + 0.25 * n, 1.0, up);
    // walls: rain streaks run down, drier under eaves
    if (up < 0.5) wet *= 0.55 + 0.45 * cityNoise(vec2(vCityPos.x + vCityPos.z, vCityPos.y * 0.15) * 2.3);
    diffuseColor.rgb *= 1.0 - wet * mix(0.22, 0.42, hard);
    cityWetGloss = wet * hard * (0.55 + 0.45 * up) * (1.0 - cityWin);
    // puddles: on the roadway, gathering along the gutters and in dips
    if (uPuddle > 0.001 && up > 0.9 && vCityPos.y < 0.06) {
      vec2 g = (vCityPos.xz - uRoadGrid.xy) / uRoadGrid.z;
      vec2 f = fract(g) * uRoadGrid.z;
      vec2 dc = min(f, uRoadGrid.z - f);
      float onRoad = step(min(dc.x, dc.y), uRoadGrid.w);
      // distance from the centreline of the street we are on (junction boxes count as both)
      float dLine = dc.x < uRoadGrid.w ? (dc.y < uRoadGrid.w ? min(dc.x, dc.y) : dc.x) : dc.y;
      float gutter = smoothstep(uRoadGrid.w * 0.55, uRoadGrid.w * 0.92, dLine);
      float pn = cityNoise(vCityPos.xz * 0.23 + 11.0) * 0.6 + cityNoise(vCityPos.xz * 0.9 - 4.0) * 0.4;
      float level = pn + gutter * 0.28 - (1.0 - uPuddle) * 0.75;
      cityPuddle = onRoad * smoothstep(0.42, 0.5, level);
      diffuseColor.rgb *= 1.0 - 0.45 * cityPuddle;
    }
  }
}

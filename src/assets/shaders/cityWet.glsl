// Slim rain-wet response for buildings and rooftops (zero puddle/ripple/reflection overhead).
float cityWetGloss = 0.0;
{
  if (uWet > 0.001) {
    float up = smoothstep(0.55, 0.95, vCityNormal.y);
    float n = cityNoise(vCityPos.xz * 0.5 + 3.0);
    float wet = uWet * mix(0.35 + 0.25 * n, 1.0, up);
    if (up < 0.5) wet *= 0.55 + 0.45 * cityNoise(vec2(vCityPos.x + vCityPos.z, vCityPos.y * 0.15) * 2.3);
    diffuseColor.rgb *= 1.0 - wet * 0.36;
    cityWetGloss = wet * (0.55 + 0.45 * up) * (1.0 - cityWin);
  }
}

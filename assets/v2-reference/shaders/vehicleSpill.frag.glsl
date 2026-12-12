// Soft additive road spill for rear tail/brake lights and emergency strobes.
uniform float uFogNear;
uniform float uFogFar;
uniform float uFogDensity;
varying vec2 vUv;
varying vec4 vSpill;
varying float vFogDepth;

void main() {
  float a;
  if (vSpill.w < 0.5) {
    // Rear tail/brake wash: uv.x = 1 at rear bumper -> 0 behind vehicle.
    float back = clamp(1.0 - vUv.x, 0.0, 1.0);
    float lat = (vUv.y - 0.5) * 2.0;
    float dL = (lat + 0.34) / (0.36 + back * 0.35);
    float dR = (lat - 0.34) / (0.36 + back * 0.35);
    float twin = clamp((exp(-dL * dL * 2.4) + exp(-dR * dR * 2.4)) * 0.72, 0.0, 1.0);
    float fade = smoothstep(0.0, 0.12, back) * pow(max(1.0 - back, 0.0), 1.9);
    float edge = smoothstep(1.0, 0.72, abs(lat));
    a = twin * fade * edge;
  } else {
    // Emergency radial light spill around roof beacons.
    float d = length(vUv - 0.5) * 2.0;
    a = pow(max(1.0 - d, 0.0), 2.1);
  }
  float fogSpan = max(uFogFar - uFogNear, 1.0);
  float fogFactor = clamp((vFogDepth - uFogNear) / fogSpan, 0.0, 1.0);
  float visAtten = (1.0 - fogFactor * 0.85) * (1.0 - 0.2 * uFogDensity);
  gl_FragColor = vec4(vSpill.rgb * a * visAtten, 1.0);
}

// Restrained atmospheric scattering beam connecting each street-lamp luminaire
// down to its ground-hugging illumination pool. Soft Fresnel edge fade ensures
// zero hard cone silhouettes; smoothly blends into the road at vUv.y -> 0.
uniform float uLampLevel;
uniform float uLampScale;
uniform vec3 uColor;
uniform float uTime;
uniform float uFogNear;
uniform float uFogFar;
uniform float uFogDensity;
uniform float uRain;
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vFogDepth;
varying float vLampSeed;

void main() {
  float h = clamp(vUv.y, 0.0, 1.0); // 0 = road ground intersection, 1 = luminaire lens

  // View-angle Fresnel fade: dissolves cone silhouette edges smoothly to 0 from any angle.
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndotv = abs(dot(N, V));
  float edgeFade = pow(clamp(ndotv, 0.0, 1.0), 2.35);

  // Smooth vertical attenuation: bright soft scattering neck under the luminaire,
  // natural inverse-distance falloff downward, and soft ground-contact feather
  // blending smoothly into the ground illumination pool without hard vehicle cuts.
  float topFeather = smoothstep(1.0, 0.90, h);
  float bottomFeather = smoothstep(0.0, 0.24, h);
  float axial = mix(0.22, 1.0, pow(h, 1.4)) * topFeather * bottomFeather;
  float groundMeet = exp(-h * 5.0) * smoothstep(0.0, 0.14, h) * 0.16;

  // Deterministic warm sodium / warm-LED tint matching the luminaire head & ground pool.
  vec3 tint = mix(vec3(1.0, 0.90, 0.76), vec3(1.0, 1.04, 1.12), vLampSeed);

  // Weather & fog response: restrained in clear air, richer volumetric scatter in rain & fog.
  float rainShimmer = 1.0 + uRain * 0.08 * sin(vWorldPos.y * 2.4 + uTime * 3.2 + vLampSeed * 19.0);
  float scatter = (0.052 + 0.052 * uRain + 0.095 * uFogDensity) * rainShimmer;

  // Distance fog attenuation + smooth near-camera fade so close-up vehicles never clip harshly.
  float fogSpan = max(uFogFar - uFogNear, 1.0);
  float fogFactor = clamp((vFogDepth - uFogNear) / fogSpan, 0.0, 1.0);
  float visAtten = (1.0 - fogFactor * 0.88) * smoothstep(4.5, 11.5, vFogDepth);

  float strength = (axial + groundMeet) * edgeFade * scatter * uLampLevel * uLampScale * visAtten;
  gl_FragColor = vec4(uColor * tint * strength, 1.0);
}

// Tapered street-lamp atmospheric scattering cone (instanced per lamp post).
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vFogDepth;
varying float vLampSeed;

void main() {
  vUv = uv;
  vec4 localPos = vec4(position, 1.0);
  vec3 localNrm = normal;
#ifdef USE_INSTANCING
  vec4 worldPos = modelMatrix * instanceMatrix * localPos;
  vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * localNrm);
  vLampSeed = fract(sin(float(gl_InstanceID) * 12.9898) * 43758.5453);
#else
  vec4 worldPos = modelMatrix * localPos;
  vWorldNormal = normalize(mat3(modelMatrix) * localNrm);
  vLampSeed = 0.5;
#endif
  vWorldPos = worldPos.xyz;
  vec4 mv = viewMatrix * worldPos;
  vFogDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}

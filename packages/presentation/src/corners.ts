/**
 * Version 1's darker corners, where walls meet the ground and under trees ("ambient occlusion"). Only a trial for the speed check: the plan
 * leaves them out (PHASE_6_PLAN.md §7.2), and the owner decides with the numbers.
 */
import { BufferGeometry, Camera, DepthTexture, Float32BufferAttribute, GLSL3, Matrix4, Mesh, NearestFilter, RawShaderMaterial, Scene, UnsignedIntType, Vector2, WebGLRenderTarget, type PerspectiveCamera, type WebGLRenderer } from 'three';
import { FULL_VERTEX } from './shaders.js';

const FRAGMENT = `precision highp float;
uniform sampler2D uPicture,uDepth;uniform mat4 uSee,uBack;uniform vec2 uSize,uFar;out vec4 o;
float ahead(float d){float z=d*2.-1.;return 2.*uFar.x*uFar.y/(uFar.y+uFar.x-z*(uFar.y-uFar.x));}
void main(){
 vec2 uv=gl_FragCoord.xy/uSize;vec3 c=texture(uPicture,uv).rgb;float d=texture(uDepth,uv).r;
 if(d<.99999){
  vec4 h=uBack*vec4(vec3(uv,d)*2.-1.,1.);vec3 p=h.xyz/h.w;
  vec3 n=normalize(cross(dFdx(p),dFdy(p))),t=normalize(cross(n,abs(n.y)<.9?vec3(0.,1.,0.):vec3(1.,0.,0.))),b=cross(n,t);
  float w=ahead(d),r=clamp(w*.012,.66,3.),turn=6.283*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))),dark=0.;
  for(int i=0;i<6;i++){
   float k=float(i)+.5,a=turn+k*2.39996,s=sqrt(k/6.);
   vec4 q=uSee*vec4(p+n*(.09+r*sqrt(1.-s*s)*.8)+(t*cos(a)+b*sin(a))*s*r,1.);
   float in_=q.w-ahead(texture(uDepth,q.xy/q.w*.5+.5).r);dark+=step(.06,in_)*(1.-smoothstep(r*.6,r*2.5,in_));}
  c*=1.-dark/6.*.75;}
 o=vec4(c,1.);}`;

export class Corners {
  readonly #target = new WebGLRenderTarget(1, 1, { samples: 4, depthTexture: new DepthTexture(1, 1, UnsignedIntType), minFilter: NearestFilter, magFilter: NearestFilter });
  readonly #uniforms = { uPicture: { value: this.#target.texture }, uDepth: { value: this.#target.depthTexture }, uSee: { value: new Matrix4() }, uBack: { value: new Matrix4() }, uSize: { value: new Vector2() }, uFar: { value: new Vector2() } };
  readonly #scene = new Scene();
  readonly #camera = new Camera();

  constructor() {
    const mesh = new Mesh(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(new Float32Array(9), 3)), new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: FULL_VERTEX, fragmentShader: FRAGMENT, uniforms: this.#uniforms, depthTest: false, depthWrite: false }));
    mesh.frustumCulled = false;
    this.#scene.add(mesh);
  }

  /** Draws a scene with darker corners. */
  paint(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera): void {
    const { uSee, uBack, uSize, uFar } = this.#uniforms;
    renderer.getDrawingBufferSize(uSize.value);
    this.#target.setSize(uSize.value.x, uSize.value.y);
    renderer.setRenderTarget(this.#target);
    renderer.clear();
    renderer.render(scene, camera);
    uSee.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    uBack.value.copy(uSee.value).invert();
    uFar.value.set(camera.near, camera.far);
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(this.#scene, this.#camera);
  }
}

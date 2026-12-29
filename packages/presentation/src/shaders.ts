/**
 * The shaders of Version 1, without what no step needs yet. Lengths are metres in the city, and units of 3 m in the
 * textures, as in Version 1.
 */

import { SHIN, THIGH } from './models.js';
import { REAR_STEER } from './motion.js';

/** The number of a look in `iMat`. What is behind the point is a number of the thing itself, which makes it a little different. */
export const LOOK = {
  plain: 0, glassHouse: 1, shining: 2, marking: 3, dashes: 4, zebra: 5, water: 6, brickHouse: 7, woodHouse: 8, plasterHouse: 9,
  asphalt: 10, paving: 11, grass: 12, shingle: 13, wood: 15, concrete: 16, gravel: 17, soil: 18, brick: 19, siding: 20,
} as const;

/** For so many buildings, the shader knows how much light is in the windows. The number behind the point of `iMat` says which one it is. */
export const [HOUSES, HOUSES_ACROSS] = [4096, 64];

/** What people have on, and how they look: shared out by the number in `iScl.z`. */
export const [TROUSERS, SKINS, HAIRS] = [8, 5, 6];
/** Added to the colours of whoever holds an umbrella. */
export const HOLDS = TROUSERS * SKINS * HAIRS;
/** So many drops of rain are in the picture. */
export const DROPS = 1600;
const glsl = (x: number): string => x.toFixed(4);

/** The layers of the texture. */
export const [LAYERS, LAYER_SIZE] = [14, 1024];

/** Where a thing is: from the instance, or for the ground from the corner itself. */
const PLACE = `
in vec3 position,normal;
#ifdef GROUND
in vec3 iCol;in float iMat;in vec2 aAt;
#else
in vec3 iPos,iScl,iCol;in float iRot,iMat;
#endif
#ifdef TREE
in float aPart;in vec3 aUV;
#endif
vec3 turned(vec3 v,float a){float c=cos(a),s=sin(a);return vec3(c*v.x+s*v.z,v.y,c*v.z-s*v.x);}
#ifdef MOVING
// People, cars, buses and wagons. iScl: how large, how far the legs or the wheels have turned, and the colours, or how far the front wheels are turned to the left. iMat: how much somebody walks.
in vec4 aPaint,aJoint;
vec2 spin(vec2 v,float a){float c=cos(a),s=sin(a);return vec2(c*v.x-s*v.y,s*v.x+c*v.y);}
/** Version 1's way to walk: the thigh swings, and the knee folds while the leg goes to the front. */
vec2 leg(float f){float t=(sin(f)+.12*sin(2.*f))*.5*iMat;return vec2(t,t-(.06+.78*pow(max(0.,cos(f-.3)),1.4))*iMat);}
/** Turns a point, or with 0 a direction, around the joints of its part. */
vec3 bent(vec3 v,float point){
 int k=int(aJoint.w+.5);if(k==0&&iMat==0.)return v;
 vec2 at=aJoint.xy*point;
 // The right hand holds the umbrella.
 if(k==7&&iScl.z>=${glsl(HOLDS)})v.xy=at+spin(v.xy-at,.85);
 if(k==1||k>7){
  v.xy=at+spin(v.xy-at,-iScl.y);
  if(k>7){vec3 to=vec3(at,aJoint.z*point);v=to+turned(v-to,k==8?iScl.z:-iScl.z*${glsl(REAR_STEER)});}
 }
 else if(iMat>0.){
  vec2 l=leg(iScl.y),r=leg(iScl.y+3.14159),m=k==0?l:(k&1)==0?l:r;
  if(k==2||k==3)v.xy=at+spin(v.xy-at,m.x);
  else if(k==4||k==5)v.xy=at+vec2(0.,${glsl(THIGH)}*point)+spin(vec2(0.,-${glsl(THIGH)}*point),m.x)+spin(v.xy-at,m.y);
  else if(k==6)v.xy=at+spin(v.xy-at,-m.x*.8);
  else if(k==7&&iScl.z<${glsl(HOLDS)})v.xy=at+spin(v.xy-at,-m.x*.8);
  // The lower foot stands on the ground.
  v.y-=point*(${glsl(THIGH + SHIN)}-max(cos(l.x)*${glsl(THIGH)}+cos(l.y)*${glsl(SHIN)},cos(r.x)*${glsl(THIGH)}+cos(r.y)*${glsl(SHIN)}));
 }
 return v;}
#endif
vec3 place(){
#ifdef MOVING
 return turned(bent(position,1.)*iScl.x,iRot)+iPos;
#elif defined(GROUND)
 return position;
#else
 return turned(position*iScl,iRot)+iPos;
#endif
}`;

export const CITY_VERTEX = `precision highp float;precision highp int;precision highp sampler2DShadow;
${PLACE}
#ifdef MOVING
const vec3 SKIN[${SKINS}]=vec3[${SKINS}](vec3(.96,.8,.66),vec3(.86,.66,.5),vec3(.66,.46,.32),vec3(.45,.3,.2),vec3(.92,.74,.6));
const vec3 HAIR[${HAIRS}]=vec3[${HAIRS}](vec3(.07,.055,.05),vec3(.2,.12,.07),vec3(.36,.21,.11),vec3(.72,.54,.28),vec3(.5,.2,.09),vec3(.6,.59,.58));
const vec3 CLOTH[${TROUSERS}]=vec3[${TROUSERS}](vec3(.13,.17,.28),vec3(.2,.27,.42),vec3(.12,.12,.13),vec3(.3,.3,.32),vec3(.45,.38,.28),vec3(.24,.2,.16),vec3(.55,.52,.46),vec3(.18,.24,.2));
#endif
uniform mat4 projectionMatrix,viewMatrix,uShadowMatrix;uniform float uShadowPixel;
out vec3 vW,vN,vL,vC,vLN,vS;flat out float vM,vPart,vWide;flat out vec3 vT;out vec3 vUV;out float vSun;uniform sampler2DShadow uShadow;uniform vec3 uSunCol;
void main(){
 vC=iCol;vM=iMat;vLN=normal;vPart=0.;vUV=vec3(0.);vWide=1.;
 vec3 p=place(),n=normal;
#ifdef MOVING
 n=turned(bent(normal,0.),iRot);vL=vec3(0.);vT=vec3(1.,0.,0.);vPart=aPaint.w;vM=0.;
 int kind=int(aPaint.w+.5),code=int(iScl.z+.5);
 vC=aPaint.rgb*(kind==1||kind==2?iCol:kind==3?CLOTH[code%${TROUSERS}]:kind==4?SKIN[code/${TROUSERS}%${SKINS}]:kind==5?HAIR[code/${TROUSERS * SKINS}%${HAIRS}]:vec3(1.));
#elif defined(GROUND)
 vL=vec3(aAt,0.);vT=vec3(1.,0.,0.);
#ifdef STATION
 vL=vec3(aAt.x,aAt.y,aAt.x);vT=abs(normal.y)>.95?vec3(1.,0.,0.):normalize(vec3(normal.z,0.,-normal.x));
#endif
#else
 n=turned(normalize(normal/iScl),iRot);vL=(position+vec3(.5,0.,.5))*iScl;
 bool side=abs(normal.x)>abs(normal.z);vWide=side?iScl.z:iScl.x;
 vT=turned(side?vec3(0.,0.,1.):vec3(1.,0.,0.),iRot);
#endif
#ifdef TREE
 vPart=aPart;vUV=aUV;
#endif
 vW=p;vN=n;
 // A little in front of the surface, so that nothing throws a shadow on itself.
 vS=(uShadowMatrix*vec4(p+n*(.1+1.5*uShadowPixel),1.)).xyz;
#if defined(TREE) && !defined(SOLID)
 // Leaves lie over each other many times, so they look for the sun only at their corners.
 vSun=uSunCol.b>0.?texture(uShadow,vS*.5+.5-vec3(0.,0.,.0002)):0.;
#endif
 gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;

/** Softer near white, so that light pavements at noon keep their pattern, and a little more colour. */
const FINISH = `
vec3 finish(vec3 c){c=max(mix(vec3(dot(c,vec3(.299,.587,.114))),c,1.13),0.);vec3 x=max(c-.6,0.);return min(c,.6)+.38*(1.-exp(-x/.38));}`;

/** From the middle of the edge of a shadow to where it ends, in metres. */
const SOFT_EDGE = 0.3;

export const CITY_FRAGMENT = `precision highp float;precision highp int;precision highp sampler2DShadow;precision highp sampler2DArray;
in vec3 vW,vN,vL,vC,vLN,vS;flat in float vM,vPart,vWide;flat in vec3 vT;in vec3 vUV;in float vSun;
uniform vec3 uSun,uSunCol,uAbove,uBelow,uFog,cameraPosition;uniform float uLamps,uFogDensity,uShadowPixel;uniform highp sampler2D uWindows;
uniform sampler2DShadow uShadow;uniform sampler2DArray uTextures;uniform sampler2D uLampLight;uniform mat4 uLampMatrix;
#ifdef GROUND
uniform float uWet,uFall,uMirrored;uniform sampler2D uMirror;uniform mat4 uMirrorMatrix;
#endif
out vec4 o;
// How large one tile of each texture is, and how deep its bumps are.
const vec2 TILE[13]=vec2[13](vec2(4.),vec2(2.),vec2(3.),vec2(1.6),vec2(1.1),vec2(.8),vec2(3.),vec2(3.),vec2(5.),vec2(1.6),vec2(1.6),vec2(3.2,4.),vec2(2.5));
const float BUMP[13]=float[13](.5,.7,.9,1.,1.3,.8,.5,.8,1.,.9,1.,.7,.35);
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
/** 1 between a and b, with edges that are w wide. */
float box(float x,float a,float b,float w){return smoothstep(a-w,a+w,x)-smoothstep(b-w,b+w,x);}
// Version 1's soft edge: 12 looks at places in a circle, which is turned for every pixel of the picture. It is as wide in every size of the shadows.
const vec2 AROUND[12]=vec2[12](vec2(-.326,-.406),vec2(-.840,-.074),vec2(-.696,.457),vec2(-.203,.621),vec2(.962,-.195),vec2(.473,-.480),vec2(.519,.767),vec2(.185,-.893),vec2(.507,.064),vec2(.896,.412),vec2(-.322,-.933),vec2(-.792,-.598));
/** Four looks are enough in leaves, and from where the edge is not wider than a point or two of the screen. */
float sunlight(bool rough){
 vec3 p=vS*.5+.5;if(p.x<0.||p.x>1.||p.y<0.||p.y>1.||p.z>1.)return 1.;
 float wide=max(1.8,${SOFT_EDGE}/uShadowPixel)/float(textureSize(uShadow,0).x),a=hash(gl_FragCoord.xy)*6.283,c=cos(a),d=sin(a),s=0.;int n=rough?4:12;
 for(int i=0;i<n;i++)s+=texture(uShadow,vec3(p.xy+mat2(c,d,-d,c)*AROUND[i]*wide,p.z-.0002));
 return s/float(n);}
vec3 lampLight(vec3 at){vec4 p=uLampMatrix*vec4(at,1.);vec2 u=p.xy*.5+.5;if(u.x<0.||u.y<0.||u.x>1.||u.y>1.)return vec3(0.);return texture(uLampLight,u).rgb;}
${FINISH}
#ifdef GROUND
float cloud(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);}
/** Version 1's drops in a puddle: rings that grow, in two layers that are not in step. */
vec2 rings(vec2 p){vec2 g=vec2(0.);for(int k=0;k<2;k++){vec2 q=p*2.6+float(k)*17.3,c=floor(q),f=fract(q)-.5;
 float h=hash(c+float(k)*3.1);vec2 at=f-(vec2(fract(h*91.3),fract(h*57.7))-.5)*.45;
 float t=fract(uFall+h),r=length(at),R=t*.42;g+=at/max(r,1e-3)*sin((r-R)*45.)*smoothstep(.09,0.,abs(r-R))*(1.-t)*(1.-t);}
 return g*.5;}
#endif
void main(){
 float type=floor(vM+.001),seed=vM-type;int look=int(type);
 vec3 an=abs(vLN),n=normalize(vN),flatN=n;bool top=an.y>.9;
 vec2 uv=(top?vW.xz:vec2(an.x>an.z?vL.z:vL.x,vL.y/max(.2,sqrt(1.-min(n.y*n.y,1.)))))/3.;
 vec2 dx=dFdx(uv),dy=dFdy(uv);
 float far=length(vW-cameraPosition),fog=1.-exp(-far*far*uFogDensity*uFogDensity);
 vec3 base=vC,shine=vec3(0.),V=normalize(cameraPosition-vW);float gloss=0.,solid=0.,alpha=1.,leaf=0.;
 bool house=look==${LOOK.glassHouse}||(look>=${LOOK.brickHouse}&&look<=${LOOK.plasterHouse});
 int layer=look==${LOOK.gravel}&&!top?6:look>=10?look-10:look==${LOOK.water}?12:house?(top?7:look==${LOOK.glassHouse}?11:look==${LOOK.brickHouse}?9:look==${LOOK.woodHouse}?10:6):-1;
 if(house&&!top){
  // Whole windows from corner to corner, about 2.4 m apart, and one row for each floor.
  float across=max(1.,floor(vWide/2.4+.5))/vWide*3.;
  vec2 g=vec2(uv.x*across,vL.y/3.),c=floor(g),f=fract(g);
  vec2 fw=(abs(dx)+abs(dy))*vec2(across,1.),w=fw*.5+.002;float blur=smoothstep(.35,1.1,max(fw.x,fw.y));
  float hole=box(f.x,.2,.8,w.x)*box(f.y,.28,.82,w.y);
  float pane=box(f.x,.235,.765,w.x)*box(f.y,.31,.79,w.y)*(1.-box(f.x,.487,.513,w.x));
  float sill=box(f.x,.16,.84,w.x)*box(f.y,.235,.28,w.y)*(1.-blur);
  float under=box(f.x,.18,.82,w.x)*smoothstep(.06,.235,f.y)*(1.-smoothstep(.235-w.y,.235+w.y,f.y));
  hole=mix(hole,.324,blur);float win=mix(pane,.25,blur);solid=min(hole+sill,1.);
  float side=floor(dot(vLN,vec3(1.,2.,3.))+.5),h=hash(c+vec2(seed*91.7,side*13.1)),h2=hash(c.yx+seed*7.);
  base*=1.-.12*under*(1.-blur);
  base=mix(base,min(vC*1.18+.04,1.),sill);
  base=mix(base,look==${LOOK.woodHouse}?vec3(.93,.92,.88):vC*.42,hole);
  vec3 glass=vec3(.1,.135,.18)+uAbove*.14;
  float blind=step(.6,h2)*smoothstep(.79-.42*h-w.y,.79-.42*h+w.y,f.y)*(1.-blur);
  glass=mix(glass,vec3(.62,.6,.55)*(.88+.12*step(.5,fract(f.y*24.))),blind*.6);
  glass*=1.-.35*smoothstep(.66,.79,f.y)*(1.-blur);
  base=mix(base,glass,win);gloss=win;
  // As many windows shine as people in the building are awake.
  int home=int(seed*${HOUSES}.);float awake=texelFetch(uWindows,ivec2(home%${HOUSES_ACROSS},home/${HOUSES_ACROSS}),0).r;
  float lit=mix(step(h,awake),awake,blur);vec3 warm=mix(vec3(1.,.76,.42),vec3(.78,.88,1.),step(.72,h2));
  shine=warm*lit*uLamps*(.65+.55*hash(c*1.3+seed))*(1.-.35*blind)*(1.-.3*(1.-blur)*smoothstep(.6,.31,f.y))*win*1.2;
 }
#ifdef MOVING
 int kind=int(vPart+.5);
 if(kind==1)gloss=.3;
 else if(kind==6||kind==9){base=vec3(.05,.07,.09)+uAbove*.08;gloss=1.;if(kind==9)shine=vec3(1.,.86,.62)*uLamps*.75;}
 else if(kind==7||kind==8)shine=vC*uLamps*(kind==7?1.3:.9);
#endif
#ifdef PAINT
 // Paint on the road. aAt is metres along and across it.
 if(look==${LOOK.dashes}){float w=fwidth(vL.x)*.5+.01,d=abs(mod(vL.x,6.)-3.);alpha=1.-smoothstep(1.5-w,1.5+w,d);alpha=mix(alpha,.5,smoothstep(1.5,4.,w));}
 if(look==${LOOK.zebra}){float w=fwidth(vL.x)*.5+.01,d=abs(mod(vL.x,1.)-.5);alpha=1.-smoothstep(.27-w,.27+w,d);alpha=mix(alpha,.54,smoothstep(.2,.6,w));}
 if(alpha<.02)discard;
#endif
#ifdef SOLID
 // A tree far away: every bunch of leaves is one solid piece, in the middle colour of the textures.
 if(vPart>1.5){leaf=1.;base=vC*(vPart>2.5?.95:.92)*vUV.z*mix(vec3(.9,.95,1.),vec3(1.14,1.06,.8),seed)*mix(.86,1.16,smoothstep(-.4,.9,n.y));}
 else base=(vPart>.5?vec3(.62,.6,.56):vec3(.29,.23,.17))*vUV.z;
#elif defined(TREE)
 if(vPart>1.5){leaf=1.;bool needle=vPart>2.5;vec4 t=texture(uTextures,vec3(vUV.xy,needle?13.:4.));
  float lod=max(0.,log2(max(length(dFdx(vUV.xy)),length(dFdy(vUV.xy)))*${LAYER_SIZE}.));
  alpha=t.g*(1.+lod*(needle?.1:.16));alpha=clamp((alpha-.45)/max(fwidth(alpha),.02)+.5,0.,1.);if(alpha<.06)discard;
  base=vC*t.r*2.5*vUV.z*mix(vec3(.9,.95,1.),vec3(1.14,1.06,.8),seed)*mix(.86,1.16,smoothstep(-.4,.9,n.y));
  n=normalize(n+vec3(t.b-.5,0.,t.a-.5)*.9);}
 else{vec4 t=texture(uTextures,vec3(vUV.xy*vec2(1.,.9),5.));
  if(vPart>.5){float k=smoothstep(.5,.56,texture(uTextures,vec3(vUV.yx*vec2(1.3,.6),5.)).r);base=mix(vec3(.82,.8,.75),vec3(.13,.12,.11),k)*(.75+.5*t.r);}
  else base=vec3(.33,.26,.2)*t.r*2.1;
  base*=vUV.z;n=normalize(n+vT*(t.b-.5)*1.6);}
#endif
 if(layer>=0){
  // The whole triangle has the same layer, so the chip finds the right size of the texture by itself. That is faster than telling it.
  vec2 k=1./TILE[layer],q=uv*k;vec4 t;
  if(layer==12)t=.5*(texture(uTextures,vec3(q,12.))+texture(uTextures,vec3(q.yx*1.37,12.)));
  else t=texture(uTextures,vec3(q,float(layer)));
  // Large, soft spots, so that nobody sees where the texture begins again.
  float spots=texture(uTextures,vec3(uv*.043+seed,6.)).r*2.;
  float keep=1.-solid;vec3 c=base*t.r*2.*mix(1.,spots,.55);
  if(layer==9)c=mix(c,vec3(.66,.63,.58)*(.6+.5*t.r),t.g*.75);
  else if(layer==2)c*=mix(vec3(.86,1.,.9),vec3(1.16,1.02,.82),t.g);
  if(house&&!top)c*=1.-.22*(1.-smoothstep(0.,2.7,vL.y));
  if(layer==7)c=mix(c,vec3(dot(c,vec3(.333)))*1.08,.4);
  if(layer!=12)base=mix(base,c,keep);
  vec3 T=top?vec3(1.,0.,0.):vT,B=top?vec3(0.,0.,1.):cross(n,T);if(!top&&B.y<0.)B=-B;
  vec2 b=(t.ba*2.-1.-.00392)*BUMP[layer]*keep;n=normalize(n+T*b.x+B*b.y);
 }
#ifdef GROUND
 // Version 1's puddles: they fill where the ground is low, and it is dark and damp around them. Grass only gets wet.
 float pud=0.;vec3 level=flatN;bool lies=top&&uWet>.01&&look!=${LOOK.water};
 if(lies&&look!=${LOOK.grass}){
  vec2 at=vW.xz/3.;float low=.55*cloud(at*.42)+.3*cloud(at*1.1+7.)+.15*cloud(at*3.1+3.),from=mix(.98,.53,uWet)-(look==${LOOK.asphalt}?.05:0.),w=fwidth(low)+.026;
  pud=smoothstep(from,from+w,low);
  base*=mix(1.,.62,smoothstep(from-.1,from,low)*(1.-pud))*mix(1.,.3,pud);
  if(far<150.){vec2 r=rings(at)*pud*(1.-smoothstep(60.,150.,far));level=normalize(level+vec3(r.x,0.,r.y));}
  n=normalize(mix(n,level,pud));}
#endif
 float facing=max(dot(n,uSun),0.)*smoothstep(-.02,.06,dot(flatN,uSun)),sun;
#if defined(TREE) && !defined(SOLID)
 sun=vSun;
#else
 sun=uSunCol.b>0.&&(facing>0.||leaf>0.)?sunlight(leaf>0.||far>300.):0.;
#endif
 if(leaf>0.){facing=max((dot(n,uSun)+.55)/1.55,0.);sun=mix(.34,1.,sun);}
 vec3 around=mix(uBelow,uAbove,n.y*.5+.5),col=base*(around+uSunCol*facing*sun)+shine;
 if(uLamps>.01)col+=base*lampLight(vW+flatN*1.35)*7.*exp(-max(vW.y-.4,0.)*.28)*(top?1.:.7)*(leaf>0.?.7:1.);
 if(gloss>0.){vec3 r=reflect(-V,flatN);float edge=pow(1.-max(dot(V,flatN),0.),4.);
  col=mix(col,mix(uFog,uAbove*1.15,smoothstep(-.1,.7,r.y)),gloss*(.1+.55*edge));
  col+=uSunCol*pow(max(dot(r,uSun),0.),40.)*sun*.6*gloss;}
 if(leaf>0.)col+=base*vec3(1.2,1.25,.45)*uSunCol*pow(max(dot(-V,uSun),0.),3.)*sun*.8;
#ifdef GROUND
 if(lies){
  // What the mirror shows below this point. On wet stones without a puddle, it is smeared.
  float edge=pow(1.-max(dot(V,flatN),0.),4.);vec3 r=reflect(-V,level),seen=mix(uFog,uAbove*1.15,smoothstep(-.1,.7,r.y));
  if(uMirrored>0.){vec4 m=uMirrorMatrix*vec4(vW,1.);seen=mix(seen,textureLod(uMirror,m.xy/m.w*.5+.5+(level.xz-flatN.xz)*.04,1.+(1.-pud)*2.).rgb,uMirrored);}
  col=mix(col,col*.7+uFog*.15,uWet*.8*(1.-pud*.7));
  col=mix(col,seen,max(pud*(.28+.6*edge),look==${LOOK.grass}?0.:uWet*(.05+.4*edge)));
  col+=uSunCol*pow(max(dot(r,uSun),0.),pud>.5?120.:30.)*sun*(pud>.5?1.8:.4)*uWet;}
#endif
#ifdef STATION
 // The light of its own lamps.
 col+=base*vec3(1.25,.92,.56)*seed*uLamps*1.25;
#endif
#ifdef GLASS
 {float e=pow(1.-abs(dot(V,flatN)),3.);vec3 r=reflect(-V,flatN);
  col=mix(base*(uAbove+uSunCol*.35)*.7,mix(uFog,uAbove*1.3,smoothstep(-.1,.7,r.y)),.35+.5*e)+uSunCol*pow(max(dot(r,uSun),0.),60.)*.8+vec3(.5,.36,.18)*uLamps*.35;alpha=.2+.45*e;}
#endif
 if(look==${LOOK.shining})col=mix(col,vC*1.7,uLamps);
 if(look==${LOOK.water}){float edge=pow(1.-max(dot(V,n),0.),3.);col=mix(col,uFog*.9,.25+.6*edge);col+=uSunCol*pow(max(dot(reflect(-uSun,n),V),0.),60.)*sun;}
 o=vec4(finish(mix(col,uFog,fog)),alpha);
}`;

/** Version 1's rain: thin streaks in a box around what the camera looks at. They fall through the city, and the box only decides which ones are drawn. */
export const RAIN_VERTEX = `precision highp float;precision highp int;
uniform mat4 projectionMatrix,viewMatrix;uniform vec3 uCorner;uniform float uBox,uDrop;
float hash(float n){return fract(sin(n)*43758.5453);}
void main(){int k=gl_VertexID/6,c=gl_VertexID%6;float i=float(k)+1.;
 vec3 size=vec3(uBox,uBox*.45,uBox);
 vec3 at=uCorner+fract(vec3(hash(i*12.9898),hash(i*78.233)-uDrop,hash(i*37.719))-uCorner/size)*size;
 float side=c==0||c==3||c==5?-.5:.5,up=c==0||c==1||c==3?0.:1.;
 vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]);
 // Right in front of the camera, a drop would be a bar. All of its corners go out of the picture, because a single one would pull it into a large triangle.
 bool isNear=(viewMatrix*vec4(at,1.)).z>-uBox*.15;
 at+=right*side*uBox*.0005+vec3(.04,1.,.02)*up*uBox*.009;
 gl_Position=isNear?vec4(0.,0.,2.,1.):projectionMatrix*viewMatrix*vec4(at,1.);}`;
export const RAIN_FRAGMENT = `precision highp float;uniform vec3 uFog;uniform float uRain;out vec4 o;
void main(){o=vec4(uFog*.6+.22,.4*uRain);}`;

/** Only how far away everything is from the sun. */
export const SHADOW_VERTEX = `precision highp float;
${PLACE}
uniform mat4 projectionMatrix,viewMatrix;
void main(){gl_Position=projectionMatrix*viewMatrix*vec4(place(),1.);}`;
export const SHADOW_FRAGMENT = 'precision highp float;void main(){}';

/** The light of each lamp on the ground, seen from above. */
export const LAMP_VERTEX = `precision highp float;
in vec3 position;in vec3 iPos;uniform mat4 projectionMatrix,viewMatrix;uniform float uReach;out vec2 vAt;
void main(){vAt=position.xz*2.;gl_Position=projectionMatrix*viewMatrix*vec4(iPos+position*uReach,1.);}`;
export const LAMP_FRAGMENT = `precision highp float;in vec2 vAt;uniform vec3 uColour;out vec4 o;
void main(){float a=max(1.-length(vAt),0.);o=vec4(uColour*a*a,1.);}`;

/** Behind everything: a triangle that is larger than the picture. */
export const FULL_VERTEX = `precision highp float;
uniform mat4 projectionMatrix,viewMatrix;out vec3 vFar;
void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.-1.;
 vec4 at=inverse(projectionMatrix*viewMatrix)*vec4(p,1.,1.);vFar=at.xyz/at.w;gl_Position=vec4(p,1.,1.);}`;
export const SKY_FRAGMENT = `precision highp float;in vec3 vFar;out vec4 o;
uniform vec3 cameraPosition,uSunAt,uZenith,uFog,uSunShine;uniform float uStars;
${FINISH}
void main(){vec3 d=normalize(vFar-cameraPosition);
 vec3 c=mix(uFog,uZenith,pow(max(d.y,0.),.55));
 float s=max(dot(d,uSunAt),0.);c+=uSunShine*(pow(s,900.)*5.+pow(s,10.)*.22);
 float m=dot(d,normalize(vec3(-uSunAt.x,.15-uSunAt.y,uSunAt.z)));
 c+=vec3(.85,.88,1.)*smoothstep(.99935,.9997,m)*uStars+vec3(.15,.18,.3)*pow(max(m,0.),40.)*uStars;
 vec3 q=floor(d*260.);c+=vec3(step(.9978,fract(sin(dot(q,vec3(12.9898,78.233,37.719)))*43758.5453)))*uStars*smoothstep(0.,.25,d.y)*.8;
 o=vec4(finish(c),1.);}`;

/**
 * Paints one layer of the texture. Red is how light it is, with .5 as the colour of the thing itself; green is a mask for mortar,
 * dry grass or the shape of a leaf; blue and alpha are the slope of the surface.
 */
export const TEXTURE_FRAGMENT = `precision highp float;precision highp int;
uniform int uLayer;uniform float uSize;out vec4 o;
float h1(ivec2 p,int s){uint h=uint(p.x)*374761393u+uint(p.y)*668265263u+uint(s)*2246822519u;h=(h^(h>>13))*1274126177u;h^=h>>16;h*=2654435761u;h^=h>>15;return float(h&0xffffffu)/16777215.;}
ivec2 wrap(ivec2 p,ivec2 n){return ((p%n)+n)%n;}
float vn(vec2 u,ivec2 n,int s){vec2 p=u*vec2(n),f=fract(p);ivec2 i=ivec2(floor(p));f=f*f*f*(f*(f*6.-15.)+10.);
 return mix(mix(h1(wrap(i,n),s),h1(wrap(i+ivec2(1,0),n),s),f.x),mix(h1(wrap(i+ivec2(0,1),n),s),h1(wrap(i+ivec2(1,1),n),s),f.x),f.y);}
float fbm(vec2 u,ivec2 n,int oct,int s){float a=.5,r=0.,w=0.;for(int i=0;i<oct;i++){r+=a*vn(u,n,s+i);w+=a;a*=.55;n*=2;}return r/w;}
// nearest distance, edge distance, cell id
vec3 cell(vec2 u,int n,int s){vec2 p=u*float(n),f=fract(p);ivec2 i=ivec2(floor(p));float a=9.,b=9.,id=0.;
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ivec2 c=wrap(i+ivec2(x,y),ivec2(n));vec2 q=vec2(x,y)+.15+.7*vec2(h1(c,s),h1(c,s+1))-f;float d=length(q);
  if(d<a){b=a;a=d;id=h1(c,s+2);}else if(d<b)b=d;}return vec3(a,b-a,id);}
// running-bond tiles: x = joint mask (1 in joint), y = id, zw = local coords
vec4 bond(vec2 u,ivec2 n,vec2 j,float off,int s){vec2 p=u*vec2(n);float r=floor(p.y);p.x+=off*mod(r,2.);ivec2 i=wrap(ivec2(floor(p)),n);vec2 f=fract(p);vec2 e=min(f,1.-f);
 float m=1.-smoothstep(j.x*.5,j.x*1.3,e.x)*smoothstep(j.y*.5,j.y*1.3,e.y);return vec4(m,h1(i,s),f);}
// returns height, brightness, mask
vec3 mat(vec2 u){
 float fine=fbm(u,ivec2(64),4,90),lo=fbm(u,ivec2(3),5,40);
 // Asphalt
 if(uLayer==0){vec3 c=cell(u,110,1);float st=smoothstep(.55,.1,c.x);vec2 w=u+.03*vec2(fbm(u,ivec2(6),4,7),fbm(u,ivec2(6),4,17));
  float cr=(1.-smoothstep(.0,.014,abs(vn(w,ivec2(5),23)-.5)))*smoothstep(.5,.62,fbm(u,ivec2(3),3,31));
  return vec3(st*.5+fine*.3-cr*.5,.36+.17*st*c.z+.14*fine+.14*lo-.09*cr,0.);}
 // Paving stones
 if(uLayer==1){vec4 b=bond(u,ivec2(4),vec2(.018),0.,3);float pit=smoothstep(.7,.8,vn(u,ivec2(150),8));
  return vec3((1.-b.x)*1.6+fine*.35+b.y*.2-pit*.3,(.39+.1*b.y+.1*fine+.1*lo-.05*pit)*(1.-.45*b.x),0.);}
 // Grass
 if(uLayer==2){float a=vn(u,ivec2(190,60),1),b=vn(u,ivec2(60,190),2),c=vn(vec2(u.x+u.y,u.y-u.x),ivec2(140,50),3);float g=max(a*b*1.5,c*.8);float cl=fbm(u,ivec2(14),4,5);
  return vec3(g*1.3+cl*.8,.2+.36*g+.26*cl,smoothstep(.35,.65,lo));}
 // Shingles
 if(uLayer==3){vec4 b=bond(u,ivec2(10,14),vec2(.05,.001),.5,4);float lip=smoothstep(0.,.1,b.w);
  return vec3((1.-b.w)*1.4*lip-b.x*.5+fine*.35,(.37+.2*b.y+.14*fine)*(.5+.5*lip)*(1.-.4*b.x)*(1.06-.12*b.w),0.);}
 // A bunch of leaves
 if(uLayer==4){float L=.4,A=0.,h=0.;for(int i=0;i<64;i++){float f=float(i)/64.,r=.395*sqrt(h1(ivec2(i,0),1)),th=h1(ivec2(i,1),1)*6.2832,an=th+(h1(ivec2(i,2),1)-.5)*2.2,le=.105+.05*h1(ivec2(i,3),1);
   vec2 d=(u-.5-r*vec2(cos(th),sin(th)))/le;float a=dot(d,vec2(cos(an),sin(an)))+.5,b=dot(d,vec2(-sin(an),cos(an)));if(a<=0.||a>=1.)continue;
   float w=.34*pow(sin(3.14159*pow(a,.75)),.85)*(1.+.08*sin(a*40.));if(abs(b)<w){A=1.;float rib=smoothstep(.0,.035,abs(b)),vein=.5+.5*sin((a-abs(b)*.9)*38.);
    L=(.33+.24*h1(ivec2(i,4),1)+.035*vein+(b>0.?.05:0.))*(.62+.38*f)*(.85+.15*rib);h=f*1.5-b*b*5.;}}
  return vec3(h,L,A);}
 // Bark
 if(uLayer==5){float g=fbm(u,ivec2(28,3),5,1),r=abs(vn(u,ivec2(14,2),9)-.5)*2.;return vec3(g*1.4+r*.5,.22+.36*g+.2*r,0.);}
 // Concrete
 if(uLayer==6){float p=smoothstep(.76,.84,vn(u,ivec2(120),8));return vec3(fine*.4-p*.7,.3+.12*fine+.28*lo-.08*p,0.);}
 // Gravel on roofs
 if(uLayer==7){vec3 c=cell(u,120,1);float st=sqrt(max(0.,1.-c.x*c.x*1.6));return vec3(st*.5+fine*.3,.24+.13*st+.2*c.z+.12*lo,0.);}
 // Soil
 if(uLayer==8){vec2 w=u+vec2(0.,.05*fbm(u,ivec2(4),3,3));float s=fbm(w,ivec2(2,18),3,6);vec3 c=cell(u,17,12);float r=step(.72,c.z)*smoothstep(.1,.22,c.y);
  return vec3(fine*.8+s*.6+r*1.2,.2+.3*s+.2*fine+.17*r,0.);}
 // Bricks
 if(uLayer==9){vec4 b=bond(u,ivec2(8,24),vec2(.035,.1),.5,2);
  return vec3((1.-b.x)*1.5+fine*.5,mix(.31+.24*b.y+.16*fine+.05*lo,.45+.1*fine,b.x),b.x);}
 // Wooden siding
 if(uLayer==10){float r=u.y*16.,f=fract(r);int i=int(floor(r))&15;float g=fbm(u,ivec2(4,120),3,5),lip=smoothstep(0.,.14,f);
  return vec3((1.-f)*1.5*lip+g*.15,(.45+.06*h1(ivec2(i,3),1)+.06*g)*(.6+.4*lip),0.);}
 // Facade panels
 if(uLayer==11){vec4 b=bond(u,ivec2(4),vec2(.012,.01),0.,6);float st=fbm(u,ivec2(40,2),4,21);
  return vec3((1.-b.x)*1.3+fine*.2,(.36+.07*b.y+.06*fine+.07*lo+.12*st)*(1.-.35*b.x),0.);}
 // A fir branch
 if(uLayer==13){float L=.4,A=0.;float y=abs(u.y-.5),sg=u.y>.5?1.:0.;
  if(u.x<.97&&y<.03*(1.-u.x*.5)&&(y<.005||fract(u.x*62.-y*50.)<.55)){A=1.;L=.42;}
  for(int i=0;i<10;i++){float x=.03+float(i)*.092+.03*h1(ivec2(i,int(sg)),3),l=min((1.-x)*.78,.56)*(.8+.2*h1(ivec2(i,int(sg)),4));vec2 d=vec2(u.x-x,y),t=normalize(vec2(.66,.75));float a=dot(d,t),b=d.x*t.y-d.y*t.x;
   if(a>0.&&a<l&&abs(b)<.03*smoothstep(l,l*.75,a)+.002&&(abs(b)<.004||fract(a*64.-abs(b)*42.)<.6)){A=1.;L=.32+.3*a/l+.14*h1(ivec2(i,int(sg)+7),5)-(abs(b)<.004?.12:0.);}}
  if(u.x<.004||u.x>.985||y>.49)A=0.;return vec3(L*2.,L,A);}
 // Water
 return vec3(fbm(u,ivec2(7),5,2)*5.,.5,0.);}
void main(){vec2 u=gl_FragCoord.xy/uSize;float e=1./uSize;vec3 m=mat(u);
 vec2 g=vec2(m.x-mat(u+vec2(e,0.)).x,m.x-mat(u+vec2(0.,e)).x)*uSize/160.;
 g/=sqrt(1.+dot(g,g));
 o=vec4(clamp(m.y,0.,1.),m.z,g*.5+.5);}`;

/** Version 1's darker corners, where walls meet the ground and under trees ("ambient occlusion"): six looks around each point. */
export const CORNERS_FRAGMENT = `precision highp float;
uniform sampler2D uPicture;uniform highp sampler2D uDepth;uniform mat4 uSee,uBack;uniform vec2 uSize,uFar;out vec4 o;
float ahead(float d){float z=d*2.-1.;return 2.*uFar.x*uFar.y/(uFar.y+uFar.x-z*(uFar.y-uFar.x));}
void main(){
 vec2 uv=gl_FragCoord.xy/uSize;vec3 c=texture(uPicture,uv).rgb;float d=texture(uDepth,uv).r;
 vec4 h=uBack*vec4(vec3(uv,d)*2.-1.,1.);vec3 p=h.xyz/h.w,across=cross(dFdx(p),dFdy(p));
 if(d<.99999&&dot(across,across)>0.){
  vec3 n=normalize(across),t=normalize(cross(n,abs(n.y)<.9?vec3(0.,1.,0.):vec3(1.,0.,0.))),b=cross(n,t);
  float w=ahead(d),r=clamp(w*.012,.66,3.),turn=6.283*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))),dark=0.;
  for(int i=0;i<6;i++){
   float k=float(i)+.5,a=turn+k*2.39996,s=sqrt(k/6.);
   vec4 q=uSee*vec4(p+n*(.09+r*sqrt(1.-s*s)*.8)+(t*cos(a)+b*sin(a))*s*r,1.);
   float in_=q.w-ahead(texture(uDepth,q.xy/q.w*.5+.5).r);dark+=step(.06,in_)*(1.-smoothstep(r*.6,r*2.5,in_));}
  c*=1.-dark/6.*.75;}
 o=vec4(c,1.);}`;

/** Only what is bright, at half of the size. */
export const BRIGHT_FRAGMENT = `precision highp float;uniform sampler2D uPicture;uniform vec2 uSize;out vec4 o;
void main(){vec2 uv=gl_FragCoord.xy*2./uSize,e=1./uSize;vec3 c=.25*(texture(uPicture,uv+e).rgb+texture(uPicture,uv-e).rgb+texture(uPicture,uv+vec2(e.x,-e.y)).rgb+texture(uPicture,uv-vec2(e.x,-e.y)).rgb);
 o=vec4(c*smoothstep(.8,1.,max(c.r,max(c.g,c.b))),1.);}`;

/** The glow: the bright things in five sizes, one over the other. */
export const SPREAD_FRAGMENT = `precision highp float;uniform sampler2D uBright;uniform vec2 uSize;out vec4 o;
void main(){vec2 uv=gl_FragCoord.xy*4./uSize,e=2./uSize;vec3 b=vec3(0.);
 for(int i=1;i<6;i++){float l=float(i);vec2 s=e*exp2(l)*.75;b+=(textureLod(uBright,uv+s,l).rgb+textureLod(uBright,uv-s,l).rgb+textureLod(uBright,uv+vec2(s.x,-s.y),l).rgb+textureLod(uBright,uv-vec2(s.x,-s.y),l).rgb)*.25*(1.-l*.15);}
 o=vec4(b*.5,1.);}`;

/** How much of the blur is at a height of the picture. */
const EDGES = 'float edges(float y){return smoothstep(.12,.48,abs(y-.5));}';

/** The blurred edges of the picture, at half of the size. */
export const SOFT_FRAGMENT = `precision highp float;uniform sampler2D uPicture;uniform vec2 uSize;uniform float uBlur;out vec4 o;
${EDGES}
void main(){vec2 uv=gl_FragCoord.xy*2./uSize;float r=edges(uv.y)*uBlur;vec3 c=texture(uPicture,uv).rgb;
 if(r>0.){for(int i=1;i<24;i++){float k=float(i),a=k*2.39996;c+=texture(uPicture,uv+vec2(cos(a)*uSize.y/uSize.x,sin(a))*sqrt(k/24.)*r).rgb;}c/=24.;}
 o=vec4(c,1.);}`;

/** Everything together, on the canvas. Like Version 1, a lens also makes the four corners of the picture darker. */
export const LENS_FRAGMENT = `precision highp float;uniform sampler2D uPicture,uSpread,uSoft;uniform vec2 uSize;uniform float uBlur,uGlow;out vec4 o;
${EDGES}
void main(){vec2 uv=gl_FragCoord.xy/uSize;vec3 c=texture(uPicture,uv).rgb;
 if(uBlur>0.)c=mix(c,texture(uSoft,uv).rgb,smoothstep(0.,1.5/uSize.y,edges(uv.y)*uBlur));
 if(uGlow>0.)c+=texture(uSpread,uv).rgb*2.*uGlow;
 if(uBlur>0.)c*=1.-.28*pow(length(uv-.5)*1.25,2.2);
 o=vec4(c,1.);}`;

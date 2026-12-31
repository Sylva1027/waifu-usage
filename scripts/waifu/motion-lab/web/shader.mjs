import { fiberShader } from "./fiber.mjs";
import { lapShader } from "./lap.mjs";
import { kneeCode } from "./knee.mjs";
// Compile only known graph operations. Parameter values never become arbitrary source text.
function graphCode({ nodes, xyz }, id) {
  const expr = ["p.x", "p.y", "p.z"],
    body = [];
  for (const [op, a, b] of nodes) {
    const l = expr[a],
      r = expr[b];
    const val = {
      constant: Number(a).toExponential(9),
      param: `params[${Number(a)}]`,
      ADD: `${l}+${r}`,
      SUBTRACT: `${l}-${r}`,
      MULTIPLY: `${l}*${r}`,
      POWER: `pow(max(${l},0.),${r})`,
      SINE: `sin(${l})`,
      ABSOLUTE: `abs(${l})`,
      SQRT: `sqrt(max(0.,${l}))`,
      MINIMUM: `min(${l},${r})`,
      MAXIMUM: `max(${l},${r})`,
    }[op];
    if (!val) throw Error("Unknown deformation primitive");
    const key = "v" + expr.length;
    body.push("float " + key + "=" + val + ";");
    expr.push(key);
  }
  return `if((flags & ${1 << id})!=0){${body.join("\n")} p+=vec3(${xyz.map((j) => expr[j]).join(",")});}`;
}
const head = `#version 300 es
precision highp float;
precision highp int;
`;
const project = `
uniform vec3 R,U,center;
uniform vec2 scale,pan;
out vec3 base,att;
vec4 project(vec3 v){
 vec3 q=v-center;
 return vec4((vec2(dot(R,q),dot(U,q))-pan)*scale,-dot(cross(R,U),q)/19.,1.);
}
vec3 rotate3(vec4 q,vec3 p){return p+2.*cross(q.xyz,cross(q.xyz,p)+q.w*p);}
`;
export const faceVertex =
  head +
  project +
  `
layout(location=0) in vec3 pos;
layout(location=2) in vec3 rgb;
uniform vec4 headQ,headT;
void main(){
 gl_Position=project(rotate3(headQ,pos*headT.w)+headT.xyz);
 base=rgb;att=vec3(0.);
}`;
export function fragment(pigments) {
  return (
    head +
    pigments.glsl +
    `
uniform int mode;
uniform vec3 flatColor;
in vec3 base,att;
out vec4 color;
vec3 sRGB(vec3 x){return mix(12.92*x,1.055*pow(max(x,vec3(0.)),vec3(1./2.4))-.055,step(.0031308,x));}
void main(){
 vec3 c=mode==7?base:palette(base,att,mode,flatColor);
 color=vec4(sRGB(clamp(c,0.,1.)),1.);
}`
  );
}
export function vertex(rig, rank, fiber, exact = false) {
  const bones = rig.bones.length;
  if (rank % 4) throw Error("Invalid field width");
  const body =
    head +
    project +
    `
layout(location=0) in ivec4 rest;
layout(location=1) in vec2 weight;
layout(location=2) in vec3 tint;
layout(location=3) in vec3 attr;
uniform highp sampler2D lookup,morph,weights;
uniform highp usampler2D blade;
uniform vec4 bone[${bones * 2}];
uniform float params[${rig.uniforms}];
uniform vec3 tailCenter;
uniform vec4 tailMap[3];
out vec3 world;
ivec2 uv(int i){return ivec2(i&2047,i>>11);}
vec4 mulq(vec4 a,vec4 b){
 return vec4(a.w*b.xyz+b.w*a.xyz+cross(a.xyz,b.xyz),a.w*b.w-dot(a.xyz,b.xyz));
}
vec4 trans(vec4 t,vec4 q){return vec4(t.xyz*q.w+cross(t.xyz,q.xyz),-dot(t.xyz,q.xyz));}
${rig.lap && !exact ? lapShader : ""}
${
  fiber
    ? fiberShader(fiber)
    : `vec3 tailPoint(int j){
 vec3 r=tailCenter;
 for(int k=0;k<${rank / 4};k++){
   uvec2 m=texelFetch(blade,uv(j*${rank / 4}+k),0).xy;
   ivec2 a=ivec2(m);
   vec4 d=vec4((a.x<<16)>>16,a.x>>16,(a.y<<16)>>16,a.y>>16)*(1./32767.);
   r+=vec3(dot(d,texelFetch(weights,ivec2(k,0),0)),dot(d,texelFetch(weights,ivec2(k,1),0)),dot(d,texelFetch(weights,ivec2(k,2),0)));
 }
 vec4 e=vec4(r,1.);
 return vec3(dot(tailMap[0],e),dot(tailMap[1],e),dot(tailMap[2],e));
}`
}
vec3 deform(ivec4 joints,vec3 p){
 vec4 qa=bone[2*joints.x],ta=bone[2*joints.x+1];
 if(joints.w==0)return rotate3(qa,p*ta.w)+ta.xyz;
 vec4 qb=bone[2*joints.y],tb=bone[2*joints.y+1];
 if(joints.w==1)return weight.x*(rotate3(qa,p*ta.w)+ta.xyz)+weight.y*(rotate3(qb,p*tb.w)+tb.xyz);
 vec4 qc=bone[2*joints.z],tc=bone[2*joints.z+1];
 vec3 w=vec3(weight,max(0.,1.-weight.x-weight.y));
 vec4 first=w.x!=0.?qa:(w.y!=0.?qb:qc);
 if(dot(first,qb)<0.)qb=-qb;
 if(dot(first,qc)<0.)qc=-qc;
 vec4 b=w.x*qa+w.y*qb+w.z*qc;
 vec4 d=w.x*trans(ta,qa)+w.y*trans(tb,qb)+w.z*trans(tc,qc);
 float inv=inversesqrt(dot(b,b));
 vec4 q=inv*b;
 return rotate3(q,p*dot(w,vec3(ta.w,tb.w,tc.w)))+mulq(d*inv,vec4(-q.xyz,q.w)).xyz;
}
void main(){
 int i=3*rest.w;
 vec4 desc=texelFetch(lookup,uv(i),0);
 ivec4 joints=ivec4(texelFetch(lookup,uv(i+1),0));
 ivec4 cell=ivec4(texelFetch(lookup,uv(i+2),0));
 int flags=cell.x;
 vec3 p=vec3(rest.xyz)*desc.w+desc.xyz;
 if((flags&65536)!=0)p+=texelFetch(morph,uv(gl_VertexID+cell.y),0).xyz;
 if(joints.w==3)p=tailPoint(gl_VertexID+cell.w);
 else p=deform(joints,p);
 ${rig.ops.map(graphCode).join("\n")}
 ${rig.lap ? (exact ? "if((flags&524288)!=0)p=contact(p,vec3(rest.xyz)*desc.w+desc.xyz,gl_VertexID+cell.z,flags);" : "if((flags&524288)!=0&&support[2].x>0.)p=lift(p,gl_VertexID+cell.z);") : ""}
 if((flags&131072)!=0)p+=texelFetch(morph,uv(gl_VertexID+cell.z),0).xyz;
 if((flags&262144)!=0)p=vec3(0.);
 world=p;
 gl_Position=project(p);
 base=tint;att=attr;
}`;
  if (!rig.lap || !exact) return body;
  const pos = body.indexOf("void main()");
  const skin = body.slice(body.indexOf("vec3 deform("), pos);
  const knee = rig.ops.map((g, i) => ([0, 1, 2, 3, 7, 9].includes(i) ? graphCode(g, i) : "")).join("\n");
  return body.slice(0, pos) + kneeCode(rig, knee, skin) + "\n" + body.slice(pos);
}
export function program(g, v, f, capture = false) {
  const p = g.createProgram();
  for (const [type, txt] of [
    [g.VERTEX_SHADER, v],
    [g.FRAGMENT_SHADER, f],
  ]) {
    const s = g.createShader(type);
    g.shaderSource(s, txt);
    g.compileShader(s);
    g.attachShader(p, s);
    g.deleteShader(s);
  }
  if (capture) g.transformFeedbackVaryings(p, ["world"], g.INTERLEAVED_ATTRIBS);
  g.linkProgram(p);
  if (!g.getProgramParameter(p, g.LINK_STATUS))
    throw Error(
      g.getProgramInfoLog(p) +
        " " +
        g
          .getAttachedShaders(p)
          .map((sh) => g.getShaderInfoLog(sh))
          .join(" "),
    );
  const loc = {};
  for (let i = 0; i < g.getProgramParameter(p, g.ACTIVE_UNIFORMS); i++) {
    const name = g.getActiveUniform(p, i).name.replace("[0]", "");
    loc[name] = g.getUniformLocation(p, name);
  }
  return { p, ...loc };
}

// The active local knee frame and a single supported skirt template replace per-frame displacements.
export function lapData(rig, rest) {
  const batch = new Float32Array(Math.ceil(rest.length / 3 / 2048) * 8192);
  const map = new Map();
  let first = 0;
  for (const [id, type] of rig.lap) {
    const [start, n] = rig.objects[id];
    map.set(id, first - start);
    for (let i = 0; i < n; i++, first++) {
      for (let c = 0; c < 3; c++) batch[4 * first + c] = rest[3 * first + c] / 16384;
      batch[4 * first + 3] = type === 1 ? Math.floor((i % 520) / 40) / 12 : type === 2 ? 1 : -1;
    }
  }
  const args = new Float32Array(12);
  function set(range, t) {
    args[8] = 0;
    if (Array.isArray(range?.[0])) range = range.find(([a, v]) => t > a - 1 && t < a + v.length);
    if (!range) return args;
    const [start, values] = range;
    const a = Math.floor(t - start),
      u = t - start - a;
    if (a < -1 || a >= values.length) return args;
    const x = values[Math.max(0, a)],
      y = values[Math.min(values.length - 1, a + 1)];
    for (let j = 0; j < 8; j++) args[j] = x[j] + u * (y[j] - x[j]);
    args[8] = (values[a]?.[8] || 0) * (1 - u) + (values[a + 1]?.[8] || 0) * u;
    return args;
  }
  return { batch, map, set };
}
export const lapShader = `
uniform highp sampler2D referenceLap;
uniform vec4 support[3];
float ease(float a,float b,float x){
 float t=clamp((x-a)/(b-a),0.,1.);
 return t*t*(3.-2.*t);
}
vec3 lift(vec3 source,int index){
 vec3 centre=support[0].xyz;
 float d=support[0].w,e=support[1].x;
 float L=support[1].y,H=support[1].z,D=support[1].w,S=support[2].x;
 vec2 ahead=vec2(d,e),side=vec2(e,-d);
 vec4 ref=texelFetch(referenceLap,uv(index),0);
 if(ref.w>=0.){
   vec2 r=source.xy-centre.xy;
   float v=dot(r,ahead),l=dot(r,side);
   float goal=centre.z+.135-.493*ref.w+.022*cos(l*13.);
   float k=ease(-.095,.30,v)*ease(.04,.96,ref.w)*S;
   return source+k*vec3(ahead*clamp(.41-v,0.,.093),min(0.,goal-source.z));
 }
 float v=ref.x,l=ref.y,h=ref.z;
 float mixValue=S*ease(-.12,.32,v)*(1.-.83*ease(.57,1.,abs(l)));
 float x=v+(L-.75)*ease(.08,.94,v)*.82;
 float z=max(-.18,H+clamp(l/.45,-1.,1.)*D*.48);
 float width=1.-.88*ease(.48,.88,abs(l));
 float y=h+width*((z+.114)*ease(.18,L-.035,x)-(.20+.185*ease(-.04,.54,z))*ease(L+.145,L+.59,x)+.028*cos(l*12.)*ease(.07,L-.07,x));
 return mix(source,centre+vec3(ahead*x+side*l,y),mixValue);
}`;

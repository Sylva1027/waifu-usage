// The authored modifier interpolates *offsets* between adjacent support frames.
// Reconstruct both endpoints locally from only 3 joints and 2 shared morphs.
import { sample } from "./motion.mjs";
import { lapShader } from "./lap.mjs";

export function knee(rig, bank, lap) {
  const joints = rig.objects[rig.lap[0][0]][7];
  if (joints.length !== 3 || !rig.lap.every(([k]) => String(rig.objects[k][7]) === String(joints)))
    throw Error("Knee rig differs");
  const args = new Float32Array(24),
    bones = new Float32Array(48),
    params = new Float32Array(2 * rig.uniforms);
  const height = lap.batch.length / 8192;
  let prepared;
  function shapes(pose, upload) {
    const ids = new Map(pose.meta.changes.map(([k, v]) => [k, v]));
    const ref = rig.lap.map(([id]) => ids.get(id));
    const signature = JSON.stringify(ref);
    if (signature === prepared) return;
    const pixels = new Float32Array(2 * height * 8192);
    let n = 0;
    for (const [i, [id]] of rig.lap.entries()) {
      const spec = ref[i];
      if (spec.length !== 2 || spec[0][1] !== 0 || spec[1][1] !== 1) throw Error("Unsupported knee expression");
      const len = rig.objects[id][1];
      for (let j = 0; j < 2; j++) {
        const y = bank[spec[j][0]];
        if (y.length !== 3 * len) throw Error("Wrong knee shape");
        for (let a = 0, b = j * height * 8192 + 4 * n; a < y.length; b += 4) {
          pixels[b] = y[a++] / 32767;
          pixels[b + 1] = y[a++] / 32767;
          pixels[b + 2] = y[a++] / 32767;
        }
      }
      n += len;
    }
    upload(pixels, 2 * height, height);
    prepared = signature;
  }
  function endpoint(pose, t, j) {
    const ix = { number: t };
    const out = sample(rig, pose, ix, ix, 0);
    args.set(lap.set(pose.meta.lap, t), 12 * j);
    args[12 * j + 9] = out.shapes[0];
    args[12 * j + 10] = out.shapes[1];
    params.set(out.params, rig.uniforms * j);
    for (let k = 0; k < 3; k++) bones.set(out.bones.subarray(joints[k] * 8, joints[k] * 8 + 8), 24 * j + 8 * k);
  }
  function bind(g, mesh, pose, t, texture) {
    args[8] = args[20] = args[11] = 0;
    const ranges = pose.meta.lap;
    const region = Array.isArray(ranges?.[0]) ? ranges.find(([a, v]) => t > a - 1 && t < a + v.length) : ranges;
    if (region && t > region[0] - 1 && t < region[0] + region[1].length) {
      const i = Math.floor(t);
      if (t - i < 1e-6 || i + 1 - t < 1e-6) {
        args.set(lap.set(region, Math.round(t)), 0);
        args[11] = 0;
      } else {
        shapes(pose, texture);
        endpoint(pose, i, 0);
        endpoint(pose, i + 1, 1);
        args[11] = t - i;
        g.uniform4fv(mesh.kneeBones, bones);
        g.uniform1fv(mesh.kneeParams, params);
      }
    }
    g.uniform4fv(mesh.support, args);
  }
  return { bind };
}

export function kneeCode(rig, graphs, skin) {
  const endpointSkin = skin.replace("deform(", "supportSkin(").replaceAll("bone[", "kneeBones[");
  const expr = graphs.replaceAll(/params\[(\d+)\]/g, "kneeParams[slot+$1]");
  const body = lapShader
    .replace("support[3]", "support[6]")
    .replace("int index)", "int index,int j)")
    .replaceAll(/support\[([0-2])\]/g, "support[3*j+$1]");
  return (
    body +
    `
uniform vec4 kneeBones[12];
uniform float kneeParams[${rig.uniforms * 2}];
${endpointSkin}
vec3 beforeSupport(vec3 p,int slot,int flags){
 ${expr}
 return p;
}
vec3 contact(vec3 current,vec3 anchor,int ix,int flags){
 float f=support[2].w;
 if(f==0.)return support[2].x==0.?current:lift(current,ix,0);
 ivec2 a=uv(ix),stepRow=ivec2(0,textureSize(referenceLap,0).y/3);
 vec3 l=texelFetch(referenceLap,a+stepRow,0).xyz;
 vec3 r=texelFetch(referenceLap,a+2*stepRow,0).xyz;
 for(int j=0;j<2;j++){
   vec4 c=support[3*j+2];
   if(c.x>0.){
     vec3 p=anchor+l*c.y+r*c.z;
     p=supportSkin(ivec4(j*3,j*3+1,j*3+2,2),p);
     p=beforeSupport(p,j*${rig.uniforms},flags);
     current+=(lift(p,ix,j)-p)*(j==0?1.-f:f);
   }
 }
 return current;
}`
  );
}

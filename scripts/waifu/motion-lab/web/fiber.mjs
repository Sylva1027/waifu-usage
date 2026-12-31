// Cross-section coefficients for two concentric shells. Transform only 2.9k localized
// basis rows per sample. The detail modes are shared over the lifetime of the character.
export function fiberData({ meta: { rank, stations, vmax }, arrays: { rows, modes, s } }) {
  const count = stations.reduce((n, a) => n + 2 * a[2], 0);
  const block = 20;
  const short = new Int16Array(Math.ceil((count * block) / 8192) * 8192);
  const basis = new Float32Array(rows.length);
  let r = 0,
    k = 0;
  for (const [first, second, n, d] of stations) {
    if (d > 16 || r > 32767) throw Error("Unsupported station");
    for (let j = 0; j < 2 * n; j++) {
      const i = (j >= n ? second + j - n : first + j) * block;
      short[i] = r;
      short[i + 1] = d;
      short[i + 4] = vmax;
      for (let c = 1; c < d; c++) short[i + 4 + c] = modes[k++];
    }
    for (let c = r; c < r + d; c++) for (let j = c * rank; j < (c + 1) * rank; j++) basis[j] = rows[j] * s[c] * vmax;
    r += d;
  }
  if (r !== s.length || k !== modes.length) throw Error("Unconsumed station data");
  const position = new Float32Array(Math.ceil(r / 2048) * 8192);
  function apply(w) {
    for (let i = 0, p = 0; i < r; i++) {
      let x = 0,
        y = 0,
        z = 0;
      for (let j = 0; j < rank; j++, p++) {
        const b = basis[p];
        x += w[j] * b;
        y += w[j + rank] * b;
        z += w[j + rank * 2] * b;
      }
      position[i * 4] = x;
      position[i * 4 + 1] = y;
      position[i * 4 + 2] = z;
    }
    return position;
  }
  return { short, position, apply, basis, rank, count: r };
}
export const fiberShader = (vmax) => `
vec3 tailPoint(int j){
 int base=j*5;
 uint word=texelFetch(blade,uv(base),0).x;
 int first=int(word&65535u);
 int d=int(word>>16);
 vec3 r=tailCenter;
 for(int k=0;k<d;k+=4){
   ivec2 a=ivec2(texelFetch(blade,uv(base+1+(k>>2)),0).xy);
   vec4 w=vec4((a.x<<16)>>16,a.x>>16,(a.y<<16)>>16,a.y>>16)*(1./${Number(vmax)}.);
   for(int c=0;c<4;c++)r+=w[c]*texelFetch(weights,uv(first+k+c),0).xyz;
 }
 vec4 e=vec4(r,1.);
 return vec3(dot(tailMap[0],e),dot(tailMap[1],e),dot(tailMap[2],e));
}`;

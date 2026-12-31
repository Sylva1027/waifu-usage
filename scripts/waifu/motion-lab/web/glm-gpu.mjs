// Transform feedback feeds the unchanged GLM material and edge passes. Each
// patch has a shared reference and independent ranks for position and normal.
const vertex = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in ivec4 xyz;
layout(location=1) in ivec4 ijk;
uniform highp usampler2D shapes;
uniform highp usampler2D addresses;
uniform highp usampler2D patchSlots;
uniform highp sampler2D controls;
out vec3 resultP;
out vec3 resultN;
ivec2 uv(int p){return ivec2(p&2047,p>>11);}
vec3 vec10(uint u){
  int a=int(u);
  return vec3((a<<22)>>22,(a<<12)>>22,(a<<2)>>22);
}
#ifdef GROUPED
vec3 readAtom(int base,int lane,uint code){
  int x=int((code>>8u)&15u),y=int((code>>4u)&15u),z=int(code&15u);
  int bits=x+y+z,offset=lane*bits;
  int at=base+int(code>>12u)+(offset>>5);
  int r=at&3,s=offset&31;
  uvec4 w=texelFetch(shapes,uv(at>>2),0);
  uint v=w[r]>>uint(s);
  if(s+bits>32){
    uint h;
    if(r==3)h=texelFetch(shapes,uv((at>>2)+1),0).x;
    else h=w[(r+1)&3];
    v|=h<<uint(32-s);
  }
  int word=int(v);
  return vec3((word<<(32-x))>>(32-x),(word<<(32-x-y))>>(32-y),(word<<(32-bits))>>(32-z));
}
#endif
vec3 turn(vec4 q,vec3 p){
  return p+2.*cross(q.xyz,cross(q.xyz,p)+q.w*p);
}
void main(){
  ivec4 record=ivec4(texelFetch(addresses,uv(xyz.w),0));
  int a=record.w;
#ifdef GROUPED
  int localId=gl_VertexID-(record.y>>8);
  int correction=record.z>>8;
  record.y&=255;
  record.z&=255;
  int rank=record.y+record.z;
  int start=record.x+(localId>>5)*((rank+3)&~3);
#else
  int rank=record.y+record.z;
  int start=record.x+ijk.w*rank;
#endif
  vec4 q=texelFetch(controls,uv(a),0);
  vec3 t=texelFetch(controls,uv(a+1),0).xyz;
  vec3 p=vec3(xyz.xyz)/4096.;
  vec3 n=vec3(ijk.xyz)/32767.;
  for(int k=0;k<rank;k+=4){
     vec4 w=texelFetch(controls,uv(a+2+(k>>2)),0);
     int offset=start+k;
     uvec4 v=texelFetch(shapes,uv(offset>>2),0);
#ifdef GROUPED
     for(int j=0;j<4;j++){
        vec3 value=readAtom(record.x,localId&31,max(v[j],273u))*w[j];
        if(k+j<record.y)p+=value;
        else if(k+j<rank)n+=value;
     }
#else
     int r=offset&3;
     if(r!=0){
        uvec4 z=texelFetch(shapes,uv((offset>>2)+1),0);
        if(r==1)v=uvec4(v.yzw,z.x);
        if(r==2)v=uvec4(v.zw,z.xy);
        if(r==3)v=uvec4(v.w,z.xyz);
     }
     for(int j=0;j<4;j++){
        vec3 value=vec10(v[j])*w[j];
        if(k+j<record.y)p+=value;
        else if(k+j<rank)n+=value;
     }
#endif
  }
#ifdef GROUPED
  int s=ijk.w&65535;
  if(s>0)s=correction+2*(s-1);
#else
  int s=int(texelFetch(patchSlots,uv(gl_VertexID>>2),0)[gl_VertexID&3]);
#endif
  if(s>0){
    p+=texelFetch(controls,uv(s),0).xyz;
    n+=texelFetch(controls,uv(s+1),0).xyz;
  }
  resultP=turn(q,p)+t;
  resultN=normalize(turn(q,n));
  gl_Position=vec4(0.,0.,0.,1.);
  gl_PointSize=1.;
}`;
const frag = `#version 300 es
precision highp float;
out vec4 c;
void main(){c=vec4(1.);}`;

export function prepare(g, model, packed, grouped = false) {
  const list = [];
  function make(k) {
    const o = g["create" + k]();
    list.push(() => g["delete" + k](o));
    return o;
  }
  const program = make("Program");
  const vs = grouped ? vertex.replace("#version 300 es", "#version 300 es\n#define GROUPED") : vertex;
  for (const [kind, src] of [
    [g.VERTEX_SHADER, vs],
    [g.FRAGMENT_SHADER, frag],
  ]) {
    const shader = g.createShader(kind);
    g.shaderSource(shader, src);
    g.compileShader(shader);
    if (!g.getShaderParameter(shader, g.COMPILE_STATUS)) throw Error("GLM compiler " + g.getShaderInfoLog(shader));
    g.attachShader(program, shader);
    g.deleteShader(shader);
  }
  g.transformFeedbackVaryings(program, ["resultP", "resultN"], g.INTERLEAVED_ATTRIBS);
  g.linkProgram(program);
  if (!g.getProgramParameter(program, g.LINK_STATUS)) throw Error(g.getProgramInfoLog(program));
  g.useProgram(program);
  const vao = make("VertexArray"),
    buf = make("Buffer"),
    feedback = make("TransformFeedback");
  g.bindVertexArray(vao);
  g.bindBuffer(g.ARRAY_BUFFER, buf);
  g.bufferData(g.ARRAY_BUFFER, model.input, g.STATIC_DRAW);
  for (let k = 0; k < 2; k++) {
    g.enableVertexAttribArray(k);
    g.vertexAttribIPointer(k, 4, g.SHORT, 16, k * 8);
  }
  g.bindVertexArray(null);
  g.bindBuffer(g.ARRAY_BUFFER, null);
  const tex = g.TEXTURE_2D,
    maps = [];
  const flags = [g.UNPACK_FLIP_Y_WEBGL, g.UNPACK_PREMULTIPLY_ALPHA_WEBGL],
    states = flags.map((k) => g.getParameter(k));
  for (const k of flags) g.pixelStorei(k, false);
  function texture(slot, name, data, integer = true) {
    const t = make("Texture");
    const height = Math.ceil(data.length / 8192);
    if (height > g.getParameter(g.MAX_TEXTURE_SIZE)) throw RangeError("Texture limit " + name);
    const src = data.length === height * 8192 ? data : new data.constructor(height * 8192);
    if (src !== data) src.set(data);
    g.activeTexture(g.TEXTURE0 + slot);
    g.bindTexture(tex, t);
    g.texImage2D(
      tex,
      0,
      integer ? g.RGBA32UI : g.RGBA32F,
      2048,
      height,
      0,
      integer ? g.RGBA_INTEGER : g.RGBA,
      integer ? g.UNSIGNED_INT : g.FLOAT,
      src,
    );
    g.texParameteri(tex, g.TEXTURE_MAG_FILTER, g.NEAREST);
    g.texParameteri(tex, g.TEXTURE_MIN_FILTER, g.NEAREST);
    g.uniform1i(g.getUniformLocation(program, name), slot);
    maps.push([slot, t]);
    return src.byteLength;
  }
  const bytes =
    texture(13, "shapes", packed) +
    texture(14, "addresses", model.addresses) +
    (grouped ? 0 : texture(15, "patchSlots", model.slotMap)) +
    texture(12, "controls", model.control, false) +
    model.input.byteLength;
  for (const [i, k] of flags.entries()) g.pixelStorei(k, states[i]);
  g.activeTexture(g.TEXTURE0);
  g.useProgram(null);
  if (g.getError()) throw Error("Failed to initialize GLM streams");
  const uploads = { draws: 0, bytes: 0, calls: 0, original: 0 };
  function apply(data, index, buffer) {
    const rows = model.upload(data, index);
    g.useProgram(program);
    for (const [slot, t] of maps) {
      g.activeTexture(g.TEXTURE0 + slot);
      g.bindTexture(tex, t);
    }
    for (const k of flags) g.pixelStorei(k, false);
    const full = Math.ceil(model.step / 2048);
    g.texSubImage2D(tex, 0, 0, 0, 2048, full, g.RGBA, g.FLOAT, rows);
    uploads.draws++;
    uploads.calls++;
    uploads.bytes += full * 32768;
    uploads.original += rows.byteLength;
    for (let i = full; i < model.high.length; i++) {
      const x = model.low[i],
        n = model.high[i] - x;
      if (n <= 0) continue;
      g.texSubImage2D(tex, 0, x, i, n, 1, g.RGBA, g.FLOAT, rows, 4 * (i * 2048 + x));
      uploads.bytes += n * 16;
      uploads.calls++;
    }
    g.activeTexture(g.TEXTURE0);
    g.bindVertexArray(vao);
    g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, feedback);
    g.bindBuffer(g.ARRAY_BUFFER, null);
    g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER, 0, buffer);
    g.enable(g.RASTERIZER_DISCARD);
    g.beginTransformFeedback(g.POINTS);
    g.drawArrays(g.POINTS, 0, model.vertex);
    g.endTransformFeedback();
    g.disable(g.RASTERIZER_DISCARD);
    g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, null);
    g.bindVertexArray(null);
    g.useProgram(null);
  }
  function dispose() {
    for (const f of list.splice(0).reverse()) f();
  }
  return { apply, dispose, bytes, count: model.vertex, uploads };
}

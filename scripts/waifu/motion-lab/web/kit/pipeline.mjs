import { Form } from "./mesh.mjs";
const vs = `#version 300 es
layout(location=0) in vec3 pt;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 color;
uniform vec4 orbit;
uniform vec2 zoom;
out vec3 n;
out vec4 albedo;
vec3 spin(vec3 a){
 float x=orbit.x*a.x+orbit.y*a.z;
 float z=orbit.x*a.z-orbit.y*a.x;
 return vec3(x,orbit.z*a.y-orbit.w*z,orbit.w*a.y+orbit.z*z);
}
void main(){
  vec3 p = spin(pt);
  gl_Position=vec4(p.xy*zoom,-p.z*.28,1.);
  n=spin(normal);
  albedo=color;
}`;
const fs = `#version 300 es
precision highp float;
in vec3 n;
in vec4 albedo;
out vec4 outColor;
void main(){
 vec3 t=normalize(n+vec3(0.,0.,.00001));
 if(t.z<0.)t=-t;
 vec3 sun=normalize(vec3(-.58,.69,.73));
 vec3 halfWay=normalize(sun+vec3(0.,0.,1.));
 float d=dot(t,sun);
 float sheen=albedo.w;
 vec3 deep=mix(albedo.rgb*vec3(.5,.51,.72),vec3(.116,.063,.224),.21);
 vec3 mid=albedo.rgb*vec3(.91,.85,.93);
 vec3 day=albedo.rgb*vec3(1.065,1.023,.989);
 vec3 b=mix(deep,mid,smoothstep(.04,.14,d));
 b=mix(b,day,smoothstep(.49,.57,d));
 b+=albedo.rgb*(d-.57)*.123;
 float h=max(0.,dot(t,halfWay));
 float gloss=smoothstep(.95,.981,h)*.41+pow(h,84.)*.48;
 float gleam=smoothstep(.54,.76,d)*(.68-smoothstep(.76,.82,d));
 b+=vec3(1.,.93,.8)*sheen*(gloss+gleam*sheen*.24);
 b+=vec3(.58,.66,1.)*max(.0,-t.x)*smoothstep(.5,.99,t.y)*.235;
 float border=smoothstep(.73,.91,1.-t.z);
 b=mix(b,b*.46+vec3(.041,.02,.075),border*.74);
 outColor=vec4(b,1.);
}`;
export function pipeline(canvas, model) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true, depth: true });
  if (!gl) throw Error("请启用 WebGL 2 查看部件。");
  const program = gl.createProgram();
  function shader(type, code) {
    const s = gl.createShader(type);
    gl.shaderSource(s, code);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(program, s);
    gl.deleteShader(s);
  }
  shader(gl.VERTEX_SHADER, vs);
  shader(gl.FRAGMENT_SHADER, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  const mesh = new Form(),
    orbit = gl.getUniformLocation(program, "orbit"),
    zoom = gl.getUniformLocation(program, "zoom");
  const vertex = gl.createBuffer(),
    index = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vertex);
  for (const [loc, count, offset] of [
    [0, 3, 0],
    [1, 3, 12],
    [2, 4, 24],
  ]) {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, count, gl.FLOAT, false, 40, offset);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
  let current = "";
  function render(pose, yaw = 0, pitch = 0, guide = false) {
    const start = performance.now();
    const data = model(mesh, pose, guide);
    const elapsed = performance.now() - start;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform4f(orbit, Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch));
    const size = Math.min(canvas.width, canvas.height) / pose.p.scale;
    gl.uniform2f(zoom, size / canvas.width, size / canvas.height);
    const key = pose.p.id + "-" + guide;
    let sizeUploaded = data.v.byteLength;
    gl.bufferData(gl.ARRAY_BUFFER, data.v, gl.STREAM_DRAW);
    // Reuse fixed connectivity while motion only affects the vertex attributes.
    if (key !== current) {
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.i, gl.STATIC_DRAW);
      current = key;
      sizeUploaded += data.i.byteLength;
    }
    gl.drawElements(gl.TRIANGLES, data.i.length, gl.UNSIGNED_INT, 0);
    return {
      elapsed,
      submit: performance.now() - start,
      vertices: data.vertices,
      triangles: data.triangles,
      sizeUploaded,
    };
  }
  return {
    gl,
    render,
    dispose() {
      gl.deleteBuffer(vertex);
      gl.deleteBuffer(index);
      gl.deleteProgram(program);
    },
  };
}

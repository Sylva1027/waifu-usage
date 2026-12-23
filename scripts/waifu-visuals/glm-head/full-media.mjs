// Package the transparent Blender frames without retargeting or re-timing.
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const polish = process.argv.includes("--polish");
const old = join(root, "output/glm-head/full");
const out = polish ? join(root, "output/glm-head/polish") : old;
const art = join(root, "docs/plans/2026-12-15-waifu-diorama/concepts/glm-chibi-v1.png");
const photo = join(old, "embrace.png");
const stills = polish ? [art, photo, join(out, "portrait/001.png")] : [art, photo];
const labels = polish ? ["Q 版原画", "精修前", "精修后"] : ["Q 版原画", "Blender 三渲二"];
const seq = ["-framerate", "24", "-start_number", "1", "-i", "orbit/%03d.png"];
function run(args) {
  return execFileSync("ffmpeg", ["-hide_banner", "-v", "error", "-y", ...args], {
    cwd: out,
    maxBuffer: 96 * 1024 * 1024,
  });
}
function bounds(file) {
  const report = execFileSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-v",
      "info",
      "-i",
      file,
      "-vf",
      "alphaextract,bbox=min_val=10,metadata=mode=print:file=-",
      "-f",
      "null",
      "-",
    ],
    { cwd: out, stdio: ["ignore", "pipe", "pipe"] },
  ).toString();
  const result = report
    .split("frame:")
    .slice(1)
    .map((frame) =>
      Object.fromEntries([...frame.matchAll(/lavfi\.bbox\.(\w+)=(\d+)/g)].map(([, k, v]) => [k, Number(v)])),
    );
  if (!result.length || result.some((row) => !row.h || !row.w)) throw Error("Missing alpha bounds");
  return result;
}
const orbit = bounds("orbit/%03d.png");
if (orbit.length !== 144 || orbit.some((b) => b.x1 < 2 || b.y1 < 2 || b.x2 >= 1238 || b.y2 >= 1548))
  throw Error("Incomplete or clipped orbit");
const pair = stills.map((f) => bounds(f)[0]);
console.log("Comparison bounds", pair, "turntable frames", orbit.length);
run([
  ...seq,
  "-filter_complex",
  "color=c=0xeeeaf3:s=1240x1550:d=6:r=24,format=rgb24[bg];[bg][0:v]overlay=shortest=1:format=rgb,scale=960:1200:flags=lanczos:in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p",
  "-frames:v",
  "144",
  "-c:v",
  "libx264",
  "-crf",
  "14",
  "-g",
  "24",
  "-preset",
  "medium",
  "-colorspace",
  "bt709",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "bt709",
  "-movflags",
  "+faststart",
  "GLM-Orbit.mp4",
]);
function encode(path) {
  const bytes = run([
    ...seq.slice(0, -1),
    path,
    "-vf",
    "scale=800:1000:flags=lanczos",
    "-c:v",
    "libwebp",
    "-quality",
    "94",
    "-compression_level",
    "4",
    "-frames:v",
    "144",
    "-f",
    "image2pipe",
    "pipe:1",
  ]);
  const frames = [];
  for (let i = 0; i < bytes.length; ) {
    if (bytes.toString("ascii", i, i + 4) !== "RIFF") throw Error("Invalid WebP");
    const next = i + 8 + bytes.readUInt32LE(i + 4);
    frames.push(bytes.subarray(i, next).toString("base64"));
    i = next;
  }
  if (frames.length !== 144) throw Error("Missing frame");
  return frames;
}
const frames = encode("orbit/%03d.png");
const originalFrames = polish ? encode(join(old, "orbit/%03d.png")) : [];
const pics = await Promise.all(
  stills.map(async (file, i) => {
    const png = await readFile(file);
    const b = pair[i],
      h = (100 * png.readUInt32BE(20)) / b.h;
    const offset = 100 * (0.5 - (b.x1 + b.w / 2) / png.readUInt32BE(16));
    return `<figure><div><img draggable=false alt="${labels[i]}" style="transform:translateX(${polish ? offset - 50 : -50}%);height:${h}%;top:${(-100 * b.y1) / b.h}%" src="data:image/png;base64,${png.toString("base64")}"></div><figcaption>${labels[i]}</figcaption></figure>`;
  }),
);
const html = `<!doctype html><html lang="zh-CN"><meta charset=utf-8>
<title>GLM · 抱书立姿${polish ? " · 美术精修" : ""}</title>
<style>
*{box-sizing:border-box}body{margin:0;font:15px "Microsoft YaHei UI",sans-serif;background:#f1eef5;color:#382f48;--soft:#786c88;--rule:#d4cedf;--tab:#332944;--sel:white}
body.night{background:#211d30;color:#f4efff;--soft:#bcb1d2;--rule:#494055;--tab:#dad0f1;--sel:#231e32}
header,footer,nav,section,figure{display:flex;align-items:center}
header,footer{height:76px;justify-content:space-between;margin:0 3.2vw;border-bottom:1px solid var(--rule)}
header b{display:inline-block;font:italic 600 22px Georgia;border:1.6px solid;width:32px;line-height:30px;text-align:center;transform:rotate(-12deg);margin-right:16px}
h1{font-size:18px;letter-spacing:.1em;font-weight:600}
nav{gap:4px}
button{border:none;font:inherit;cursor:pointer;color:inherit;background:transparent;padding:9px 16px;border-radius:18px}
button.on{background:var(--tab);color:var(--sel)}
button:hover{box-shadow:0 0 0 1px var(--soft)}
main{height:calc(100vh - 152px);position:relative;overflow:hidden}
section{position:absolute;inset:0;justify-content:center;user-select:none}
[hidden]{display:none}
figure{height:min(100%,${polish ? "43vw" : "59vw"});width:${polish ? "33.333%" : "47%"};flex-direction:column;justify-content:center;gap:3%;margin:0}
figure>div{height:86%;width:100%;position:relative}
figure img{position:absolute;left:50%;transform:translateX(-50%)}
figcaption{color:var(--soft);letter-spacing:.11em;font-size:16px}
figure+figure{border-left:1px solid var(--rule)}
#spin{touch-action:none;cursor:grab}#spin:active{cursor:grabbing}
#spin img{height:100%;max-width:100%;object-fit:contain;pointer-events:none}
footer{border-bottom:0;border-top:1px solid var(--rule);gap:22px;color:var(--soft)}
input{flex:1;accent-color:var(--tab);cursor:pointer}
output{width:76px;text-align:right;font:italic 22px Georgia}
small{letter-spacing:.095em}#caption{margin:auto}#caption button{color:var(--tab)}
@media(max-height:780px){main{height:calc(100vh - 122px)}header,footer{height:61px}}
</style>
<header><h1><b>Z</b> GLM  ·  抱书立姿${polish ? "  /  美术精修" : ""}</h1><nav><button id=compare class=on>原画对照</button><button id=turn>360° 转台</button></nav><button id=theme>◐　深色底</button></header>
<main><section id=pair>${pics.join("")}</section><section id=spin hidden><img id=view alt="抱书站姿" draggable=false></section></main>
<footer id=controls hidden>${polish ? "<nav id=versions><button id=before>精修前</button><button id=after class=on>精修后</button></nav>" : ""}<button id=play>▶ 播放</button><input aria-label="转台角度" type=range id=slider min=0 max=143 step=1 value=0><output id=bearing>0°</output><nav><button data-k="108">左侧</button><button data-k="0">正面</button><button data-k="36">右侧</button><button data-k="72">背面</button></nav></footer>
<footer id=note><div id=caption>耳尖至鞋底等高　·　<button id=start>查看完整转台　→</button></div></footer>
<script>
const polished=${JSON.stringify(frames)};
const original=${JSON.stringify(originalFrames)};
let frames=polished;
const el=id=>document.getElementById(id);
let current=0,playing=false,epoch=0,drag=null;
const cache=new Map();
function preload(k){
 k=(k+144)%144;
 if(!cache.has(k)){const v=new Image;v.src='data:image/webp;base64,'+frames[k];cache.set(k,v)}
 return cache.get(k);
}
function draw(k){
 current=(k+1440)%144;
 const pic=preload(current);
 if(el("view")!==pic){el("view").replaceWith(pic);pic.id="view";pic.alt="抱书站姿";pic.draggable=false}
 for(let i=-3;i<=8;i++)preload(current+i);
 for(const key of cache.keys()){const d=(key-current+144)%144;if(d>11&&d<139)cache.delete(key)}
 el("slider").value=current;el("bearing").textContent=(current*2.5)+"°";
}
function pause(){playing=false;el("play").textContent="▶ 播放"}
function mode(orbit){
 pause();el("spin").hidden=el("controls").hidden=!orbit;el("note").hidden=el("pair").hidden=orbit;
 el("compare").classList.toggle("on",!orbit);el("turn").classList.toggle("on",orbit);
 if(orbit)draw(current);
}
function tick(){
 if(!playing)return;
 const k=Math.floor((performance.now()-epoch)*.024)%144;
 if(k!==current)draw(k);requestAnimationFrame(tick)
}
function toggle(){if(playing){pause();return}playing=true;epoch=performance.now()-current/.024;el("play").textContent="Ⅱ 暂停";tick()}
function version(before){
 frames=before?original:polished;
 el("before").classList.toggle("on",before);
 el("after").classList.toggle("on",!before);
 cache.clear();draw(current);
}
if(original.length){
 el("before").onclick=()=>version(true);
 el("after").onclick=()=>version(false);
}
el("play").onclick=toggle;
el("turn").onclick=el("start").onclick=()=>mode(true);
el("compare").onclick=()=>mode(false);
el("theme").onclick=()=>el("theme").textContent=document.body.classList.toggle("night")?"◐　浅色底":"◐　深色底";
el("slider").oninput=e=>{pause();draw(+e.target.value)};
document.querySelectorAll("[data-k]").forEach(b=>b.onclick=()=>{pause();draw(+b.dataset.k)});
el("spin").onpointerdown=e=>{pause();drag=[e.clientX,current];e.currentTarget.setPointerCapture(e.pointerId)};
el("spin").onpointermove=e=>{if(drag)draw(drag[1]+Math.round((e.clientX-drag[0])/5))};
el("spin").onlostpointercapture=()=>drag=null;
document.addEventListener("visibilitychange",()=>{if(document.hidden)pause()});
onkeydown=e=>{
 if(el("spin").hidden)return;
 if(["ArrowRight","ArrowLeft"].includes(e.key)){e.preventDefault();pause();draw(current+(e.key==="ArrowLeft"?-1:1))}
 if(e.code==="Space"){e.preventDefault();toggle()}
};
</script></html>`;
await writeFile(join(out, "GLM-Full.html"), html);
console.log("Offline review", frames.length, html.length);

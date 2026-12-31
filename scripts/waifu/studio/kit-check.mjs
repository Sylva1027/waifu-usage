// Standalone local experiment. Use the archived motion kit without modifying it.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const inputs = new Map([
  ["/webgl.mjs", "./webgl.mjs"],
  ["/kit-browser.mjs", "./kit-browser.mjs"],
  ["/other/author.json", "../../../output/motion30/other/author.json"],
]);
for (const file of "book cloth fan mesh movement pipeline plume props render sea space spec sweep".split(" "))
  inputs.set(`/kit/${file}.mjs`, `../motion-lab/web/kit/${file}.mjs`);
const page = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<title>Studio 3.0 · WebGL 部件复验</title>
<style>
body{margin:3rem auto;width:min(92%,980px);color:#e8eef5;background:#161a22;font:16px/1.6 system-ui}
section{display:flex;gap:2rem}figure{margin:0}canvas{display:block;background:#344055}
pre{white-space:pre-wrap;font:14px/1.6 monospace}
</style>
<h1>WebGL 部件复验</h1>
<p>逐帧对照缓冲提交量和 RGBA 读回结果。同步读回会影响耗时，本页不测帧率。</p>
<section><figure><canvas width="192" height="192"></canvas>原始数据</figure>
<figure><canvas width="192" height="192"></canvas>分离静态属性</figure></section>
<pre>准备中</pre><script type="module" src="/kit-browser.mjs"></script></html>`;
const content = new Map([["/", page]]);
for (const [url, file] of inputs) content.set(url, await readFile(new URL(file, import.meta.url)));
const server = createServer((req, res) => {
  if (req.method !== "GET" || !content.has(req.url)) return res.writeHead(404).end();
  const mime = req.url === "/" ? "text/html" : req.url.endsWith(".json") ? "application/json" : "text/javascript";
  res.writeHead(200, { "content-type": `${mime}; charset=utf-8`, "cache-control": "no-store" });
  res.end(content.get(req.url));
});
server.listen(0, "127.0.0.1", () => console.log(`http://127.0.0.1:${server.address().port}/`));
setTimeout(() => server.close(), 10 * 60 * 1000).unref();

// The same interactive page at the reference desktop size, including when
// opened beside the editor. No layout changes inside the dashboard.
export function desktop(params, title, starts = [], skin = null) {
  const initial = params.get("theme") === "light" ? "light" : "dark";
  const start = params.get("start");
  const perch = starts.includes(start) ? `&start=${start}` : "";
  const preset = skin ? `&skin=${skin}` : "";
  const still = params.get("still") === "1" ? "&still=1" : "";
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><link rel="icon" href="data:,">
    <title>${title}</title>
    <style>
      body { margin:0; overflow:hidden; background:#211521 }
      body:has(iframe[data-theme=light]) { background:#f3e6ee }
      iframe { position:absolute; border:0; inset:50% auto auto 50%; transform:translate(-50%,-50%) scale(var(--scale)); }
    </style>
    <iframe title="${title} · 样例首页" data-theme="${initial}" width="1920" height="1080"></iframe>
    <script>
      const desk = document.querySelector("iframe");
      function fit() {
        desk.style.setProperty("--scale", Math.min(innerWidth / 1920, innerHeight / 1080));
      }
      fit();
      addEventListener("resize", fit);
      desk.onload = () => {
        const root = desk.contentDocument.documentElement;
        new MutationObserver(() => {desk.dataset.theme = root.dataset.theme})
          .observe(root,{attributes:true, attributeFilter:["data-theme"]});
        desk.contentWindow.focus();
      };
      desk.src = "/?theme=${initial}${preset}${perch}${still}";
    </script></html>`;
}

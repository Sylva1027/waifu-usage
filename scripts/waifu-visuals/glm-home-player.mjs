import { take, duration, pose } from "../../public/dev/waifu-visuals/glm-home/route.js";
async function player({ assets, manifest, origin, clip }) {
  const el = (id) => document.getElementById(id);
  const fps = manifest.fps;
  const order = Object.fromEntries(["normal", "peek", "listen"].map((name) => [name, take(manifest.frames, name)]));
  const stage = el("stage"),
    seek = el("seek"),
    play = el("play");
  const papers = [el("dark"), el("light")];
  const crop = { x: 30, y: 27, w: 360, h: 190 };
  await Promise.all(
    Object.values(assets).flatMap((theme) =>
      Object.entries(theme).map(async ([k, src]) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        theme[k] = image;
      }),
    ),
  );
  let view = "pair",
    mode = "peek",
    timeline = order.peek,
    last,
    frame = 0,
    anchor = null,
    raf,
    rate = 1,
    on = false;
  const full = () => view === "dark" || view === "light";
  const end = () => duration(timeline);
  const check = (id, name) => {
    for (const button of el(id).querySelectorAll("button"))
      button.setAttribute("aria-pressed", String(button.dataset.id === name));
  };
  function layout(name) {
    view = name;
    check("view", name);
    stage.className = full() ? "whole" : name;
    for (const canvas of papers) {
      canvas.hidden = full() && canvas.id !== name;
      canvas.width = full() ? 1920 : 2 * crop.w;
      canvas.height = full() ? 1080 : 2 * crop.h;
      if (full() && !canvas.hidden) canvas.getContext("2d").drawImage(assets[canvas.id].base, 0, 0);
    }
    last = null;
    render();
  }
  function render() {
    const p = pose(timeline, frame);
    if (p !== last) {
      for (const canvas of papers) {
        if (canvas.hidden) continue;
        const g = canvas.getContext("2d");
        const source = assets[canvas.id][p.key];
        if (full()) g.drawImage(source, clip.x, clip.y, clip.width, clip.height);
        else
          g.drawImage(source, 2 * crop.x, 2 * crop.y, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
        canvas.dataset.pose = p.key;
      }
      last = p;
      el("phase").textContent =
        timeline === order.listen
          ? "抖耳"
          : timeline === order.peek && p.start >= 97 && p.start < order.peek.find((q) => q.number === 24).start
            ? p.dx
              ? "探头"
              : "折返"
            : manifest.frames[p.number - 1].section;
    }
    seek.max = end() - 1;
    seek.value = Math.min(Math.floor(frame), end() - 1);
    el("time").textContent = (frame / fps).toFixed(2);
    el("total").textContent = (end() / fps).toFixed(2);
  }
  function tick(t) {
    if (!on) return;
    if (anchor === null) anchor = { frame, t };
    frame = Math.min(end(), anchor.frame + ((t - anchor.t) * fps * rate) / 1000);
    render();
    if (frame >= end()) toggle(false);
    else raf = requestAnimationFrame(tick);
  }
  function toggle(state) {
    cancelAnimationFrame(raf);
    if (state && frame >= end()) {
      timeline = order[mode];
      frame = 0;
      render();
    }
    on = state;
    anchor = null;
    play.classList.toggle("playing", on);
    play.setAttribute("aria-label", on ? "暂停" : "播放");
    if (on) raf = requestAnimationFrame(tick);
  }
  function start(name, at = 0) {
    if (name !== "listen") {
      mode = name;
      check("route", name);
    }
    frame = at;
    timeline = order[name];
    last = null;
    render();
    toggle(true);
  }
  function hit(e, canvas) {
    const rect = canvas.getBoundingClientRect();
    const x =
      ((e.clientX - rect.left) * (full() ? canvas.width : crop.w)) / rect.width +
      (full() ? 0 : clip.x + crop.x) -
      origin.left;
    const y =
      ((e.clientY - rect.top) * (full() ? canvas.height : crop.h)) / rect.height +
      (full() ? 0 : clip.y + crop.y) -
      origin.top;
    if (last.number === 45 && x > 60 && x < 134 && y > 9 && y < 78) return "ear";
    if (x < 40 || x > 78 || y < 123 || y > 150) return null;
    if (timeline === order.normal && frame < 97) return "book";
    return last.dx && last.hold >= 20 ? "return" : null;
  }
  for (const canvas of papers) {
    canvas.onpointermove = (e) => {
      canvas.style.cursor = hit(e, canvas) ? "pointer" : "default";
    };
    canvas.onclick = (e) => {
      const kind = hit(e, canvas);
      if (kind === "ear") start("listen");
      if (kind === "return") start("peek", last.start + last.hold);
      if (kind === "book") start("peek", frame);
    };
  }
  for (const button of el("view").querySelectorAll("button")) button.onclick = () => layout(button.dataset.id);
  for (const button of el("route").querySelectorAll("button")) button.onclick = () => start(button.dataset.id);
  el("replay").onclick = () => start(mode);
  el("speed").onclick = () => {
    rate = rate === 1 ? 0.5 : 1;
    anchor = null;
    el("speed").textContent = `${rate}×`;
    el("speed").setAttribute("aria-pressed", rate === 0.5);
  };
  play.onclick = () => toggle(!on);
  seek.oninput = () => {
    toggle(false);
    frame = seek.valueAsNumber;
    render();
  };
  document.addEventListener("visibilitychange", () => {
    anchor = null;
  });
  document.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) toggle(!on);
    }
    if (e.code === "KeyR") start(mode);
    if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
      e.preventDefault();
      toggle(false);
      frame = timeline.at(
        Math.min(timeline.length - 1, Math.max(0, timeline.indexOf(last) + (e.code === "ArrowLeft" ? -1 : 1))),
      ).start;
      render();
    }
  });
  layout("pair");
  toggle(!matchMedia("(prefers-reduced-motion: reduce)").matches);
}
void player(window.sample);

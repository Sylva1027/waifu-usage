import { SKINS } from "../../../skins.js";
import { catalog, defaults, grades, languages, samples, typeStyles } from "./catalog.js";
import { audit, print } from "./proof.js";

const $ = (id) => document.getElementById(id);
const key = "waifu-achievement-proof-v1";
const saved = JSON.parse(localStorage.getItem(key) || "{}");
const notes = saved.notes ?? {};
const rules = { ...defaults, ...saved.rules };
const state = {
  version: location.search === "?compare" ? "draft" : "current",
  view: location.search === "?compare" ? "compare" : "pair",
  language: "zh-CN",
  mode: "dark",
  selected: location.hash.slice(1) || samples[0],
};
const reports = { current: new Map(), draft: new Map() };
const typeReports = new Map();
const labels = ["成就名", "主条件", "补充条件", "引文 / 短句", "出处"];
let visible = catalog;
let sequence = 0;

function element(tag, text, cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function save() {
  localStorage.setItem(key, JSON.stringify({ notes, rules }));
}
function issues(version, row) {
  return reports[version].get(row.key)?.some((x) => x.issues.length);
}
function filterRows() {
  const q = $("search").value.trim().toLowerCase();
  return catalog.filter((row) => {
    if (!row.search.includes(q) || ($("grade").value && row.grade !== $("grade").value)) return false;
    const mark = notes[row.key]?.status;
    switch ($("filter").value) {
      case "sample":
        return samples.includes(row.key);
      case "issues":
        return issues("current", row);
      case "draft":
        return issues("draft", row);
      case "credit":
        return reports.current.get(row.key)?.some((x) => x.credit);
      case "todo":
        return !mark;
      case "flag":
        return mark === "flag";
      case "ok":
        return mark === "ok";
      default:
        return true;
    }
  });
}

function summary() {
  const count = (v) => [...reports[v].values()].flat().filter((r) => r.issues.length).length;
  const total = catalog.length * 2;
  const flagged = visible
    .flatMap((row) => reports[state.version].get(row.key) ?? [])
    .filter((info) => info.issues.length);
  $("stats").textContent = reports[state.version].size
    ? `当前 ${visible.length * 2} 张，${flagged.length} 张有排版疑点`
    : "正在测量文字…";
  $("summary").textContent =
    "共 " + total + " 张，现版 " + count("current") + " 张有疑点，试排后 " + count("draft") + " 张。";
  const ok = catalog.filter((r) => notes[r.key]?.status === "ok").length;
  $("progressText").textContent = "已核对 " + ok + " / " + catalog.length + " 组";
  $("progress").max = catalog.length;
  $("progress").value = ok;
  $("flags").textContent = "需修改 " + catalog.filter((r) => notes[r.key]?.status === "flag").length;
}

function list(focus) {
  $("count").textContent = new Set(visible.map((x) => x.id)).size + " 项 / " + visible.length + " 组";
  const buttons = visible.map((row) => {
    const item = element("button");
    item.dataset.key = row.key;
    const image = element("img");
    image.src = "/assets/achievements/" + row.id + "/" + row.grade + ".webp";
    image.alt = "";
    image.loading = "lazy";
    const info = element("span", row.entry.zh.name);
    info.append(element("small", row.id + "　" + grades[row.grade]));
    const status = notes[row.key]?.status;
    item.dataset.status = status || "";
    const tag = element(
      "i",
      status === "flag"
        ? "修改"
        : status === "ok"
          ? "✓"
          : notes[row.key]?.note
            ? "批注"
            : issues(state.version, row)
              ? "●"
              : "",
    );
    if (!status && issues(state.version, row)) {
      tag.className = "issue";
      tag.title = "排版疑点";
    }
    item.append(image, info, tag);
    item.setAttribute("aria-current", row.key === state.selected);
    return item;
  });
  $("list").replaceChildren(...buttons);
  if (focus) $("list").querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
}

const cache = new Map();
const queue = new Set();
let busy = false;
const observer = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && target.isConnected) queue.add(target);
      else {
        queue.delete(target);
        if (target.closest("#wall") && target.querySelector("img")) {
          target.replaceChildren();
          target.disabled = true;
        }
      }
    }
    void drain();
  },
  { root: $("wall").parentElement, rootMargin: "300px 0px" },
);

async function drain() {
  if (busy) return;
  busy = true;
  try {
    for (const target of queue) {
      queue.delete(target);
      if (!target.isConnected) continue;
      const { row, locale, appearance, config } = target.job;
      const cacheKey = JSON.stringify([row.key, locale, appearance, config]);
      try {
        let url = cache.get(cacheKey);
        if (!url) {
          const blob = await print(row, locale, appearance, config);
          if (!target.isConnected) continue;
          url = URL.createObjectURL(blob);
          cache.set(cacheKey, url);
          if (cache.size > 20) {
            const oldest = cache.keys().next().value;
            URL.revokeObjectURL(cache.get(oldest));
            cache.delete(oldest);
          }
        }
        const img = element("img");
        img.alt = grades[row.grade] + " " + (locale === "zh-CN" ? row.entry.zh.name : row.entry.en.name);
        img.src = url;
        target.replaceChildren(img);
        target.disabled = false;
        if (!target.closest("#wall")) observer.unobserve(target);
      } catch (error) {
        target.dataset.error = "";
        target.textContent = "生成失败，点击重试";
        target.disabled = false;
        console.error(error);
      }
    }
  } finally {
    busy = false;
  }
}

function printButton(row, locale, wall, config) {
  const button = element("button", null, "print");
  button.disabled = true;
  button.title = wall ? "查看此组" : "查看 960 × 1200 原图";
  button.job = {
    row,
    locale,
    appearance: { skinId: $("skin").value, mode: state.mode },
    config,
  };
  button.onclick = () => {
    if (button.hasAttribute("data-error")) {
      delete button.dataset.error;
      button.replaceChildren();
      button.disabled = true;
      queue.add(button);
      void drain();
    } else if (wall) select(row.key);
    else {
      $("zoom").querySelector("img").src = button.querySelector("img").src;
      $("zoom").showModal();
      $("zoom").scrollTop = 0;
    }
  };
  observer.observe(button);
  return button;
}

function spread(row, wall) {
  const pair = element("div", null, "spread");
  languages.forEach((locale, i) => {
    const figure = element("figure");
    const info = reports[state.version].get(row.key)?.[i];
    const caption = element("figcaption", i ? "English" : "中文");
    if (info?.issues.length) caption.append(element("small", info.issues.join("、"), "issue"));
    else if (info && !wall) {
      const sizes = element("small", info.type.map((x) => x?.[0] ?? "—").join(" / ") + " px");
      sizes.title = "主条件、补充条件、引文、出处的原图字号";
      caption.append(sizes);
    }
    figure.append(caption, printButton(row, locale, wall, state.version === "draft" ? { ...rules } : null));
    pair.append(figure);
  });
  return pair;
}

function compare(row) {
  const lang = languages.indexOf(state.language);
  for (const [id, style] of Object.entries(typeStyles)) {
    const figure = element("figure");
    const caption = element("figcaption");
    if (id !== "base") caption.append(element("b", id));
    caption.append(element("strong", style.name));
    const report = typeReports.get(id);
    const info = report?.get(row.key)?.[lang];
    const issues = report && [...report.values()].flat().filter((x) => x.issues.length).length;
    const count = element("small", report ? `${issues} / ${report.size * 2} 张有疑点` : "正在测量…");
    if (info?.issues.length) {
      count.textContent = info.issues.join("、");
      count.className = "issue";
    }
    const tryButton = element("button", "看中英整卡");
    tryButton.setAttribute("aria-label", "试用" + (id === "base" ? style.name : id + "方案"));
    tryButton.onclick = () => {
      state.view = "pair";
      applyStyle(id);
    };
    caption.append(count, tryButton);
    const metrics = element("div", null, "typeMetrics");
    for (let i = 0; i < 4; i++) {
      const metric = element("span", labels[i + 1]);
      const type = info?.type[i];
      metric.append(element("b", type ? `${type[0]} px  /  ${type[1]}` : "—"));
      metrics.append(metric);
    }
    figure.append(caption, printButton(row, state.language, false, { ...rules, typography: id }), metrics);
    $("comparison").append(figure);
  }
}

function displayBreaks(row) {
  const pair = reports[state.version].get(row.key);
  $("breaks").replaceChildren();
  if (!pair) return;
  labels.forEach((name, i) => {
    const cells = pair.map((x) => x.parts[i].join("\n"));
    if (!cells.some(Boolean)) return;
    const line = element("div");
    line.append(element("small", name), ...cells.map((text) => element("span", text || "—")));
    $("breaks").append(line);
  });
}

function showPair(row) {
  const index = visible.indexOf(row);
  $("meta").textContent = [row.id, row.entry.category, grades[row.grade]].join("　");
  $("title").textContent = row.entry.zh.name;
  $("index").textContent = index + 1 + " / " + visible.length;
  $("prev").disabled = index === 0;
  $("next").disabled = index === visible.length - 1;
  const siblings = visible.filter((x) => x.id === row.id);
  $("levels").hidden = siblings.length < 2;
  $("levels").replaceChildren(
    ...siblings.map((x) => {
      const b = element("button", grades[x.grade]);
      b.setAttribute("aria-pressed", x === row);
      b.onclick = () => select(x.key);
      return b;
    }),
  );
  if (state.view === "compare") {
    compare(row);
    return;
  }
  $("prints").replaceChildren(...spread(row, false).children);
  $("note").value = notes[row.key]?.note ?? "";
  $("note").hidden = !$("note").value;
  $("noteToggle").textContent = $("note").hidden ? "写批注" : "收起批注";
  for (const id of ["ok", "flag"]) $(id).setAttribute("aria-pressed", notes[row.key]?.status === id);
  displayBreaks(row);
}

function repaint({ focus = false, top = false } = {}) {
  observer.disconnect();
  queue.clear();
  const comparing = state.view === "compare";
  for (const id of ["view", "version", "mode", "language"]) {
    for (const item of $(id).children) item.setAttribute("aria-pressed", item.dataset.value === state[id]);
  }
  visible = filterRows();
  const selected = visible.find((x) => x.key === state.selected) ?? visible[0];
  if (selected) {
    state.selected = selected.key;
    history.replaceState(null, "", location.pathname + (comparing ? "?compare" : "") + "#" + state.selected);
  }
  summary();
  list(focus);
  $("empty").hidden = Boolean(selected);
  $("pair").hidden = !selected || state.view === "wall";
  $("version").hidden = $("stats").hidden = $("prints").hidden = document.querySelector(".check").hidden = comparing;
  $("comparison").hidden = $("language").hidden = $("compareHelp").hidden = !comparing;
  $("activeStyle").hidden = comparing || state.version === "current";
  $("activeStyle").value = rules.typography;
  $("comparison").replaceChildren();
  $("wall").hidden = !selected || state.view !== "wall";
  $("wall").replaceChildren();
  $("prints").replaceChildren();
  if (!$("pair").hidden) showPair(selected);
  if (!$("wall").hidden) {
    for (const row of visible) {
      const group = element("section");
      group.append(element("h3", row.id + "　" + row.entry.zh.name + "　" + grades[row.grade]), spread(row, true));
      $("wall").append(group);
    }
  }
  if (top) document.querySelector("main").scrollTop = 0;
}

function select(id) {
  if (!id) return;
  state.selected = id;
  if (state.view === "wall") state.view = "pair";
  repaint({ focus: true, top: true });
}
function clearFilters() {
  $("search").value = "";
  $("grade").value = "";
  $("filter").value = "all";
}
function step(delta) {
  const index = visible.findIndex((x) => x.key === state.selected);
  select(visible[index + delta]?.key);
}

async function measureDraft() {
  const current = ++sequence;
  $("export").disabled = true;
  $("stats").textContent = "正在测量试排稿…";
  typeReports.clear();
  for (const typography of Object.keys(typeStyles)) {
    const config = { ...rules, typography };
    const report =
      Object.keys(defaults).every((key) => config[key] === defaults[key]) && reports.current.size
        ? reports.current
        : await audit(config);
    if (current !== sequence) return;
    typeReports.set(typography, report);
  }
  reports.draft = typeReports.get(rules.typography);
  repaint();
  $("export").disabled = false;
}

function applyStyle(id) {
  rules.typography = id;
  $("typography").value = id;
  save();
  state.version = "draft";
  reports.draft = typeReports.get(id) ?? new Map();
  repaint({ top: true });
}

function exportReview() {
  const lines = ["# 成就分享卡校对单", "", new Date().toLocaleString(), "", $("summary").textContent, ""];
  lines.push("- 引文和短句在文字区内逐行居中，出处另起一行。");
  for (const id of Object.keys(rules))
    lines.push("- " + $(id).parentElement.firstChild.textContent + "　" + $(id).selectedOptions[0].textContent);
  for (const row of catalog) {
    const mark = notes[row.key];
    lines.push(
      "",
      "## " + row.id + " " + row.entry.zh.name + " / " + row.entry.en.name + " " + grades[row.grade],
      "",
      (mark?.status === "ok" ? "已核对" : mark?.status === "flag" ? "需修改" : "未核对") + "　" + (mark?.note || ""),
    );
    for (const version of ["current", "draft"]) {
      reports[version].get(row.key)?.forEach((info, i) => {
        lines.push(
          "",
          (version === "current" ? "现版" : "试排") + " " + languages[i] + "　" + info.issues.join("、"),
          "",
        );
        info.parts.forEach((part, j) => {
          if (part.length) lines.push("- " + labels[j] + "　" + part.join(" ↵ "));
        });
      });
    }
  }
  const a = element("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" }));
  a.download = "成就分享卡校对单.md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

for (const id of ["view", "version", "mode", "language"]) {
  $(id).onclick = (e) => {
    if (!e.target.dataset.value || e.target.dataset.value === state[id]) return;
    state[id] = e.target.dataset.value;
    if (state.view === "compare") state.version = "draft";
    repaint({ top: id === "view" });
  };
}
for (const [id, style] of Object.entries(typeStyles)) {
  for (const select of ["typography", "activeStyle"])
    $(select).append(new Option((id === "base" ? "" : id + "  ") + style.name, id));
}
$("activeStyle").onchange = () => applyStyle($("activeStyle").value);
for (const skin of SKINS) $("skin").append(new Option(skin.name, skin.id));
$("skin").value = "claude";
$("skin").onchange = () => repaint();
for (const id of ["search", "filter", "grade"]) $(id).oninput = () => repaint({ top: true, focus: true });
$("list").onclick = (e) => select(e.target.closest("button")?.dataset.key);
$("shortcuts").onclick = (e) => {
  if (e.target.dataset.key) {
    clearFilters();
    select(e.target.dataset.key);
  }
};
$("clear").onclick = () => {
  clearFilters();
  repaint({ top: true, focus: true });
};
$("prev").onclick = () => step(-1);
$("next").onclick = () => step(1);
document.addEventListener("keydown", (e) => {
  if (
    state.view === "wall" ||
    document.querySelector("dialog[open]") ||
    e.target.matches("input,textarea,select") ||
    e.altKey ||
    e.metaKey ||
    e.ctrlKey
  )
    return;
  if (e.key === "ArrowRight") step(1);
  if (e.key === "ArrowLeft") step(-1);
});
$("noteToggle").onclick = () => {
  $("note").hidden = !$("note").hidden;
  $("noteToggle").textContent = $("note").hidden ? "写批注" : "收起批注";
  if (!$("note").hidden) $("note").focus();
};
$("note").oninput = () => {
  notes[state.selected] ??= {};
  const mark = notes[state.selected];
  mark.note = $("note").value;
  save();
  list(false);
};
for (const id of ["ok", "flag"])
  $(id).onclick = () => {
    notes[state.selected] ??= {};
    const mark = notes[state.selected];
    mark.status = mark.status === id ? "" : id;
    save();
    repaint();
  };
$("rulesButton").onclick = () => $("rules").showModal();
for (const button of document.querySelectorAll(".close"))
  button.onclick = () => {
    button.closest("dialog").close();
    if (button.classList.contains("primary")) {
      state.version = "draft";
      if (state.view === "compare") state.view = "pair";
      repaint();
    }
  };
$("zoom").querySelector("img").onclick = () => $("zoom").close();
for (const id of Object.keys(defaults)) {
  $(id).value = rules[id];
  $(id).onchange = () => {
    if (id === "typography") return applyStyle($(id).value);
    rules[id] = $(id).value;
    save();
    state.version = "draft";
    void measureDraft();
  };
}
$("reset").onclick = () => {
  Object.assign(rules, defaults);
  for (const id of Object.keys(defaults)) $(id).value = rules[id];
  save();
  state.version = "draft";
  void measureDraft();
};
$("export").onclick = exportReview;
$("export").disabled = true;
repaint({ focus: true });
reports.current = await audit(null);
await measureDraft();

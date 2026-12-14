import { escapeHtml } from "./html-utils.js";
import { localizeText, localizeServerError } from "./locale.js";

export function homeRowsFromMetadata(metadata) {
  // The registry includes discovered homes as well as manually added directories.
  const importsById = new Map((metadata.imports || []).filter((entry) => entry.id).map((entry) => [entry.id, entry]));
  const homes = (metadata.homes || []).map((home) => {
    const entry = importsById.get(home.id);
    if (entry?.kind === "omp") return { ...home, approvedScanRoots: entry.approvedScanRoots, imported: true };
    // Published home statistics can omit the import flag carried by the source registry.
    return entry?.imported === true ? { ...home, imported: true } : home;
  });
  const seen = new Set(homes.map((home) => home.path));
  for (const entry of metadata.imports || []) {
    if (seen.has(entry.path)) {
      continue;
    }
    homes.push({
      ...entry,
      label: entry.label || entry.path,
      kind: entry.kind || entry.type,
      // A missing statistics row says nothing about how the directory was added.
      // Keep old path-only imports, unsupported entries and OMP grants manageable.
      imported: entry.imported === true || entry.kind === "omp" || !entry.id || entry.type === "unsupported",
      status: entry.type === "unsupported" ? "unsupported" : "active",
      eventCount: 0,
      sessionCount: 0,
    });
  }
  return homes;
}
function sourcePaths(home) {
  return home.kind === "omp" && home.approvedScanRoots?.length ? home.approvedScanRoots : [home.path || ""];
}
function pathLines(home, className) {
  const tag = className === "home-path" ? "div" : "span";
  return sourcePaths(home)
    .map(
      (root) =>
        `<${tag} class="${className}"${tag === "div" ? ` title="${escapeHtml(root)}"` : ""}>${escapeHtml(root)}</${tag}>`,
    )
    .join("");
}
function managedPaths(home, canModify) {
  const roots = sourcePaths(home);
  if (!canModify || !home.imported || home.kind !== "omp" || roots.length < 2) return pathLines(home, "home-path");
  const rows = roots
    .map((root) => {
      const text = escapeHtml(root);
      return `<div class="home-path" title="${text}">${text} <button class="home-remove" data-glass-control type="button" data-import-action="remove" data-import-path="${text}" aria-label="移除 ${text}">移除</button></div>`;
    })
    .join("");
  return `<details class="import-help"><summary>已授权目录</summary>${rows}</details>`;
}
const harnessNames = new Map(
  Object.entries({
    main: "Codex",
    codex: "Codex",
    extra: "Codex",
    jetbrains: "Codex",
    claude: "Claude Code",
    opencode: "OpenCode",
    dsh: "DSH",
    workbuddy: "WorkBuddy",
    zcode: "ZCode",
    hermes: "Hermes",
    omp: "Oh My Pi",
    antigravity: "Antigravity",
  }),
);
function sourceHeading(home) {
  const harness = home.type === "unsupported" ? null : harnessNames.get(home.kind || home.type);
  const name = home.label || "";
  const title = harness || name || home.path || home.id;
  let detail = "";
  if (harness && name && name !== harness && name !== `Main ${harness}`) {
    detail = name.startsWith(`${harness} `) ? name.slice(harness.length).trim().replace(/^·\s*/, "") : name;
    if (detail.replace(/^\./, "").toLowerCase() === harness.toLowerCase()) detail = "";
  }
  return `<strong>${escapeHtml(title)}</strong>${detail ? `<span class="home-kind">${escapeHtml(detail)}</span>` : ""}`;
}
function importCandidateHtml(source) {
  const scopes =
    source.kind === "omp" && source.selectionPaths
      ? ` data-scope-paths="${escapeHtml(JSON.stringify(source.selectionPaths))}"`
      : "";
  const title = source.label ? `<span class="source-option-label">${sourceHeading(source)}</span>` : "";
  return `<label class="source-option"><input type="checkbox" value="${escapeHtml(source.path)}"${scopes} checked /><span class="source-option-text">${title}${pathLines(source, "source-option-path")}</span></label>`;
}
export function renderSourceOptionsHtml(homes, excludedIds = [], { quickSelect = false } = {}) {
  // 数据来源多选：取消勾选的来源不计入用量统计。文本与路径转义后渲染。
  const excluded = new Set(excludedIds || []);
  const sources = (homes || []).filter((home) => home.id || (quickSelect && home.reason));
  const allowSolo = quickSelect && sources.filter((home) => home.id).length > 1;
  if (!sources.length) {
    return `<div class="empty">没有可统计的来源</div>`;
  }
  return sources
    .map((home) => {
      if (!home.id) {
        // Saved paths that no longer identify a harness can still explain a failed scan.
        return `<div class="source-choice"><div class="source-option"><span class="source-option-text">${pathLines(home, "source-option-path")}<span class="home-reason">${escapeHtml(home.reason)}</span></span></div></div>`;
      }
      const id = escapeHtml(home.id);
      const isExcluded = excluded.has(home.id);
      const checked = isExcluded ? "" : " checked";
      const excludedBadge = isExcluded ? `<span class="home-excluded">不计入统计</span>` : "";
      const label = `
        <label class="source-option${isExcluded ? " excluded" : ""}">
          <input type="checkbox" data-source-id="${id}"${checked} />
          <span class="source-option-text">
            <span class="source-option-label">${sourceHeading(home)}${quickSelect ? excludedBadge : ""}</span>
            ${excludedBadge && !quickSelect ? `<span class="source-option-meta">${excludedBadge}</span>` : ""}
            ${pathLines(home, "source-option-path")}
            ${quickSelect && home.reason ? `<span class="home-reason">${escapeHtml(home.reason)}</span>` : ""}
          </span>
        </label>
      `;
      if (!quickSelect) return label;
      const only = localizeText("只看");
      const name = escapeHtml(home.label || home.path || home.id);
      const solo =
        allowSolo && home.id
          ? `<button type="button" data-source-only="${id}" aria-label="${only} · ${name}">${only}</button>`
          : "";
      return `<div class="source-choice">${label}${solo}</div>`;
    })
    .join("");
}
export function renderHomesHtml(homes, { canModify = false, excludedIds = [], sortByUsage = false } = {}) {
  // Render paths and labels as escaped text because they may come from imported logs.
  if (!homes.length) {
    return `<div class="empty">没有发现可统计的记录目录</div>`;
  }
  const excluded = new Set(excludedIds || []);
  // Rank the footer by lifetime usage. Keep the picker stable while boxes are toggled.
  const rows = sortByUsage
    ? homes.toSorted(
        (a, b) =>
          Number(excluded.has(a.id)) - Number(excluded.has(b.id)) || (b.totalTokens ?? 0) - (a.totalTokens ?? 0),
      )
    : homes;
  return rows
    .map((home) => {
      const pathText = escapeHtml(home.path);
      const reason = home.reason ? `<div class="home-reason">${escapeHtml(home.reason)}</div>` : "";
      const removeButton =
        canModify && home.imported
          ? `<button class="home-remove" data-glass-control type="button" data-import-action="remove" data-import-path="${pathText}" aria-label="移除 ${pathText}">移除</button>`
          : "";
      const isExcluded = Boolean(home.id) && excluded.has(home.id);
      const excludedBadge = isExcluded ? `<span class="home-excluded">不计入统计</span>` : "";
      return `
        <div class="home-row${isExcluded ? " excluded" : ""}">
          <div class="home-label">${sourceHeading(home)}</div>
          ${excludedBadge || removeButton ? `<div class="home-meta">${excludedBadge}${removeButton}</div>` : ""}
          ${managedPaths(home, canModify)}
          ${reason}
        </div>
      `;
    })
    .join("");
}
// The dashboard needs only the source identity. Paths, grants and diagnostics belong to the picker.
export function renderSourceSummary(homes, excludedIds = []) {
  const excluded = new Set(excludedIds);
  const rows = homes.filter((home) => home.id);
  if (!rows.length) return '<div class="empty">没有发现可统计的记录目录</div>';
  const names = rows.map((home) => {
    const harness = home.type === "unsupported" ? null : harnessNames.get(home.kind || home.type);
    const label = String(home.label || home.path || home.id)
      .split(/[\\/]/)
      .filter(Boolean)
      .at(-1);
    return harness || label || home.id;
  });
  // Distinguish repeated installations without putting private paths back on the dashboard.
  const totals = new Map();
  const ordinal = new Map();
  for (const name of names) totals.set(name, (totals.get(name) || 0) + 1);
  return rows
    .map((home, index) => {
      const name = names[index];
      ordinal.set(name, (ordinal.get(name) || 0) + 1);
      const title = escapeHtml(totals.get(name) > 1 ? `${name} ${ordinal.get(name)}` : name);
      const off = excluded.has(home.id);
      return `<div class="home-row${off ? " excluded" : ""}" data-home-id="${escapeHtml(home.id)}">
      <div class="home-label"><strong title="${title}">${title}</strong>${off ? `<span class="home-excluded">${localizeText("不计入统计")}</span>` : ""}</div>
    </div>`;
    })
    .join("");
}

// Keep the summary on a single line. Layout decides how many complete names fit
// after localization, including each excluded marker and the actual column gap.
function fitSourceSummary(container) {
  const rows = Array.from(container.querySelectorAll(".home-row"));
  if (!rows.length) return;
  container.querySelector(".home-overflow")?.remove();
  for (const row of rows) row.hidden = false;
  const edge = container.getBoundingClientRect().right;
  if (rows.at(-1).getBoundingClientRect().right <= edge) return;
  const more = document.createElement("span");
  more.className = "home-overflow";
  more.textContent = `+${rows.length}`;
  container.append(more);
  const gap = parseFloat(getComputedStyle(container).columnGap);
  const limit = edge - more.getBoundingClientRect().width - gap;
  const first = rows.findIndex((row) => row.getBoundingClientRect().right > limit);
  const hidden = rows.slice(first);
  for (const row of hidden) row.hidden = true;
  more.textContent = `+${hidden.length}`;
  more.title = hidden.map((row) => row.querySelector("strong").textContent).join("\n");
}

/** @param {any} context */
export function createSourceManager(context) {
  const fetch = context.fetch || globalThis.fetch.bind(globalThis);
  const {
    state,
    beginRuntimeTask,
    updateRuntimeTask,
    runtimeRequestHeaders,
    finishRuntimeTask,
    loadUsage,
    currentMetadata,
    quickSelect = false,
    compactHomes = false,
    reconcileQuotaSourceSelection,
  } = context;
  const $ = (selector) => document.querySelector(selector);

  let importDialogOpener = null;
  const importView = {
    scan: 0,
    controller: null,
    picker: null,
    scanning: false,
    submitting: false,
    task: null,
    timer: null,
    poll: false,
    complete: null,
    activity: null,
  };
  const EXCLUDED_HOMES_STORAGE_KEY = "codexUsageExcludedHomes";

  let homeRowObserver;
  function renderHomes(homes, options = {}) {
    const container = $("#homeList");
    if (compactHomes) {
      container.innerHTML = renderSourceSummary(homes, options.excludedIds);
      fitSourceSummary(container);
      if (!homeRowObserver) {
        homeRowObserver = new ResizeObserver(() => fitSourceSummary(container));
        // The centered strip shrinks to the visible names. Watch its available
        // width so a wider window can bring the hidden names back.
        homeRowObserver.observe(container.closest(".shell"));
        document.fonts?.ready.then(() => fitSourceSummary(container));
      }
      return;
    }
    homeRowObserver?.disconnect();
    container.innerHTML = renderHomesHtml(homes, options);
    if (homes.length <= 3) {
      homeRowObserver = undefined;
      container.style.removeProperty("max-block-size");
      container.removeAttribute("tabindex");
      return;
    }
    // Excluded sources, wrapped paths and expanded permissions can each change a row's height.
    const rows = Array.from(container.children).slice(0, 3);
    const fitThreeRows = () => {
      const height = rows.reduce((total, row) => total + parseFloat(getComputedStyle(row).height), 0);
      container.style.maxBlockSize = `${height}px`;
    };
    fitThreeRows();
    container.tabIndex = 0;
    homeRowObserver = new ResizeObserver(fitThreeRows);
    for (const row of rows) homeRowObserver.observe(row, { box: "border-box" });
  }

  async function pickImportDirectory() {
    const sequence = importView.scan;
    const controller = new AbortController();
    importView.picker = controller;
    updateImportButton();
    setImportMessage("正在打开文件夹选择器...");
    try {
      const response = await fetch("/api/pick-directory", { method: "POST", signal: controller.signal });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(localizeServerError(data, response.status));
      }
      if (sequence !== importView.scan || $("#importDialog").hidden || importBusy()) return;
      if (data.path) {
        const list = $("#importCandidates");
        const existing = [...list.querySelectorAll("input")].find((input) => input.value === data.path);
        if (existing) existing.checked = true;
        else list.insertAdjacentHTML("beforeend", importCandidateHtml({ path: data.path }));
        $("#importCandidatesField").hidden = false;
        setImportMessage("已选择目录，可继续导入。");
      } else {
        setImportMessage("已取消选择。");
      }
    } catch (error) {
      if (sequence !== importView.scan || controller.signal.aborted) return;
      setImportMessage(`选择失败：${error.message}`, true);
    } finally {
      if (importView.picker === controller) importView.picker = null;
      updateImportButton();
    }
  }

  function setImportMessage(message, isError = false) {
    const element = $("#importMessage");
    element.textContent = message;
    element.scrollTop = 0;
    element.classList.toggle("error", isError);
  }

  function readExcludedHomes() {
    try {
      const saved = JSON.parse(localStorage.getItem(EXCLUDED_HOMES_STORAGE_KEY) || "[]");
      if (Array.isArray(saved)) {
        return saved.filter((id) => typeof id === "string" && id);
      }
    } catch {
      // Ignore storage failures in restricted contexts.
    }
    return [];
  }

  function saveExcludedHomes() {
    try {
      localStorage.setItem(EXCLUDED_HOMES_STORAGE_KEY, JSON.stringify(state.excludedHomes));
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }

  function importBusy() {
    return importView.submitting || ["running", "ready", "published"].includes(importView.task?.status);
  }

  function selectedImportPaths() {
    const selected = [...document.querySelectorAll("#importCandidates input:checked")].flatMap((input) =>
      input.dataset.scopePaths ? JSON.parse(input.dataset.scopePaths) : [input.value],
    );
    return [...new Set(selected)];
  }

  function updateImportButton() {
    const busy = importBusy();
    const count = selectedImportPaths().length;
    $("#submitImportButton").disabled = busy || !!importView.picker || importView.scanning || !count;
    $("#submitImportButton").textContent = localizeText("导入");
    for (const control of document.querySelectorAll("#importCandidates input")) control.disabled = busy;
    $("#rescanImportsButton").disabled = busy || importView.scanning;
    $("#pickImportDirectoryButton").disabled = busy || importView.scanning || !!importView.picker;
  }

  async function scanImportDirectories() {
    const sequence = ++importView.scan;
    importView.controller?.abort();
    importView.picker?.abort();
    const controller = new AbortController();
    importView.controller = controller;
    importView.scanning = true;
    $("#importCandidatesField").hidden = true;
    $("#importCandidates").innerHTML = "";
    $("#importDiagnostics").hidden = true;
    setImportMessage("正在查找本机记录…");
    updateImportButton();
    try {
      const response = await fetch("/api/imports/discover", { signal: controller.signal });
      const data = await response.json();
      if (sequence !== importView.scan || $("#importDialog").hidden) return;
      if (!response.ok) throw new Error(localizeServerError(data, response.status));
      const candidates = data.candidates.filter((source) => !source.confirmed && !source.needsOmpConfirmation);
      $("#importCandidatesField").hidden = !candidates.length;
      $("#importCandidates").innerHTML = candidates.map(importCandidateHtml).join("");
      const ambiguous = data.candidates.filter((source) => !source.confirmed && source.needsOmpConfirmation);
      const errors = [...(data.errors || []), ...ambiguous.map(({ path }) => ({ path, code: "OMP_SOURCE_AMBIGUOUS" }))];
      $("#importDiagnostics").hidden = !errors.length;
      $("#importDiagnosticsText").textContent = errors
        .map((error) => `${error.path}: ${localizeServerError(error)}`)
        .join("\n");
      if (ambiguous.length) {
        setImportMessage(localizeServerError({ code: "OMP_SOURCE_AMBIGUOUS" }), true);
      } else if (errors.length) {
        setImportMessage(
          candidates.length ? "已找到记录，部分位置无法访问。" : "部分位置无法访问，请选择记录目录。",
          !candidates.length,
        );
      } else {
        setImportMessage(
          candidates.length
            ? "选择需要导入的记录目录。"
            : data.candidates.length
              ? "没有发现新的记录目录。"
              : "未找到记录目录，请选择记录所在位置。",
        );
      }
    } catch (error) {
      if (sequence !== importView.scan || error.name === "AbortError") return;
      setImportMessage(`扫描失败：${error.message}`, true);
    } finally {
      if (sequence === importView.scan) {
        importView.scanning = false;
        updateImportButton();
      }
    }
  }

  function renderImportProgress() {
    const task = importView.task;
    if (!task || importView.complete === task.id) return;
    const labels = {
      reading: "正在读取记录…",
      statistics: "正在计算统计…",
      settling: "正在校验记录…",
      dashboard: "正在更新看板…",
    };
    const seconds = Math.max(0, Math.floor(((task.finishedAt || Date.now()) - task.startedAt) / 1000));
    const message = localizeText(labels[task.stage] || "正在导入记录…");
    if (!importView.activity) importView.activity = beginRuntimeTask("import", { priority: 2 });
    updateRuntimeTask(importView.activity, task.stage || "import");
    const node = $("#importMessage");
    if (node.firstChild?.textContent !== message || !node.lastElementChild) {
      setImportMessage(message);
      const elapsed = document.createElement("span");
      elapsed.setAttribute("aria-hidden", "true");
      node.append(elapsed);
    }
    node.lastElementChild.textContent = ` · ${localizeText(`已用 ${seconds} 秒`)}`;
  }

  async function pollImportTask(restore = false) {
    if (importView.poll) return;
    importView.poll = true;
    try {
      const response = await fetch(
        "/api/imports",
        importView.activity ? { headers: runtimeRequestHeaders(importView.activity) } : undefined,
      );
      const data = await response.json();
      if (!response.ok) throw new Error(localizeServerError(data, response.status));
      if (!currentMetadata() && !$("#importDialog").hidden && Array.isArray(data.imports))
        renderSourceOptions({ imports: data.imports });
      const task = data.importTask;
      if (!task || importView.complete === task.id) return;
      if (task.status === "published" && !importView.task) return;
      importView.task = task;
      updateImportButton();
      if (task.status === "failed") throw new Error(localizeServerError({ ...task.error, error: task.error?.message }));
      renderImportProgress();
      if (!importView.timer)
        importView.timer = window.setInterval(() => {
          renderImportProgress();
          void pollImportTask();
        }, 1000);
      if (["ready", "published"].includes(task.status)) {
        if (!importView.activity?.user && !context.shouldResumeImport?.()) {
          importView.complete = task.id;
          window.clearInterval(importView.timer);
          importView.timer = null;
          importView.task = null;
          finishRuntimeTask(importView.activity);
          importView.activity = null;
          return;
        }
        context.onSourcesChanged?.();
        updateRuntimeTask(importView.activity, "statistics");
        const result = await loadUsage({
          live: true,
          requiredSourceVersion: task.sourceVersion,
          activity: importView.activity,
          confirmSync: true,
        });
        if (!result) return;
        importView.complete = task.id;
        window.clearInterval(importView.timer);
        importView.timer = null;
        importView.task = null;
        $("#importCandidatesField").hidden = true;
        $("#importCandidates").innerHTML = "";
        renderSourceOptions();
        const hasRecords = result.metadata.homes.some(
          (home) => task.sourceIds.includes(home.id) && home.eventCount > 0,
        );
        const message = hasRecords ? `已导入 ${task.count} 个来源。` : "该目录暂无可统计记录。";
        setImportMessage(message);
        finishRuntimeTask(importView.activity);
        importView.activity = null;
        if (task.warnings?.length) {
          $("#importDiagnostics").hidden = false;
          $("#importDiagnosticsText").textContent = task.warnings.join("\n");
        }
      }
    } catch (error) {
      if (restore && !importView.task) return;
      window.clearInterval(importView.timer);
      importView.timer = null;
      if (importView.task) importView.task.status = "failed";
      setImportMessage(`导入失败：${error.message}`, true);
      if (!importView.activity) importView.activity = beginRuntimeTask("import", { priority: 2 });
      finishRuntimeTask(importView.activity, new Error(`导入失败：${error.message}`));
      importView.activity = null;
    } finally {
      importView.poll = false;
      updateImportButton();
    }
  }

  function openImportDialog() {
    const dialog = $("#importDialog");
    importDialogOpener = document.activeElement;
    dialog.hidden = false;
    renderSourceOptions();
    if (importBusy()) renderImportProgress();
    else void scanImportDirectories();
    void pollImportTask();
    $("#importDialogTitle").focus({ preventScroll: true });
  }

  function renderSourceOptions(metadata = currentMetadata()) {
    const container = $("#sourcePicker");
    if (!container) return;
    const homes = metadata ? homeRowsFromMetadata(metadata) : [];
    const active = quickSelect && container.contains(document.activeElement) ? document.activeElement.dataset : null;
    const scroll = container.scrollTop;
    container.innerHTML = metadata ? renderSourceOptionsHtml(homes, state.excludedHomes, { quickSelect }) : "";
    if (!quickSelect) return;
    const inputs = [...container.querySelectorAll("[data-source-id]")];
    const count = inputs.filter((input) => input.checked).length;
    $("#sourceSelectionCount").textContent = inputs.length ? `${count} / ${inputs.length}` : "";
    $("#selectAllSources").disabled = count === inputs.length;
    if (active) {
      const key = active.sourceOnly ? "sourceOnly" : "sourceId";
      const next = [...container.querySelectorAll("input, button")].find((node) => node.dataset[key] === active[key]);
      next?.focus({ preventScroll: true });
    }
    container.scrollTop = scroll;
  }

  function setSourceOption(id, checked) {
    const excluded = new Set(state.excludedHomes);
    if (checked) excluded.delete(id);
    else excluded.add(id);
    applySourceSelection(excluded);
  }

  // Commit a solo or include-all gesture as one update, keeping preferences
  // for sources that aren't currently mounted.
  function selectSources(only = null) {
    const excluded = new Set(state.excludedHomes);
    for (const input of $("#sourcePicker").querySelectorAll("[data-source-id]")) {
      const id = input.dataset.sourceId;
      if (only && id !== only) excluded.add(id);
      else excluded.delete(id);
    }
    if (excluded.size === state.excludedHomes.length && state.excludedHomes.every((id) => excluded.has(id))) return;
    applySourceSelection(excluded);
  }

  function applySourceSelection(excluded) {
    state.excludedHomes = [...excluded];
    if (quickSelect) renderSourceOptions();
    saveExcludedHomes();
    reconcileQuotaSourceSelection();
    // 勾选变化立即生效：跳过同步直接按新筛选刷新汇总。
    void loadUsage({ skipCheck: true });
  }

  function closeImportDialog() {
    importView.scan++;
    importView.controller?.abort();
    importView.picker?.abort();
    importView.scanning = false;
    $("#importDialog").hidden = true;
    setImportMessage("");
    importDialogOpener?.focus({ preventScroll: true });
    importDialogOpener = null;
  }

  function trapDialogFocus(event, dialog) {
    const controls = [
      ...dialog.querySelectorAll("button, input, select, textarea, summary, a[href], [tabindex]"),
    ].filter((control) => !control.disabled && control.tabIndex >= 0 && control.getClientRects().length > 0);
    if (!controls.length) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (!controls.includes(document.activeElement) || document.activeElement === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  async function submitImportDirectory(event) {
    event.preventDefault();
    const paths = selectedImportPaths();
    if (importBusy() || !paths.length) return;
    importView.submitting = true;
    importView.activity = beginRuntimeTask("import", { user: true });
    updateImportButton();
    setImportMessage("正在识别目录...");
    try {
      const ompPaths = [...document.querySelectorAll("#importCandidates input[data-scope-paths]:checked")].flatMap(
        (input) => JSON.parse(input.dataset.scopePaths),
      );
      const response = await fetch("/api/imports", {
        method: "POST",
        headers: { "content-type": "application/json", ...runtimeRequestHeaders(importView.activity) },
        body: JSON.stringify(ompPaths.length ? { paths, ompPaths: [...new Set(ompPaths)] } : { paths }),
      });
      const data = await response.json();
      if (!response.ok) {
        const message = `${localizeServerError(data, response.status)}${data.path ? ` · ${data.path}` : ""}`;
        throw new Error(message);
      }
      importView.task = data.importTask;
      renderImportProgress();
      void pollImportTask();
    } catch (error) {
      finishRuntimeTask(importView.activity, new Error(`导入失败：${error.message}`));
      importView.activity = null;
      setImportMessage(`导入失败：${error.message}`, true);
    } finally {
      importView.submitting = false;
      updateImportButton();
    }
  }

  async function removeImportDirectory(importPath) {
    const activity = beginRuntimeTask("remove", { user: true });
    try {
      const response = await fetch(`/api/imports?path=${encodeURIComponent(importPath)}`, {
        method: "DELETE",
        headers: runtimeRequestHeaders(activity),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(localizeServerError(data, response.status));
      context.onSourcesChanged?.();
      updateRuntimeTask(activity, "statistics");
      await loadUsage({ activity, confirmSync: true });
    } catch (error) {
      finishRuntimeTask(activity, new Error(`移除失败：${error.message}`));
      throw error;
    } finally {
      finishRuntimeTask(activity);
    }
  }
  return {
    view: importView,
    renderHomes,
    pickImportDirectory,
    setImportMessage,
    readExcludedHomes,
    saveExcludedHomes,
    importBusy,
    selectedImportPaths,
    updateImportButton,
    scanImportDirectories,
    renderImportProgress,
    pollImportTask,
    openImportDialog,
    renderSourceOptions,
    setSourceOption,
    selectSources,
    closeImportDialog,
    trapDialogFocus,
    submitImportDirectory,
    removeImportDirectory,
  };
}

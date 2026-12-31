// Timestamp arrays contain successful submissions in one continuous window.
// Entering a hidden page, off mode or a new scenario starts a new window.
export function numeric(value, name) {
  if (!Number.isFinite(value) || value < 0) throw new TypeError(`${name} must be a finite non-negative number`);
  return value;
}
export function text(value, name) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`Missing ${name}`);
  return value;
}

export function analyzeFrames(frames, elapsedMs, stallsMs = [67, 100]) {
  if (!Array.isArray(frames) || !numeric(elapsedMs, "elapsedMs")) throw new Error("Invalid measurement window");
  const gaps = [];
  let last = -1;
  for (const t of frames) {
    if (numeric(t, "timestamp") <= last || t > elapsedMs) throw new Error("Invalid submission order/window");
    if (last >= 0) gaps.push(t - last);
    last = t;
  }
  gaps.sort((a, b) => a - b);
  const q = (f) => (gaps.length ? gaps[Math.ceil(gaps.length * f) - 1] : null);
  return {
    frames: frames.length,
    elapsedMs,
    firstMs: frames[0] ?? null,
    tailMs: frames.length ? elapsedMs - last : elapsedMs,
    fps: gaps.length ? (1000 * gaps.length) / (last - frames[0]) : null,
    windowFps: (1000 * frames.length) / elapsedMs,
    p50Ms: q(0.5),
    p95Ms: q(0.95),
    p99Ms: q(0.99),
    maxMs: q(1),
    over: Object.fromEntries(stallsMs.map((t) => [t, gaps.filter((dt) => dt > t).length])),
  };
}

export const metrics = [
  "cpuMs",
  "gpuMs",
  "uploadBytes",
  "trackedGpuBytes",
  "heapBytes",
  "processBytes",
  "powerW",
  "powerWindowMs",
  "drawCalls",
  "unreleasedBytes",
  "missedRequests",
];
export const context = (run) => JSON.stringify([run.device, run.viewport, run.dpr, run.theme, run.seed]);

// A workload names one fixed replay (including start state and duration).
// Never compare the new action with the old, cheaper rehearsal.
export function compareMotion(before, after) {
  const key = (r) => JSON.stringify([context(r), r.initial, r.workload, r.actions]);
  const active = (r) => r.source === "player" && r.scenario === "motion" && r.workload;
  const earlier = before.filter(active);
  const result = [];
  for (const run of after.filter(active)) {
    const index = earlier.findIndex((r) => key(r) === key(run));
    if (index < 0) continue;
    const [base] = earlier.splice(index, 1);
    const delta = {};
    for (const k of ["firstMs", "fps", "p95Ms", "p99Ms", "maxMs", ...metrics]) {
      if (k === "powerWindowMs" || (k === "powerW" && base.powerWindowMs !== run.powerWindowMs)) continue;
      if (run[k] != null && base[k] != null) delta[k] = run[k] - base[k];
    }
    result.push({ workload: run.workload, before: base.file, after: run.file, delta });
  }
  return result;
}

// Optional per-submission instrumentation. Do not infer absent counters as 0.
export function samplePeaks(samples, count) {
  if (!Array.isArray(samples)) throw new Error("Invalid sample data");
  if (!samples.length) return {};
  if (samples.length !== count) throw new Error("Partial submission samples");
  const fields = ["cpuMs", "gpuMs", "uploadBytes", "trackedGpuBytes", "heapBytes", "processBytes", "drawCalls"];
  const keys = Object.keys(samples[0]);
  const peaks = {};
  for (const row of samples) {
    if (Object.keys(row).length !== keys.length) throw new Error("Partial metrics");
    for (const k of keys) {
      if (!fields.includes(k)) throw new Error(`Unknown per-frame metric ${k}`);
      if (k !== "cpuMs" && k !== "gpuMs" && !Number.isSafeInteger(row[k])) throw new Error(`Expected integer ${k}`);
      peaks[k] = Math.max(peaks[k] ?? 0, numeric(row[k], k));
    }
  }
  for (const k of ["cpuMs", "gpuMs"])
    if (keys.includes(k)) {
      const ordered = samples.map((row) => row[k]).sort((a, b) => a - b);
      peaks[k] = ordered[Math.ceil(0.95 * count) - 1];
    }
  return peaks;
}

export function observe(run, spec, policy, issues) {
  const { fail, gap, warn } = issues;
  const { scenario, role, revision, source, device, viewport, dpr, theme, seed, initial, workload } = run;
  if (role !== spec.role || revision !== spec.revision) throw new Error("Wrong role or revision on trace");
  if (!Object.values(policy.stages).some((group) => group.runs.includes(scenario)))
    throw new Error(`Unknown scenario: ${scenario}`);
  if (!["player", "simulation"].includes(source)) throw new Error("Expected player or simulation trace");
  text(device, "device");
  text(theme, "theme");
  if (!numeric(dpr, "dpr")) throw new Error("Invalid DPR");
  if (scenario === "interaction") text(initial, "initial state");
  if (
    !Array.isArray(viewport) ||
    viewport.length !== 2 ||
    !viewport.every((x) => Number.isSafeInteger(x) && x > 0) ||
    !Number.isSafeInteger(seed)
  )
    throw new Error("Invalid viewport or seed");
  const stats = analyzeFrames(run.frames, run.elapsedMs, policy.review.stallsMs);
  const actions = run.actions ?? [];
  if (!Array.isArray(actions) || actions.some((a) => !Object.hasOwn(spec.actions, a)))
    throw new Error("Unknown action on trace");
  if (scenario === "motion" && !actions.length) gap("Missing measured actions");
  if (scenario === "motion" && !workload?.trim()) gap("Identify the exact replay workload");
  const counters = run.metrics ?? {};
  if (typeof counters !== "object" || Array.isArray(counters)) throw new Error("Invalid metrics");
  const peaks = samplePeaks(run.samples ?? [], stats.frames);
  if (Object.keys(peaks).some((k) => Object.hasOwn(counters, k))) throw new Error("Duplicate metrics");
  const measured = { ...counters, ...peaks };
  for (const [k, v] of Object.entries(measured)) {
    if (!metrics.includes(k)) throw new Error(`Unknown metric: ${k}`);
    numeric(v, k);
    if ((k.endsWith("Bytes") || k === "drawCalls" || k === "missedRequests") && !Number.isSafeInteger(v))
      throw new Error(`Expected integer ${k}`);
  }
  if (measured.powerW != null && !(measured.powerWindowMs > 0 && measured.powerWindowMs <= run.elapsedMs))
    gap(`${scenario}: missing or invalid power window`);
  if (measured.unreleasedBytes > 0) fail(`${scenario}: tracked resources remain after teardown`);
  if (measured.missedRequests > 0) warn(`${scenario}: missed requests ${measured.missedRequests}`);
  if (["off", "hidden"].includes(scenario)) {
    if (stats.frames || measured.uploadBytes > 0 || measured.drawCalls > 0)
      fail(`${scenario}: character still drawing`);
    if (measured.uploadBytes == null || measured.drawCalls == null) gap(`${scenario}: missing activity counters`);
  } else if (scenario === "idle") {
    if (measured.uploadBytes == null || measured.drawCalls == null) gap("idle: missing activity counters");
  } else if (!stats.frames) gap(`${scenario}: no submissions`);
  if (["motion", "sustained"].includes(scenario)) {
    if (stats.fps === null) gap(`${scenario}: no frame intervals`);
    else {
      if (Math.abs(stats.fps - policy.displayHz) > policy.review.fpsTolerance)
        warn(`${scenario}: review actual cadence ${stats.fps.toFixed(3)}`);
      if (stats.p99Ms >= policy.review.p99Ms || stats.over[100] || stats.tailMs >= 100)
        warn(`${scenario}: inspect stalls and end of window`);
      if (stats.elapsedMs < spec.windowMs[scenario]) gap(`${scenario}: short capture`);
      if (stats.firstMs > 100 && stats.windowFps < policy.displayHz - policy.review.fpsTolerance)
        warn(`${scenario}: inspect startup latency separately`);
    }
  }
  if (source !== "player") gap(`${scenario}: simulation cannot verify playback`);
  if (!Array.isArray(run.events)) throw new Error("Missing events array");
  let previous = -1;
  const ids = new Set(),
    conditions = new Map(),
    trials = [],
    outcomes = [];
  for (const e of run.events) {
    if (numeric(e.t, "event.t") < previous || e.t > run.elapsedMs) throw new Error("Invalid event order/window");
    previous = e.t;
    if (
      ![
        "condition",
        "contact",
        "cut",
        "recover",
        "declined",
        "stale",
        "repeat",
        "finish",
        "input",
        "resume",
        "switch",
      ].includes(e.kind)
    )
      throw new Error(`Unknown event ${e.kind}`);
    if (["off", "hidden"].includes(scenario) && ["contact", "finish"].includes(e.kind))
      fail(`${scenario}: hidden action advanced`);
    if (["declined", "stale", "repeat"].includes(e.kind) && e.advanced !== false)
      fail(`${scenario}: unconfirmed or duplicate advancement`);
    if (e.kind === "condition") {
      text(e.take, "take");
      if (
        conditions.has(e.take) ||
        !["control", "changed"].includes(e.variant) ||
        !Number.isSafeInteger(e.atMs) ||
        e.atMs < 0
      )
        throw new Error("Invalid or duplicate trial condition");
      conditions.set(e.take, { variant: e.variant, atMs: e.atMs });
    }
    if (["contact", "finish", "recover"].includes(e.kind)) {
      const f = e.frame;
      if (!Number.isInteger(f) || f < 0 || f >= run.frames.length || run.frames[f] > e.t || run.frames[f + 1] <= e.t)
        fail(`${scenario}: event does not match latest submitted frame`);
    }
    if (e.kind === "contact") {
      const id = JSON.stringify([text(e.take, "take"), text(e.marker, "marker")]);
      if (ids.has(id)) fail(`${scenario}: duplicate contact ${id}`);
      ids.add(id);
      const action = spec.actions[e.action];
      const mark = action?.markers?.find((m) => m.id === e.marker);
      if (!actions.includes(e.action) || !mark || mark.atMs !== e.atMs || e.confirmed !== true)
        fail(`${scenario}: unconfirmed or mistimed event ${id}`);
      if (e.action === spec.probe.action && e.marker === spec.probe.marker) {
        if (!spec.probe.outcomes.includes(e.outcome)) fail("Unknown outcome");
        outcomes.push(e.outcome);
        const condition = conditions.get(e.take);
        if (condition && condition.atMs <= e.atMs) trials.push({ ...condition, outcome: e.outcome });
      }
    }
  }
  if (scenario === "interaction") {
    const cut = run.events.findIndex((e) => e.kind === "cut");
    if (
      cut < 0 ||
      !run.events.slice(0, cut).some((e) => e.kind === "input") ||
      !run.events.slice(cut + 1).some((e) => e.kind === "recover" && run.frames[e.frame] > run.events[cut].t)
    )
      gap("interaction: need input, interruption and a newly presented recovery");
  }
  for (const kind of ["resume", "switch"])
    if (scenario === kind && !run.events.some((e) => e.kind === kind && run.frames.at(-1) >= e.t))
      gap(`${kind}: missing lifecycle event followed by a submission`);
  return {
    scenario,
    source,
    device,
    viewport,
    dpr,
    theme,
    seed,
    initial,
    workload,
    actions,
    ...stats,
    ...measured,
    outcomes,
    trials,
  };
}

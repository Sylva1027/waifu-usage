import { readFile } from "node:fs/promises";
import path from "node:path";
import { compareBuilds, digest, fingerprint, groups, inventory, json } from "./cost.mjs";
import { compareMotion, context, metrics, numeric, observe, text } from "./observations.mjs";
import { timeline } from "./presentation.mjs";

export const policy = await json(new URL("./policy.json", import.meta.url));
export const roles = await json(new URL("./roles.json", import.meta.url));
const stages = Object.keys(policy.stages);
const drivers = ["rigid", "rig", "guide", "target", "surface", "shape", "shader", "local", "baked", "custom"];

export function plan(role) {
  if (!Object.hasOwn(roles, role)) throw new Error(`Unknown role ${role}`);
  const { parts, ...probe } = structuredClone(roles[role]);
  return {
    schema: 1,
    role,
    revision: "draft",
    displayHz: policy.displayHz,
    // Authoring evidence stays separate from distributed assets and runtime samples.
    proofStorage: { format: "waifu-chunk-1", captures: [] },
    probe,
    frozenControls: null,
    parts: Object.entries(parts).map(([id, [driver, control]]) => ({ id, driver, control })),
    actions: {
      [probe.action]: { durationMs: null, channels: Object.keys(parts), markers: [{ id: probe.marker, atMs: null }] },
    },
    files: Object.fromEntries(groups.map((g) => [g, []])),
    sharedIncluded: false,
    runs: [],
    windowMs: { ...policy.windowMs },
    reviews: Object.fromEntries(
      Object.values(policy.stages)
        .flatMap((s) => s.reviews)
        .map((k) => [k, null]),
    ),
    hours: { authoring: null, rework: null },
    holdoutAction: null,
    limits: {},
  };
}

function validate(spec, issues) {
  if (spec.schema !== 1) throw new Error("Expected a studio v1 character record");
  text(spec.role, "role");
  text(spec.revision, "revision");
  const { probe, parts, actions } = spec;
  if (spec.displayHz !== policy.displayHz) issues.fail(`Expected ${policy.displayHz} Hz presentation`);
  for (const key of ["action", "intent", "marker", "condition", "change", "interrupt", "holdout"])
    text(probe[key], key);
  if (
    !Array.isArray(probe.outcomes) ||
    probe.outcomes.length !== 2 ||
    new Set(probe.outcomes.map((o) => text(o, "outcome"))).size !== 2
  )
    throw new Error("Need distinct ordinary and counterexample outcomes");
  const controls = new Set();
  for (const part of parts) {
    const { id, driver } = part;
    text(id, "part.id");
    text(part.control, "part.control");
    if (!drivers.includes(driver) || controls.has(id)) throw new Error(`Invalid driver or duplicate part: ${id}`);
    controls.add(id);
    if (["baked", "local", "custom"].includes(driver)) {
      if (!part.reason?.trim() || !part.scope?.trim() || !part.comparison)
        issues.gap(`${id}: describe extent, reason and reference comparison`);
    }
  }
  if (!Object.hasOwn(actions, probe.action)) throw new Error("Missing probe action");
  for (const [name, action] of Object.entries(actions)) {
    text(name, "action");
    if (
      !Array.isArray(action.channels) ||
      !action.channels.length ||
      new Set(action.channels).size !== action.channels.length
    )
      throw new Error(`Missing or duplicate channels in ${name}`);
    for (const c of action.channels) if (!controls.has(c)) throw new Error(`Unknown controller ${c}`);
    if (!Array.isArray(action.markers)) throw new Error("Missing markers array");
    if (action.durationMs === null || action.markers.some((m) => m.atMs === null))
      issues.gap(`Unmeasured timing: ${name}`);
    else timeline(action.durationMs, action.markers);
    if (name === probe.action && !action.markers.some((m) => m.id === probe.marker))
      throw new Error(`Missing contact marker ${probe.marker}`);
  }
  for (const k of ["motion", "sustained"])
    if (!numeric(spec.windowMs[k], `windowMs.${k}`)) throw new Error("Empty window");
  if (typeof spec.sharedIncluded !== "boolean") throw new Error("Specify sharedIncluded");
  if (!Array.isArray(spec.runs)) throw new Error("Expected runs array");
  if (!spec.limits || Array.isArray(spec.limits) || typeof spec.limits !== "object")
    throw new Error("Expected limits object");
}

function checks() {
  const errors = [],
    missing = [],
    warnings = [];
  const issues = { fail: (m) => errors.push(m), gap: (m) => missing.push(m), warn: (m) => warnings.push(m) };
  return { errors, missing, warnings, issues };
}

function enforce(limits, values, issues) {
  const names = [
    ...groups,
    "roleBytes",
    "payloadBytes",
    "addedPayloadBytes",
    "proofBytes",
    "authoringHours",
    "reworkHours",
    "firstMs",
    "p99Ms",
    "maxMs",
    ...metrics,
  ];
  for (const [name, max] of Object.entries(limits)) {
    if (!names.includes(name)) throw new Error(`Unknown budget ${name}`);
    numeric(max, name);
    if (values[name] == null) issues.gap(`Unmeasured budget ${name}`);
    else if (values[name] > max) issues.fail(`${name}: ${values[name]} > ${max}`);
  }
}

function assessRuns(runs, required, spec, issues) {
  const players = runs.filter((r) => r.source === "player");
  const { gap } = issues;
  for (const scenario of required.flatMap((s) => s.runs))
    if (!players.some((r) => r.scenario === scenario)) gap(`Need player run: ${scenario}`);
  const motion = players.filter((r) => r.scenario === "motion");
  for (const k of required.flatMap((s) => s.measure))
    if (!motion.length || motion.some((r) => r[k] == null)) gap(`Missing motion metric ${k}`);
  const interactions = players
    .filter((r) => r.scenario === "interaction")
    .flatMap((run) => run.trials.map((trial) => ({ run, ...trial })));
  if (
    !interactions.some(
      (a) =>
        a.variant === "control" &&
        a.outcome === spec.probe.outcomes[0] &&
        interactions.some(
          (b) =>
            a.run !== b.run &&
            a.run.initial === b.run.initial &&
            context(a.run) === context(b.run) &&
            a.atMs === b.atMs &&
            b.variant === "changed" &&
            b.outcome === spec.probe.outcomes[1],
        ),
    )
  )
    gap("Need paired interaction outcomes at matching condition time, opening, device, viewport, theme and seed");
  if (required.length >= 2 && !motion.some((r) => r.actions.includes(spec.holdoutAction)))
    gap("No measured holdout playback");
  if (required.length === 3) {
    if (
      !motion.some((m) =>
        players.some(
          (r) =>
            r.scenario === "off" &&
            context(m) === context(r) &&
            r.powerWindowMs === m.powerWindowMs &&
            r.powerW != null,
        ),
      )
    )
      gap("Need matched off/power control");
    if (!players.some((r) => r.scenario === "switch" && r.unreleasedBytes === 0)) gap("Need switch teardown counters");
    for (const key of ["trackedGpuBytes", "heapBytes", "processBytes"])
      if (!players.some((r) => r.scenario === "sustained" && r[key] != null)) gap(`Missing sustained metric ${key}`);
  }
}

export async function audit(filename, stage = "pilot", baselineFile) {
  if (!stages.includes(stage)) throw new Error("Stage must be pilot, series or release");
  const { issues, errors, missing, warnings } = checks();
  const { gap, fail } = issues;
  const required = stages.slice(0, stages.indexOf(stage) + 1).map((k) => policy.stages[k]);
  const root = path.dirname(path.resolve(filename));
  const resolve = (file) => path.resolve(root, text(file, "reference"));
  const spec = await json(filename);
  validate(spec, issues);
  const { role, revision, files, hours, limits } = spec;
  const captures = [],
    proofFiles = new Map();
  if (spec.proofStorage != null) {
    const proof = spec.proofStorage;
    if (proof.format !== "waifu-chunk-1" || !Array.isArray(proof.captures))
      throw new Error("Invalid proof storage declaration");
    if (proof.captures.length) {
      const { verifyTag } = await import("./proof-store.mjs");
      const seen = new Set();
      for (const { directory, tag, manifest } of proof.captures) {
        const dir = resolve(directory);
        const receipt = verifyTag(dir, tag, proofFiles);
        if (seen.has(receipt.manifest)) throw new Error("Duplicate capture");
        seen.add(receipt.manifest);
        if (manifest !== receipt.manifest) fail("Unpinned or changed capture " + tag);
        if (receipt.rawChunks) fail("Import raw vertex chunks to the edition store before audit: " + tag);
        captures.push({ directory, ...receipt });
      }
    }
  }
  const artifacts = await inventory(root, files);
  const t = artifacts.totals;
  if (!t.roleBytes) gap("No role payload");
  if (!t.pack && !(t.motion && t.appearance)) gap("Need both motion and appearance or a packed role");
  if (spec.sharedIncluded && t.shared) fail("Shared code counted twice");
  if (!spec.sharedIncluded && !t.shared) gap("Missing shared cost");
  if (stage === "release")
    for (const name of ["installer", "installed", "patch"]) if (!t[name]) gap(`Missing release artifact: ${name}`);
  const frozenControls = spec.frozenControls ? await fingerprint(resolve(spec.frozenControls)) : null;
  if (!frozenControls) gap("Need frozen rest shape and binding reference");
  const reviewed = {};
  for (const name of required.flatMap((s) => s.reviews)) {
    const review = spec.reviews?.[name];
    if (!review?.file || !review.note?.trim()) gap(`Missing review: ${name}`);
    else {
      reviewed[name] = { ...review, ...(await fingerprint(resolve(review.file))) };
      if (review.decision === "fail") fail(`Review failed: ${name}`);
      else if (review.decision !== "pass") gap(`Review not decided: ${name}`);
    }
  }
  const comparisons = {};
  for (const part of spec.parts)
    if (part.comparison) comparisons[part.id] = await fingerprint(resolve(part.comparison));
  const runs = [];
  for (const file of spec.runs) {
    const raw = await readFile(resolve(file));
    const sha256 = digest(raw);
    if (runs.some((r) => r.sha256 === sha256)) throw new Error(`Duplicate run ${file}`);
    const run = observe(JSON.parse(raw.toString("utf8").replace(/^\uFEFF/, "")), spec, policy, issues);
    runs.push({ ...run, file, sha256 });
  }
  assessRuns(runs, required, spec, issues);
  const values = { ...t };
  if (captures.length) values.proofBytes = [...proofFiles.values()].reduce((a, b) => a + b, 0);
  for (const k of ["authoring", "rework"]) {
    if (hours?.[k] == null) gap(`Missing hours: ${k}`);
    else values[`${k}Hours`] = numeric(hours[k], k);
  }
  for (const r of runs)
    if (r.source === "player" && !["off", "hidden"].includes(r.scenario)) {
      for (const k of [...metrics, "firstMs", "p99Ms", "maxMs"])
        if (r[k] != null) values[k] = Math.max(values[k] ?? 0, r[k]);
    }
  let comparison = null;
  const actions = Object.keys(spec.actions);
  if (stage !== "pilot") {
    if (limits.payloadBytes == null && limits.addedPayloadBytes == null)
      gap("Set an evidence-based payload or increment budget");
    if (
      !["cpuMs", "gpuMs", "uploadBytes", "trackedGpuBytes", "heapBytes", "processBytes"].some((k) => limits[k] != null)
    )
      gap("Set an evidence-based runtime budget");
  }
  if (baselineFile) {
    const raw = await readFile(baselineFile);
    const base = JSON.parse(raw.toString("utf8").replace(/^\uFEFF/, ""));
    if (base.kind !== "studio-audit-v1" || base.role !== role || base.revision === revision || base.status !== "pass")
      throw new Error("Need a passing, distinct baseline for this role");
    const changes = compareBuilds(base.artifacts, artifacts);
    const newActions = actions.filter((a) => !base.actions.includes(a));
    const removedActions = base.actions.filter((a) => !actions.includes(a));
    comparison = { revision: base.revision, sha256: digest(raw), ...changes, newActions, removedActions };
    comparison.runtime = compareMotion(base.runs, runs);
    if (stage !== "pilot" && !comparison.runtime.length)
      gap("Repeat a baseline motion workload under matched conditions");
    values.addedPayloadBytes = changes.delta.payloadBytes;
    if (base.sharedIncluded !== spec.sharedIncluded) gap("Shared packaging changed, re-establish comparable costs");
    comparison.hoursDelta = Object.fromEntries(
      ["authoringHours", "reworkHours"]
        .filter((k) => values[k] != null && base.values[k] != null)
        .map((k) => [k, values[k] - base.values[k]]),
    );
    if (Object.values(comparison.hoursDelta).some((n) => n < 0)) gap("Cumulative work hours decreased");
    if (stage !== "pilot" && frozenControls?.sha256 !== base.frozenControls?.sha256)
      gap("Rest shape or binding changed. Isolate the new action on frozen controls.");
    if (stage !== "pilot" && (!newActions.includes(spec.holdoutAction) || removedActions.length))
      gap("Need an added holdout action without removing baseline actions");
    if (stage !== "pilot") {
      const measured = runs.filter((r) => r.source === "player" && r.scenario === "motion").flatMap((r) => r.actions);
      for (const name of newActions) if (!measured.includes(name)) gap(`No motion measurement for new action: ${name}`);
    }
  } else if (stage !== "pilot") gap("Need frozen baseline for incremental cost");
  enforce(limits, values, issues);
  const status = errors.length ? "fail" : missing.length ? "incomplete" : warnings.length ? "review" : "pass";
  return {
    kind: "studio-audit-v1",
    role,
    revision,
    stage,
    status,
    errors,
    missing,
    warnings,
    configHash: digest(JSON.stringify({ spec, policy })),
    actions,
    sharedIncluded: spec.sharedIncluded,
    frozenControls,
    captures,
    artifacts,
    comparison,
    runs,
    values,
    limits,
    reviewed,
    comparisons,
  };
}

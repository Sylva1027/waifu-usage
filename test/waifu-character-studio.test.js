import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { audit, plan, roles, policy } from "../scripts/waifu/studio/audit.mjs";
import { inventory, json, portfolio } from "../scripts/waifu/studio/cost.mjs";
import { analyzeFrames, samplePeaks } from "../scripts/waifu/studio/observations.mjs";
import { capture, createPresentation } from "../scripts/waifu/studio/presentation.mjs";
import { inspectStreams } from "../scripts/waifu/studio/streams.mjs";
import { instrumentWebGL } from "../scripts/waifu/studio/webgl.mjs";

const command = fileURLToPath(new URL("../scripts/waifu/studio/cli.mjs", import.meta.url));
const tmp = async (t) => {
  const dir = await mkdtempDisposable(path.join(tmpdir(), "waifu-studio-"));
  t.after(() => dir.remove());
  return dir.path;
};
const dump = (f, o) => writeFile(f, JSON.stringify(o));
test("six independent editable briefs have distinct trials and actionable missing evidence", async (t) => {
  const root = await tmp(t);
  assert.equal(policy.displayHz, 30);
  assert.deepEqual(Object.keys(roles).sort(), ["chatgpt", "claude", "deepseek", "grok", "kimi", "qwen"]);
  const actions = new Set();
  for (const role of Object.keys(roles)) {
    const spec = plan(role);
    const name = path.join(root, `${role}.json`);
    await dump(name, spec);
    const report = await audit(name);
    assert.equal(report.status, "incomplete");
    assert.ok(report.missing.some((s) => s.includes("player")));
    actions.add(spec.probe.action);
    spec.probe.outcomes.pop();
    assert.equal(plan(role).probe.outcomes.length, 2);
  }
  assert.equal(actions.size, 6);
});
test("presentation resolves authored events once across cadence changes and deferred callbacks", () => {
  for (const hz of [24, 30, 60, 120]) {
    let elapsed = 0,
      done = 0;
    const at = [];
    const player = createPresentation({
      durationMs: 2700,
      markers: [
        { id: "target", atMs: 1835 },
        { id: "contact", atMs: 1836 },
        { id: "release", atMs: 1837 },
      ],
      advance: (dt) => {
        elapsed += dt;
      },
      contact: (id) => at.push([id, elapsed]),
      complete: () => done++,
    });
    assert.equal(player.request(1), null);
    const draw = (i) => player.commit(structuredClone(player.request(i)), () => true);
    for (let f = 0; (f * 1000) / hz < 2700; f++) {
      const i = Math.round((f * 1000) / hz);
      assert.equal(draw(i), "shown");
      assert.equal(draw(i), "repeat");
      assert.equal(done, 0);
    }
    assert.equal(draw(2700), "shown");
    assert.equal(player.request(2700), null);
    assert.deepEqual(at, [
      ["target", 1835],
      ["contact", 1836],
      ["release", 1837],
    ]);
    assert.deepEqual([done, elapsed], [1, 2700]);
  }
});
test("stale, declined, refit, hidden, cross-instance and cut leave no false memory", () => {
  let last = null,
    contacts = 0;
  const options = {
    durationMs: 500,
    markers: [{ id: "hit", atMs: 220 }],
    abort: (t) => {
      last = t;
    },
    contact: () => contacts++,
    complete: () => assert.fail("false completion"),
  };
  const p = createPresentation(options),
    other = createPresentation(options);
  const stale = () => assert.fail("painted stale result");
  const initial = p.request(0);
  assert.equal(p.commit(other.request(0), stale), "stale");
  assert.equal(
    p.commit(initial, () => true),
    "shown",
  );
  const earlier = p.request(230),
    later = p.request(230);
  assert.equal(p.commit(earlier, stale), "stale");
  assert.equal(
    p.commit(later, () => false),
    "declined",
  );
  assert.equal(p.commit(later, stale), "stale");
  const moving = p.request(220);
  p.invalidate();
  assert.equal(p.commit(moving, stale), "stale");
  const previous = p.request(230);
  p.pause();
  assert.equal(p.request(250), null);
  p.pause(false);
  assert.equal(p.commit(previous, stale), "stale");
  assert.equal(contacts, 0);
  p.commit(p.request(220), () => true);
  const tail = p.request(500);
  assert.equal(p.request(219), null);
  assert.ok(p.cut());
  assert.equal(p.commit(tail, stale), "stale");
  assert.deepEqual([last, contacts], [220, 1]);
  assert.equal(p.cut(), false);
});
test("bookmarks skip earlier outcomes and reject inconsistent time", () => {
  const trace = [];
  const p = createPresentation({
    durationMs: 8,
    startMs: 4,
    markers: [
      { id: "before", atMs: 3 },
      { id: "current", atMs: 4 },
    ],
    contact: (id) => trace.push(id),
  });
  p.commit(p.request(4), () => true);
  assert.deepEqual(trace, []);
  assert.throws(() => p.request(NaN));
  for (const points of [
    [5, 4],
    [3, 11],
    [5, -1],
  ])
    assert.throws(() =>
      createPresentation({ durationMs: 10, markers: points.map((atMs, i) => ({ id: String(i), atMs })) }),
    );
});
test("cut inside a contact stops subsequent markers and restoring a bookmark preserves ownership", () => {
  const events = [];
  const markers = [
    { id: "pick", atMs: 300 },
    { id: "grip", atMs: 300 },
    { id: "put", atMs: 700 },
  ];
  const options = { durationMs: 1000, markers, abort: (t) => events.push(t), complete: () => events.push("done") };
  const p = createPresentation({
    ...options,
    contact: (id) => {
      events.push(id);
      p.cut();
    },
  });
  p.commit(p.request(0), () => true);
  assert.equal(
    p.commit(p.request(1000), () => true),
    "interrupted",
  );
  assert.deepEqual(events, ["pick", 300]);
  const bookmark = structuredClone(p.checkpoint());
  assert.throws(() => createPresentation({ ...options, bookmark, markers: markers.slice(1) }));
  const restored = createPresentation({ ...options, bookmark, contact: (id) => events.push(id) });
  restored.commit(restored.request(300), () => true);
  restored.commit(restored.request(1000), () => true);
  assert.deepEqual(events, ["pick", 300, "grip", "put", "done"]);
});
test("pause during advance cannot trigger a contact before resumption", () => {
  const log = [];
  const p = createPresentation({
    durationMs: 100,
    markers: [{ id: "contact", atMs: 40 }],
    advance: () => p.pause(),
    contact: (id) => log.push(id),
  });
  p.commit(p.request(0), () => true);
  assert.equal(
    p.commit(p.request(100), () => true),
    "interrupted",
  );
  assert.deepEqual(log, []);
  p.pause(false);
  p.commit(p.request(40), () => true);
  assert.deepEqual(log, ["contact"]);
});
test("observer separates submissions, wall window and missing measurements", () => {
  let now = 0;
  const cap = capture({ source: "player", role: "chatgpt", scenario: "motion" }, () => now);
  for (now of [30, 60, 90, 210]) cap.submitted();
  cap.event({ kind: "input" });
  now = 240;
  const r = cap.finish();
  assert.equal(r.events[0].t, 210);
  assert.throws(() => cap.submitted());
  const stats = analyzeFrames(r.frames, r.elapsedMs);
  assert.equal(stats.p99Ms, 120);
  assert.equal(stats.firstMs, 30);
  assert.equal(stats.over[100], 1);
  assert.equal(analyzeFrames([], 600).fps, null);
  for (const timestamps of [[1, 1], [2, 1], [-1], [NaN], [11]]) assert.throws(() => analyzeFrames(timestamps, 10));
});
test("static attribute detection uses exact bytes, respects view offsets and rejects changed topology", () => {
  const probe = inspectStreams(2, { position: 1, color: 1 });
  const v = new Uint8Array([9, 0, 1, 2, 3]).subarray(1),
    ix = new Uint8Array([0, 1]);
  probe.sample(v, ix);
  assert.throws(() => probe.result());
  v[0] = 1;
  probe.sample(v, ix);
  assert.deepEqual(probe.result(), {
    vertices: 2,
    frames: 2,
    changedVertices: { position: 1, color: 0 },
    submitted: 10,
    avoidable: 2,
    ifSplit: 8,
  });
  v[3] = 4;
  probe.sample(v, ix);
  assert.equal(probe.result().avoidable, 0);
  assert.throws(() => probe.sample(v, ix.reverse()), /Topology/);
  assert.throws(() => inspectStreams(10, { a: 5 }));
});
test("physical groups reject double counting without deduplicating separately shipped copies", async (t) => {
  const dir = await tmp(t);
  for (const name of ["x", "y"]) await writeFile(path.join(dir, name), "same");
  await assert.rejects(inventory(dir, { shared: ["x"], motion: ["./x"] }), /Double/);
  await assert.rejects(inventory(dir, { pack: ["y"], motion: ["x"] }), /either/);
  const r = await inventory(dir, { motion: ["x", "y"] });
  assert.equal(r.totals.motion, 8);
  assert.deepEqual(r.identicalPayloads, [{ bytes: 4, paths: ["x", "y"] }]);
});

test("WebGL instrumentation separates capacity, changed bytes, VAOs, draws and cleanup", () => {
  const noop = () => {};
  const native = {
    ELEMENT_ARRAY_BUFFER: 2,
    bindVertexArray: noop,
    bindBuffer: noop,
    bufferData: noop,
    bufferSubData: noop,
    deleteBuffer: noop,
    drawElements: noop,
  };
  let t = 5;
  const meter = instrumentWebGL(native, () => t);
  const { gl } = meter;
  const a = {},
    b = {},
    c = {};
  gl.bindBuffer(1, a);
  gl.bufferData(1, 512, 0);
  assert.equal(meter.totals().uploadBytes, 0);
  meter.begin();
  gl.bufferSubData(1, 10, new Uint32Array(20), 1, 3);
  gl.bindBuffer(2, b);
  gl.bufferData(2, new Uint16Array(15), 0, 3);
  gl.bindVertexArray({});
  gl.bindBuffer(2, c);
  gl.bufferData(2, new Uint8Array(6), 0);
  gl.bindVertexArray(null);
  gl.bufferSubData(2, 12, new DataView(new ArrayBuffer(8)));
  gl.drawElements();
  gl.deleteBuffer(a);
  t = 8;
  assert.deepEqual(meter.end(), { cpuMs: 3, uploadBytes: 50, drawCalls: 1, trackedGpuBytes: 542 });
  assert.throws(() => gl.bufferSubData(2, 12, new Uint32Array(32)));
  gl.deleteBuffer(b);
  gl.deleteBuffer(c);
  assert.equal(meter.totals().trackedGpuBytes, 0);
  assert.throws(meter.end);
});

// Synthetic files and timestamps only. A positive fixture exercises the
// checker and makes no claims about a character, device or installer.
async function fixture(t) {
  const dir = await tmp(t);
  const file = (name) => path.join(dir, name);
  const spec = plan("chatgpt");
  spec.revision = "test-1";
  spec.frozenControls = "rest";
  spec.actions.catch = { durationMs: 900, markers: [{ id: "reach", atMs: 550 }], channels: ["hands", "spirit"] };
  spec.hours = { authoring: 1, rework: 0 };
  spec.windowMs = { motion: 1000, sustained: 1000 };
  spec.limits = { addedPayloadBytes: 12, cpuMs: 3 };
  for (const [name, data] of Object.entries({
    review: "fixture",
    rest: "controls",
    shared: "abcd",
    pack: "test",
    patch: "delta",
    installed: "installed",
    installer: "zip",
  })) {
    await writeFile(file(name), data);
    if (name in spec.files) spec.files[name] = [name];
  }
  for (const k of Object.keys(spec.reviews))
    spec.reviews[k] = { file: "review", decision: "pass", note: `fixture ${k}` };
  const runs = {};
  for (const scenario of Object.values(policy.stages).flatMap((s) => s.runs)) {
    for (const label of scenario === "interaction" ? ["caught", "missed"] : [scenario]) {
      const quiet = ["off", "hidden"].includes(scenario);
      const events =
        scenario === "interaction"
          ? [
              { kind: "condition", take: "a", variant: label === "caught" ? "control" : "changed", atMs: 500, t: 500 },
              {
                kind: "contact",
                t: 567,
                frame: 17,
                action: "catch",
                marker: "reach",
                take: "a",
                atMs: 550,
                confirmed: true,
                outcome: label,
              },
              { kind: "input", t: 615 },
              { kind: "cut", t: 620 },
              { kind: "recover", t: 710, frame: 21 },
            ]
          : ["switch", "resume"].includes(scenario)
            ? [{ kind: scenario, t: 15 }]
            : [];
      runs[label] = {
        role: spec.role,
        revision: spec.revision,
        source: "player",
        device: "unit",
        workload: "catch-1s",
        dpr: 1,
        initial: "start-1",
        theme: "dark",
        seed: 2,
        viewport: [1280, 720],
        scenario,
        actions: quiet ? [] : ["catch"],
        frames: quiet ? [] : Array.from({ length: 30 }, (_, i) => Math.round((i * 1000) / 30)),
        elapsedMs: 1000,
        events,
        metrics: {
          cpuMs: 2,
          uploadBytes: quiet ? 0 : 50,
          drawCalls: quiet ? 0 : 45,
          trackedGpuBytes: 120,
          heapBytes: 30,
          processBytes: 200,
          gpuMs: 0.9,
          powerW: 4,
          powerWindowMs: 1000,
          unreleasedBytes: 0,
        },
      };
    }
  }
  const run = async (stage = "pilot", baseline) => {
    spec.runs = Object.keys(runs);
    await Promise.all(Object.entries(runs).map(([key, value]) => dump(file(key), value)));
    await dump(file("spec.json"), spec);
    return audit(file("spec.json"), stage, baseline);
  };
  const freeze = async () => {
    delete spec.limits.addedPayloadBytes;
    const before = await run();
    assert.equal(before.status, "pass");
    await dump(file("base"), before);
    spec.revision = "test-2";
    spec.limits.addedPayloadBytes = 12;
    for (const r of Object.values(runs)) r.revision = spec.revision;
    spec.holdoutAction = "turn";
    spec.actions.turn = { durationMs: 500, markers: [], channels: ["tail"] };
    runs.reference = structuredClone(runs.motion);
    runs.motion.workload = "catch-and-turn-1s";
    runs.motion.actions.push("turn");
    await writeFile(file("pack"), "expanded");
    return file("base");
  };
  return { file, spec, runs, run, freeze };
}
test("per-frame CPU and GPU P95 and peak bytes reject partial coverage", () => {
  const samples = Array.from({ length: 20 }, (_, i) => ({ cpuMs: i, gpuMs: i + 0.25, uploadBytes: 100 * i }));
  assert.deepEqual(samplePeaks(samples, 20), { cpuMs: 18, gpuMs: 18.25, uploadBytes: 1900 });
  assert.throws(() => samplePeaks(samples, 21));
  delete samples[12].cpuMs;
  assert.throws(() => samplePeaks(samples, 20));
});
test("portfolio charges shared code once and detects incompatible versions", async (t) => {
  const { spec, runs, run } = await fixture(t);
  delete spec.limits.addedPayloadBytes;
  const r = await run();
  spec.role = "another-actor";
  for (const trace of Object.values(runs)) trace.role = spec.role;
  const s = await run();
  assert.equal(portfolio([r, s]).payloadBytes, 12);
  assert.throws(() => portfolio([r, r]), /per role/);
  s.artifacts.entries.find((e) => e.group === "shared").sha256 = "changed";
  assert.throws(() => portfolio([r, s]), /conflict/);
});
test("holdout cost uses physical payload difference, never installer or patch size", async (t) => {
  const { freeze, run, file, spec } = await fixture(t);
  const base = await freeze();
  const result = await run("release", base);
  assert.equal(result.status, "pass", JSON.stringify(result));
  assert.equal(result.values.addedPayloadBytes, 4);
  assert.equal(result.values.patch, 5);
  assert.deepEqual(result.comparison.newActions, ["turn"]);
  assert.deepEqual(result.comparison.changed, ["pack"]);
  spec.limits.addedPayloadBytes = 3;
  assert.equal((await run("series", base)).status, "fail");
  spec.limits.addedPayloadBytes = 12;
  await writeFile(file("rest"), "changed");
  assert.equal((await run("series", base)).status, "incomplete");
});
test("no simulated or unmatched interaction, stale role or absent counters can pass", async (t) => {
  const { spec, runs, run } = await fixture(t);
  delete spec.limits.addedPayloadBytes;
  runs.caught.source = "simulation";
  assert.equal((await run()).status, "incomplete");
  runs.caught.source = "player";
  runs.missed.seed++;
  assert.equal((await run()).status, "incomplete");
  runs.missed.seed--;
  delete runs.motion.metrics.uploadBytes;
  assert.equal((await run()).status, "incomplete");
  runs.motion.role = "grok";
  await assert.rejects(run(), /Wrong role/);
});
test("cadence is derived from frame data and stalls require review", async (t) => {
  const { spec, runs, run } = await fixture(t);
  delete spec.limits.addedPayloadBytes;
  runs.motion.fps = 30;
  runs.motion.frames.splice(6, 4);
  assert.equal((await run()).status, "review");
  spec.displayHz = 24;
  assert.equal((await run()).status, "fail");
});
test("duplicate contact, nonzero hidden upload or passing budget with failed art are rejected", async (t) => {
  const { spec, runs, run } = await fixture(t);
  delete spec.limits.addedPayloadBytes;
  runs.caught.events.splice(1, 0, runs.caught.events[1]);
  runs.hidden.metrics.uploadBytes++;
  spec.reviews.identity.decision = "fail";
  const result = await run();
  assert.equal(result.status, "fail");
  assert.equal(result.errors.length, 3);
});
test("check holdout coverage, release measurements, controls and correction justification separately", async (t) => {
  const { spec, runs, run, freeze } = await fixture(t);
  const base = await freeze();
  spec.parts[0].driver = "baked";
  runs.motion.actions.pop();
  runs.off.device = "other";
  spec.files.installer = [];
  const r = await run("release", base);
  for (const reason of ["comparison", "holdout", "matched", "installer"])
    assert.ok(r.missing.some((s) => s.includes(reason)));
  spec.limits.wrong = 1;
  await assert.rejects(run(), /Unknown budget/);
});
test("one initial frame or a mismatched opening cannot stand in for observed contact and recovery", async (t) => {
  const { spec, runs, run } = await fixture(t);
  delete spec.limits.addedPayloadBytes;
  runs.missed.initial = "different story";
  assert.equal((await run()).status, "incomplete");
  runs.missed.initial = runs.caught.initial;
  runs.missed.events = runs.missed.events.filter((e) => e.kind !== "input");
  assert.equal((await run()).status, "incomplete");
  runs.missed.frames = [0];
  assert.equal((await run()).status, "fail");
});
test("old replay and new performance are measured separately on the same device", async (t) => {
  const { runs, run, freeze, spec } = await fixture(t);
  const base = await freeze();
  runs.reference.metrics.cpuMs = 1.5;
  runs.motion.metrics.cpuMs = 2.75;
  const result = await run("series", base);
  assert.equal(result.status, "pass");
  assert.equal(result.comparison.runtime.length, 1);
  assert.equal(result.comparison.runtime[0].delta.cpuMs, -0.5);
  assert.equal(result.values.cpuMs, 2.75);
  runs.reference.device = "another";
  assert.equal((await run("series", base)).status, "incomplete");
  runs.reference.device = "unit";
  spec.hours.authoring = 0;
  assert.equal((await run("series", base)).status, "incomplete");
});
test("a different output alone cannot stand in for a controlled change", async (t) => {
  const { spec, runs, run } = await fixture(t);
  delete spec.limits.addedPayloadBytes;
  runs.missed.events[0].atMs -= 1;
  assert.equal((await run()).status, "incomplete");
  runs.missed.events[0] = { ...runs.caught.events[0] };
  assert.equal((await run()).status, "incomplete");
});
test("idle can be fully quiescent, while lifecycle probes require an actual new presentation", async (t) => {
  const { runs, run, freeze } = await fixture(t);
  const base = await freeze();
  runs.idle.frames = [];
  runs.idle.metrics = { drawCalls: 0, uploadBytes: 0 };
  assert.equal((await run("release", base)).status, "pass");
  runs.resume.events[0].t = 990;
  delete runs.off.metrics.drawCalls;
  const r = await run("release", base);
  assert.equal(r.status, "incomplete");
  assert.ok(r.missing.some((s) => s.includes("resume:")));
  assert.ok(r.missing.some((s) => s.includes("off:")));
});
test("CLI does not replace an existing record and distinguishes missing evidence from failed validation", async (t) => {
  const dir = await tmp(t),
    file = path.join(dir, "plan.json");
  const cli = (...args) => spawnSync(process.execPath, [command, ...args], { encoding: "utf8", windowsHide: true });
  assert.equal(cli("plan", "chatgpt", "--out", file).status, 0);
  assert.equal(cli("plan", "grok", "--out", file).status, 1);
  assert.equal((await json(file)).role, "chatgpt");
  assert.equal(cli("audit", file, "--stage", "pilot").status, 2);
  assert.equal(cli("audit", file, "--stage", "bad").status, 1);
  assert.equal(cli("audit", file, "--stage", "release", "--limtis", "x").status, 1);
});

// Explicit local-only bridge. None of these labs are dependencies of product,
// normal tests, catalog validation or a production audit.
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { policy, roles } from "./audit.mjs";
import { compareBuilds, inventory, json } from "./cost.mjs";
import { analyzeFrames } from "./observations.mjs";
import { createPresentation } from "./presentation.mjs";
import { inspectStreams } from "./streams.mjs";
import { brotliCompressSync } from "node:zlib";

async function originalProbes(lab) {
  const read = (file) => import(pathToFileURL(path.resolve(lab, "src", file)).href);
  const { advance, input } = await read("stage.mjs");
  const { scene } = await read("cues.mjs");
  const finish = (s) => advance(s, s.active.end - s.time);
  const changes = { chatgpt: "hide", deepseek: "ripple", qwen: "near", kimi: "near", claude: "calm", grok: "setup" };
  const outcome = {
    chatgpt: (s) => s.body.found,
    deepseek: (s) => s.body.misses === 0,
    qwen: (s) => s.active.key !== "cover",
    kimi: (s) => s.active.key !== "lower",
    claude: (s) => s.body.book === "纸角",
    grok: (s) => s.body.pawn === "棋盘外",
  };
  const results = [];
  for (const role of Object.keys(changes)) {
    const def = roles[role];
    let initial = scene(role);
    if (role === "qwen") initial = finish(initial);
    if (role === "claude") initial = finish(input(initial, "gust"));
    assert.equal(initial.active.key, def.action);
    const durationMs = initial.active.end - initial.time;
    const atMs = initial.active.contactAt ? initial.active.contactAt - initial.time : durationMs;
    const changesAt = [null, Math.max(1, atMs - 136)];
    if (role === "chatgpt") changesAt.push(atMs - 1, atMs + 1);
    for (const changeAt of changesAt) {
      const markers = [{ atMs, id: def.marker }];
      if (changeAt !== null) markers.push({ atMs: changeAt, id: "input" });
      markers.sort((a, b) => a.atMs - b.atMs);
      let actual = initial,
        contacts = 0,
        complete = 0;
      const player = createPresentation({
        durationMs,
        markers,
        advance: (dt) => {
          actual = advance(actual, dt);
        },
        contact: (id) => {
          if (id === "input") actual = input(actual, changes[role]);
          else contacts++;
        },
        complete: () => complete++,
      });
      for (let frame = 0; ; frame++) {
        const ms = Math.min(durationMs, Math.round((frame * 1000) / policy.displayHz));
        if (frame === 2) {
          const outdated = player.request(ms);
          player.pause();
          actual = input(advance(input(actual, "hidePage"), 60000), "showPage");
          player.pause(false);
          assert.equal(
            player.commit(outdated, () => assert.fail("stale paint")),
            "stale",
          );
        }
        if (ms >= atMs && contacts === 0) {
          const state = actual;
          assert.equal(
            player.commit(player.request(ms), () => false),
            "declined",
          );
          assert.deepEqual(actual, state);
        }
        assert.equal(
          player.commit(player.request(ms), () => true),
          "shown",
        );
        if (ms === durationMs) break;
        assert.equal(
          player.commit(player.request(ms), () => true),
          "repeat",
        );
      }
      const baseline = changeAt === null ? finish(initial) : finish(input(advance(initial, changeAt), changes[role]));
      assert.deepEqual(actual, baseline, `${role} diverged from event-driven control`);
      assert.equal(contacts, 1);
      assert.equal(complete, 1);
      assert.equal(outcome[role](actual), changeAt === null || changeAt > atMs, `${role} stale condition`);
      results.push({
        role,
        seed: initial.seed,
        action: def.action,
        durationMs,
        atMs,
        changeAt,
        next: actual.active.key,
        result: def.outcomes[outcome[role](actual) ? 0 : 1],
      });
    }
  }
  return results;
}

async function geometry(root) {
  const { accept } = await import("../motion-lab/web/kit/spec.mjs");
  const { model } = await import("../motion-lab/web/kit/props.mjs");
  const { performanceTrack } = await import("../motion-lab/web/kit/movement.mjs");
  const { Form } = await import("../motion-lab/web/kit/mesh.mjs");
  const spec = accept(await json(path.join(root, "other/author.json")));
  assert.equal(spec.Hz, policy.displayHz);
  const mesh = new Form();
  const parts = spec.props.map((p) => {
    const stream = inspectStreams(40, { position: 12, normal: 12, material: 16 });
    const track = performanceTrack(p, spec);
    for (let i = 0; i < spec.duration * spec.Hz; i++) {
      const { v, i: index } = model(mesh, track.display(i));
      assert.ok(v.every(Number.isFinite));
      stream.sample(v, index);
    }
    return { id: p.id, ...stream.result() };
  });
  const sum = (key) => parts.reduce((a, p) => a + p[key], 0);
  const old = await json(path.join(root, "author-budget.json"));
  const controlBytes = brotliCompressSync(JSON.stringify(spec)).length;
  assert.equal(parts.length, 6);
  assert.equal(sum("submitted"), old.submitted);
  assert.equal(controlBytes, old.complete);
  return { controlBytes, submitted: sum("submitted"), ifSplit: sum("ifSplit"), parts };
}

async function bundle(root, tag, withPatch = false) {
  const dir = `dist-${tag}`;
  const index = (await json(path.join(root, dir, "current.json"))).roles.gemini;
  const files = { pack: [`${dir}/gemini-${index.version}.wpack`] };
  if (withPatch) files.patch = [`updates/${tag}/additional.wpdelta`];
  const report = await inventory(root, files);
  assert.equal(report.entries[0].sha256, index.sha256);
  assert.equal(report.totals.pack, index.bytes);
  return report;
}

export async function research(motion, life) {
  const before = await bundle(motion, "opal");
  const after = await bundle(motion, "opal-minute", true);
  const sample = await json(path.join(motion, "checks/board-3-opal.json"));
  // The archive persisted elapsed at the prior save. Its summary uses the
  // first-to-last submission span, not that earlier snapshot timestamp.
  const times = sample.frames.map((f) => f[0]);
  const replay = analyzeFrames(times, times.at(-1));
  assert.equal(times.at(-1) - times[0], sample.summary.span);
  assert.ok(Math.abs(replay.fps - sample.summary.rate) < 1e-6);
  assert.equal(sample.errors.length, 0);
  assert.equal(sample.release.current, 0);
  return {
    kind: "study-only",
    scope:
      "Historical Gemini files and timestamps. Six independent part trials. Behavioral simulation only. No new installer, live device, energy, body or visual acceptance.",
    gemini: {
      before: before.totals,
      after: after.totals,
      netBytes: compareBuilds(before, after).delta.pack,
      recordedPlayback: replay,
    },
    geometry: await geometry(motion),
    behavior: await originalProbes(life),
  };
}

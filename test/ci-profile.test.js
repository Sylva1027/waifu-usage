import assert from "node:assert/strict";
import test from "node:test";
import { fetchProfile, profileRun, repositoryFromOrigin } from "../scripts/ci-profile.mjs";

test("CI profiles use the fork at origin and accept GitHub HTTPS and SSH remotes", () => {
  for (const url of [
    "https://github.com/user/project.git\r\n",
    "https://github.com/user/project/",
    "git@github.com:user/project.git",
    "ssh://git@github.com/user/project",
  ]) {
    assert.equal(repositoryFromOrigin(url), "user/project");
  }
  assert.equal(repositoryFromOrigin("git@github.com:org-x/project.v2.git"), "org-x/project.v2");
  for (const url of ["", "../source", "https://example.com/user/project.git"]) {
    assert.throws(() => repositoryFromOrigin(url), /--repo/);
  }
});

const at = (seconds) => new Date(Date.UTC(2026, 11, 1) + seconds * 1000).toISOString();
const run = { id: 17, created_at: at(0), updated_at: at(7200), head_sha: "abc", event: "pull_request" };
function job(name, start, end, conclusion = "success") {
  const times = { started_at: at(start), completed_at: at(end), conclusion };
  return { name, ...times, run_attempt: 1, steps: [{ ...times, name: "Set up job" }] };
}

test("CI profiles use the original run clock with first-attempt jobs and reject partial pagination", () => {
  const root = "repos/example/fork/actions/runs/17";
  const jobs = [job("changes", 2, 10)];
  const get = (path) => {
    if (path === root) return { ...run, run_attempt: 2, status: "in_progress" };
    if (path === `${root}/attempts/1`) return { ...run, created_at: at(1) };
    assert.equal(path, `${root}/attempts/1/jobs?per_page=100`);
    return { total_count: 1, jobs };
  };
  assert.equal(fetchProfile("example/fork", "17", get).elapsed, 10);
  assert.throws(() => fetchProfile("example/fork", "17", () => ({ total_count: 2, jobs })), /Incomplete job/);
  assert.throws(() => fetchProfile("example/fork", "17/rerun", get), /numeric/);
});

test("CI profiles separate overlapping runner time, no-runner waits, skipped gates and retries", () => {
  const windows = job("Windows core (Node 26.13.0)", 12, 100);
  windows.steps.push({ ...job("types", 24, 29).steps[0], name: "Check types, lint and formatting" });
  const result = profileRun(run, [
    job("changes", 2, 10),
    windows,
    job("Windows package", 12, 46),
    job("ubuntu-24.04 / Node 26.13.0", 102, 202),
    { ...job("macos-15 / Node 26.13.0", 102, 1003, "cancelled"), created_at: at(102), steps: [] },
    job("conditional", 0, 5000, "skipped"),
    { ...windows, run_attempt: 2 },
    { ...job("macos-15 / Node 26.13.0", 6900, 7199), run_attempt: 2 },
  ]);
  assert.equal(result.elapsed, 1003);
  assert.equal(result.jobSeconds, 8 + 88 + 34 + 100);
  assert.equal(result.windowsEnd, 100);
  assert.equal(result.staticEnd, 29);
  assert.equal(result.posixStart, 102);
  assert.equal(result.firstFailure, null);
  assert.equal(result.jobs, 4);
  assert.equal(result.noSteps, 1);
  assert.equal(result.macJobs, 1);
  assert.equal(result.macWaitMax, 901);
  assert.equal(result.timeline.at(-1).start, null);
  assert.equal(result.failed, 1);
});

test("CI profiles report failing steps before cleanup and reject an unfinished first attempt", () => {
  const windows = job("compatibility / Windows Integration (Node ^26.13.0)", 20, 105, "failure");
  windows.steps[0].completed_at = at(92);
  const result = profileRun(run, [
    windows,
    { ...job("compatibility / macos-15 / Node ^26.13.0", 22, 180), created_at: at(17) },
  ]);
  assert.equal(result.firstFailure, 92);
  assert.equal(result.posixStart, 22);
  assert.equal(result.macWaitMax, 5);
  assert.equal(result.windowsEnd, 105);
  assert.equal(result.elapsed, 180);
  assert.throws(() => profileRun(run, [{ ...windows, completed_at: null }]), /incomplete/);
  assert.throws(() => profileRun(run, [{ ...windows, run_attempt: 2 }]), /incomplete/);
  // A matrix can be between jobs even though all jobs returned so far have finished.
  assert.throws(() => profileRun({ ...run, run_attempt: 1, status: "in_progress" }, [windows]), /incomplete/);
});

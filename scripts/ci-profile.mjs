// Read-only comparison of first attempts. Requires gh only when querying GitHub.
import { execFileSync, spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

// gh's {owner}/{repo} can select upstream in a fork. The CI runs belong to origin.
export function repositoryFromOrigin(url) {
  const match = url
    .trim()
    .match(/^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i);
  if (!match) throw new Error("Cannot determine the GitHub repository from origin. Use --repo OWNER/REPO.");
  return match[1];
}

export function profileRun(run, jobs) {
  const start = Date.parse(run.created_at);
  const seconds = (time) => (Date.parse(time) - start) / 1000;
  // The jobs endpoint can repeat a successful job in subsequent attempts.
  // A retry may even carry its original timestamps and a new job ID.
  const first = jobs.filter((job) => job.run_attempt === 1 && job.conclusion !== "skipped");
  const pending = run.run_attempt === 1 && run.status && run.status !== "completed";
  if (
    pending ||
    !Number.isFinite(start) ||
    !first.length ||
    first.some((job) => !job.completed_at || !job.conclusion)
  ) {
    throw new Error(`Missing or incomplete first attempt for run ${run.id}`);
  }

  const timeline = first.map((job) => {
    const steps = (job.steps ?? [])
      .filter((step) => step.conclusion !== "skipped" && step.started_at && step.completed_at)
      .map((step) => ({
        name: step.name,
        result: step.conclusion,
        start: seconds(step.started_at),
        end: seconds(step.completed_at),
      }));
    const started = job.started_at ? seconds(job.started_at) : null;
    const end = seconds(job.completed_at);
    const active = steps.length && started !== null;
    // Job creation excludes time waiting for dependencies. A cancelled job
    // with no steps can still have started_at set to its creation time.
    const queued = job.created_at ? seconds(job.created_at) : null;
    return {
      id: job.id,
      name: job.name,
      result: job.conclusion,
      start: active ? started : null,
      end,
      wait: queued === null ? null : (active ? started : end) - queued,
      steps,
    };
  });
  // GitHub can report 15 minutes of "started" time when no runner took a job.
  // Count the wait in elapsed time, but never call it compute or billable time.
  const active = timeline.filter((job) => job.start !== null);
  const windows = active.filter((job) => /^(compatibility \/ )?Windows /.test(job.name));
  const posix = active.filter((job) => /^(compatibility \/ )?(ubuntu-|macos-)/.test(job.name));
  const mac = timeline.filter((job) => /^(compatibility \/ )?macos-/.test(job.name));
  const waits = mac.map((job) => job.wait).filter((wait) => wait !== null);
  const failures = active.flatMap((job) => job.steps.filter((step) => step.result === "failure"));
  const firstEnd = (steps) => (steps.length ? Math.min(...steps.map((step) => step.end)) : null);
  const lastEnd = (jobs) => (jobs.length ? Math.max(...jobs.map((job) => job.end)) : null);
  return {
    run: run.id,
    sha: run.head_sha,
    event: run.event,
    elapsed: lastEnd(timeline),
    jobSeconds: active.reduce((sum, job) => sum + job.end - job.start, 0),
    jobs: active.length,
    noSteps: timeline.length - active.length,
    macJobs: mac.length,
    macWaitMax: waits.length ? Math.max(...waits) : null,
    staticEnd: firstEnd(windows.flatMap((job) => job.steps.filter((step) => step.name.startsWith("Check types,")))),
    windowsEnd: lastEnd(windows),
    posixStart: posix.length ? Math.min(...posix.map((job) => job.start)) : null,
    firstFailure: firstEnd(failures),
    failed: timeline.filter((job) => job.result !== "success").length,
    timeline,
  };
}

function github(path) {
  return JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
}

export function fetchProfile(repo, id, get = github) {
  if (!/^\d+$/.test(id)) throw new Error(`Expected a numeric workflow run ID, got ${id}`);
  // The attempt can be created later than the run even on the first try.
  const path = `repos/${repo}/actions/runs/${id}`;
  const run = get(path);
  const { total_count, jobs } = get(`${path}/attempts/1/jobs?per_page=100`);
  if (total_count !== jobs.length) throw new Error(`Incomplete job listing for ${id}`);
  return profileRun(run, jobs);
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      repo: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help || !positionals.length) {
    console.log("node scripts/ci-profile.mjs [--repo OWNER/REPO] [--json] RUN_ID [RUN_ID ...]");
    console.log("Defaults to the GitHub repository at git remote origin. Use --repo to override it.");
    console.log("Elapsed seconds include waits. jobSeconds sums active jobs and excludes jobs with no steps.");
    console.log("macWaitMax includes the time until cancellation for macOS jobs with no steps.");
  } else {
    const repo =
      values.repo ??
      repositoryFromOrigin(spawnSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }).stdout ?? "");
    const results = positionals.map((id) => fetchProfile(repo, id));
    if (values.json) console.log(JSON.stringify(results, null, 2));
    else console.table(results.map(({ timeline, sha, ...summary }) => ({ ...summary, sha: sha.slice(0, 7) })));
  }
}

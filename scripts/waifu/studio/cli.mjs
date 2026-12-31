import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { audit, plan, roles, policy } from "./audit.mjs";
import { json, portfolio } from "./cost.mjs";

const help = `Waifu Character Studio 3.0  |  Node 26
  npm run studio -- catalog
  npm run studio -- plan ROLE [--out spec.json]
  npm run studio -- audit SPEC --stage pilot|series|release [--baseline REPORT] [--out report.json]
  npm run studio -- portfolio REPORT... [--out totals.json]
  npm run studio -- proof verify DIR TAG
  npm run studio -- proof import DIR TAG --out EDITION_DIR
  npm run studio -- proof export DIR TAG --out NEW_DIR
  npm run studio -- research --life TRUSTED-LAB-DIRECTORY [--motion output/motion30] [--out report.json]
  npm run studio:check
  node scripts/waifu/studio/kit-check.mjs  (optional, local motion lab required)
Outputs are new files only. Paths inside SPEC are relative to that file.
Exit 0 success, 1 failed or invalid input, 2 incomplete or review needed.`;

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      stage: { type: "string" },
      baseline: { type: "string" },
      out: { type: "string" },
      life: { type: "string" },
      motion: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help || !process.argv[2]) {
    console.log(help);
    return;
  }
  const [command, arg] = positionals;
  if (command === "proof") {
    const [, operation, dir, tag] = positionals;
    if (
      positionals.length !== 4 ||
      Object.keys(values).some((k) => k !== "out") ||
      !["verify", "import", "export"].includes(operation) ||
      (operation === "verify" ? values.out !== undefined : !values.out)
    )
      throw new Error(help);
    const { verifyTag, exportTag, importTag } = await import("./proof-store.mjs");
    const run = { verify: verifyTag, export: exportTag, import: importTag }[operation];
    console.log(JSON.stringify(await run(path.resolve(dir), tag, values.out), null, 2));
    return;
  }
  const options = { catalog: [], plan: [], portfolio: [], audit: ["stage", "baseline"], research: ["life", "motion"] };
  if (
    !Object.hasOwn(options, command) ||
    (command === "portfolio" ? !arg : positionals.length !== (["audit", "plan"].includes(command) ? 2 : 1))
  )
    throw new Error(help);
  for (const k of Object.keys(values))
    if (k !== "out" && !options[command].includes(k)) throw new Error(`Not applicable: --${k}`);
  let report;
  if (command === "catalog") {
    report = {
      targetHz: policy.displayHz,
      stages: Object.keys(policy.stages),
      candidates: Object.keys(roles).map((role) => {
        const p = plan(role);
        return {
          role,
          action: p.probe.action,
          condition: p.probe.condition,
          change: p.probe.change,
          holdout: p.probe.holdout,
        };
      }),
    };
  } else if (command === "plan") report = plan(arg);
  else if (command === "portfolio") report = portfolio(await Promise.all(positionals.slice(1).map(json)));
  else if (command === "research") {
    if (!values.life) throw new Error("--life must point to the trusted local behavior lab");
    const { research } = await import("./research.mjs");
    report = await research(values.motion ?? "output/motion30", values.life);
  } else {
    if (!values.stage) throw new Error("Specify --stage pilot, series or release");
    report = await audit(arg, values.stage, values.baseline);
    if (report.status !== "pass") process.exitCode = report.status === "fail" ? 1 : 2;
  }
  const output = `${JSON.stringify(report, null, 2)}\n`;
  if (values.out !== undefined) {
    await mkdir(path.dirname(values.out), { recursive: true });
    await writeFile(values.out, output, { flag: "wx" });
    console.log(report.status ?? report.kind ?? command, path.resolve(values.out));
    for (const k of ["errors", "missing", "warnings"]) for (const item of report[k] ?? []) console.log(k, item);
  } else process.stdout.write(output);
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

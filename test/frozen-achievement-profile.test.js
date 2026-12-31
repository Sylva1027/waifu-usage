import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { createUsageContractFixture } from "../test-support/usage-contract-fixture.mjs";

test("Waifu frozen initialization never starts an inherited achievement profile", async (t) => {
  const fixture = createUsageContractFixture();
  t.after(fixture.close);
  const { createUsageExecutor } = await import("../src/usage-executor-waifu.js");
  const { existsSync } = await import("node:fs");
  const client = createUsageExecutor({ ...fixture.options, achievement: { edition: "waifu", timeZone: "UTC" } });
  try {
    await client.open({ frozen: { checkedAt: fixture.filters.now } });
    await assert.rejects(client.achievementStart({ edition: "waifu", timeZone: "UTC" }), {
      code: "ACHIEVEMENT_CONTEXT_REQUIRED",
    });
    assert.equal(existsSync(path.join(fixture.root, "achievements.sqlite")), false);
  } finally {
    await client.close();
  }
});

import { setImmediate as nextTurn } from "node:timers/promises";

// These requests may use the usage store while a background rebuild holds only its private reader/spool.
const interruptibleBy = new Set([
  "checkSources",
  "validateAcquisition",
  "sync",
  "dashboard",
  "metadata",
  "summarize",
  "periodComparison",
  "releaseHistoryVerification",
  "achievementRead",
  "achievementShareReceipt",
]);

/** @param {(args: {profileId?: string, seenThroughRevision?: number}) => boolean} canMarkSeen */
export function createAchievementScheduler(canMarkSeen = () => false) {
  let foreground = 0;
  let background = false;
  const waiting = [];

  function dispatch(message, execute) {
    const job = { message, execute };
    if (background || waiting.length || (message.type === "achievementUpdate" && foreground)) {
      waiting.push(job);
      return;
    }
    start(job);
  }

  function start(job) {
    const update = job.message.type === "achievementUpdate";
    if (update) background = true;
    else foreground++;
    void job.execute(job.message).finally(() => {
      if (update) background = false;
      else foreground--;
      while (!background && waiting.length) {
        if (waiting[0].message.type === "achievementUpdate" && foreground) break;
        start(waiting.shift());
      }
    });
  }

  async function checkpoint() {
    await nextTurn();
    const head = waiting[0];
    if (head?.message.type === "achievementSeen" && canMarkSeen(head.message.args)) {
      // Publish the acknowledgement before the next slice can admit other work.
      waiting.shift();
      await head.execute(head.message);
      return;
    }
    // Only drain work already waiting. Another burst gets the next slice.
    const ready = [];
    while (waiting.length && interruptibleBy.has(waiting[0].message.type)) ready.push(waiting.shift());
    await Promise.all(ready.map((job) => job.execute(job.message)));
  }

  return { dispatch, checkpoint };
}

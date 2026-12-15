import { once } from "node:events";
import { setImmediate as yieldTurn } from "node:timers/promises";

const WRITE_BYTES = 64 * 1024;

// The full-report route builds plain objects after completing all its data reads.
function* detailFragments(body) {
  yield "{";
  let separator = "";
  for (const [key, value] of Object.entries(body)) {
    if (key !== "report") {
      const json = JSON.stringify(value);
      if (json === undefined) continue;
      yield `${separator}${JSON.stringify(key)}:${json}`;
    } else {
      yield `${separator}"report":{`;
      let reportSeparator = "";
      for (const [field, item] of Object.entries(value)) {
        if (!Array.isArray(item)) {
          const json = JSON.stringify(item);
          if (json === undefined) continue;
          yield `${reportSeparator}${JSON.stringify(field)}:${json}`;
        } else {
          yield `${reportSeparator}${JSON.stringify(field)}:[`;
          let eventSeparator = "";
          for (const event of item) {
            yield eventSeparator + (JSON.stringify(event) ?? "null");
            eventSeparator = ",";
          }
          yield "]";
        }
        reportSeparator = ",";
      }
      yield "}";
    }
    separator = ",";
  }
  yield "}";
}

/** A report already in memory can be written without encoding its entire event array into a second large value. */
export async function sendFullDetailJson(response, body) {
  if (response.destroyed) return;
  const closed = new AbortController();
  const abort = () => closed.abort();
  response.once("close", abort);
  response.once("error", abort);
  const signal = closed.signal;
  const write = async (piece) => {
    signal.throwIfAborted();
    if (!response.write(piece)) await once(response, "drain", { signal });
    else await yieldTurn(undefined, { signal });
  };
  try {
    response.setHeader("content-type", "application/json; charset=utf-8");
    response.setHeader("cache-control", "no-store");
    let batch = [];
    let bytes = 0;
    for (const fragment of detailFragments(body)) {
      const size = Buffer.byteLength(fragment);
      if (bytes + size > WRITE_BYTES && batch.length > 0) {
        await write(batch.join(""));
        batch = [];
        bytes = 0;
      }
      if (size > WRITE_BYTES) {
        // Three bytes per UTF-16 code unit is an upper bound. Keep any surrogate pair intact.
        for (let start = 0; start < fragment.length; ) {
          let end = Math.min(fragment.length, start + Math.floor(WRITE_BYTES / 3));
          const tail = fragment.charCodeAt(end - 1);
          if (tail >= 0xd800 && tail <= 0xdbff && end < fragment.length) end -= 1;
          await write(fragment.slice(start, end));
          start = end;
        }
      } else {
        batch.push(fragment);
        bytes += size;
      }
    }
    if (batch.length) await write(batch.join(""));
    signal.throwIfAborted();
    response.end();
  } catch (error) {
    if (!signal.aborted && !response.headersSent && !response.destroyed) throw error;
    if (!response.destroyed) response.destroy();
  } finally {
    response.off("close", abort);
    response.off("error", abort);
  }
}

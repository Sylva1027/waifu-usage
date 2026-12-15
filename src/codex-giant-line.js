const TOKEN = /["{}[\]:,]|[^ \t\r\n"{}[\]:,]+/g;
const STRING_SPECIAL = /["\\]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: JSON strings forbid unescaped ASCII controls.
const SKIPPED_STRING_SPECIAL = /["\\\x00-\x1f]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: JSON strings forbid unescaped ASCII controls.
const CONTROL = /[\x00-\x1f]/;
const SIMPLE_ESCAPE = /^["\\/bfnrt]$/;
const HEX_DIGITS = /^[0-9a-fA-F]+$/;
const MAX_KEY_CHARS = 128;

export const GIANT_CODEX_LINE = 128 * 1024;

function childScope(parent, kind) {
  if (!parent) return kind === "object" ? "row" : null;
  if (parent.phase !== "value") return null;
  if (kind === "object") {
    if (parent.scope === "row" && parent.key === "payload") return "payload";
    if (parent.scope === "payload" && parent.key === "item") return "item";
    if (parent.scope === "history") return "historyEntry";
    if (parent.scope === "content") return "contentEntry";
  } else {
    if (parent.scope === "payload" && (parent.key === "replacement_history" || parent.key === "guardian_history"))
      return "history";
    if (
      (parent.scope === "historyEntry" || parent.scope === "payload" || parent.scope === "item") &&
      (parent.key === "content" || parent.key === "output")
    )
      return "content";
  }
  return null;
}

function readKey(raw) {
  if (raw === null || !raw.includes("\\")) return raw;
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return null;
  }
}

export class CodexGiantLine {
  #parts = [];
  #frames = [];
  #string = null;
  #invalid = false;
  #remaining;

  constructor(limit = Infinity) {
    this.#remaining = limit;
  }

  #keep(text) {
    this.#remaining -= text.length;
    if (this.#remaining < 0) throw new RangeError("Rollout projection exceeds the worker budget");
    this.#parts.push(text);
  }

  feed(text) {
    if (this.#invalid || !text.length) return;

    // A replacement history can span gigabytes of plain base64. Entire
    // interior chunks need no tokens or retained slices. Check all three
    // JSON string sentinels, including escapes split over a chunk boundary.
    if (
      this.#string?.skip &&
      !this.#string.escape &&
      !this.#string.unicode &&
      !text.includes('"') &&
      !text.includes("\\") &&
      !CONTROL.test(text)
    )
      return;

    let keepFrom = this.#string?.skip ? null : 0;
    let at = 0;
    while (at < text.length) {
      const string = this.#string;
      if (string) {
        const start = at;
        let special;
        if (string.unicode) {
          const count = Math.min(string.unicode, text.length - at);
          if (!HEX_DIGITS.test(text.slice(at, at + count))) {
            this.#invalid = true;
            return;
          }
          string.unicode -= count;
          at += count;
        } else if (string.escape) {
          const next = text[at++];
          string.escape = false;
          if (string.skip) {
            if (next === "u") string.unicode = 4;
            else if (!SIMPLE_ESCAPE.test(next)) {
              this.#invalid = true;
              return;
            }
          }
        } else {
          const pattern = string.skip ? SKIPPED_STRING_SPECIAL : STRING_SPECIAL;
          pattern.lastIndex = at;
          const match = pattern.exec(text);
          special = match?.[0];
          at = match ? match.index + 1 : text.length;
        }

        if (string.key !== null) {
          const end = special === '"' ? at - 1 : at;
          if (string.key.length + end - start <= MAX_KEY_CHARS) string.key += text.slice(start, end);
          else string.key = null;
        }
        if (special === "\\") {
          string.escape = true;
        } else if (special === '"') {
          if (string.skip) keepFrom = at - 1;
          if (string.keyFrame) {
            string.keyFrame.key = readKey(string.key);
            string.keyFrame.phase = "colon";
          }
          this.#string = null;
        } else if (special && string.skip) {
          this.#invalid = true;
          return;
        }
        continue;
      }

      TOKEN.lastIndex = at;
      const token = TOKEN.exec(text);
      if (!token) break;
      const [value] = token;
      at = token.index + value.length;
      const parent = this.#frames.at(-1);
      if (value === '"') {
        const keyFrame = parent?.phase === "key" ? parent : null;
        // Image strings in response items, history and tool outputs are
        // irrelevant to facts. Preserve their surrounding objects and keys.
        const skip =
          parent?.phase === "value" &&
          ((parent.scope === "contentEntry" && parent.key === "image_url") ||
            (parent.scope === "item" && parent.key === "result"));
        if (skip) {
          this.#keep(text.slice(keepFrom, at));
          keepFrom = null;
        }
        this.#string = { keyFrame, key: keyFrame ? "" : null, skip, escape: false, unicode: 0 };
        if (parent?.phase === "value") parent.phase = "rest";
      } else if (value === "{" || value === "[") {
        const kind = value === "{" ? "object" : "array";
        const scope = childScope(parent, kind);
        if (parent?.phase === "value") parent.phase = "rest";
        if (this.#frames.length >= 512 && Number.isFinite(this.#remaining))
          throw new RangeError("Rollout nesting exceeds the worker budget");
        this.#frames.push({ kind, scope, phase: kind === "object" ? "key" : "value", key: null });
      } else if (value === "}" || value === "]") {
        this.#frames.pop();
      } else if (parent) {
        if (value === ",") {
          parent.key = null;
          parent.phase = parent.kind === "object" ? "key" : "value";
        } else if (value === ":" && parent.phase === "colon") {
          parent.phase = "value";
        } else if (parent.phase === "value") {
          parent.phase = "rest";
        }
      }
    }
    if (keepFrom !== null) this.#keep(text.slice(keepFrom));
  }

  finish() {
    // Let the existing JSON parser report malformed rows, including inside a discarded string.
    if (this.#invalid || this.#string?.skip) return "\0";
    return this.#parts.join("");
  }
}

// Keep routing namespaces: a third-party GPT alias is not subscription evidence.
export function isQuotaUsage(event) {
  if (["api", "external"].includes(event.quotaSource)) return false;
  // Free reviews remain visible even during an inferred credits interval.
  if (/^(?:(?:openai|codex)\/)?codex-auto-review$/i.test(String(event.model || "").trim())) return true;
  if (event.guardianAuxiliary && event.quotaSource !== "plan") return false;
  if (event.quotaSource === "credits") return false;
  return /^(?:(?:openai|codex)\/)?(?:gpt-\d|o[134](?:-|$)|codex-mini-latest$)/i.test(String(event.model || "").trim());
}

// Local snapshots provide an approximate credits interval, not a per-request receipt.
/**
 * @param {{ provider?: string, hasCredits?: boolean, creditsUntil?: number, recovered?: boolean }} [initialState]
 */
export function createQuotaSourceTracker(initialState = {}) {
  let provider = String(initialState.provider || "").toLowerCase();
  let hasCredits = Boolean(initialState.hasCredits);
  let creditsUntil = Number(initialState.creditsUntil || 0);
  let recovered = Boolean(initialState.recovered);
  const track = (row) => {
    if (row.type === "session_meta") provider = String(row.payload?.model_provider || "").toLowerCase();
    const time = Date.parse(row.timestamp || "");
    const limits = row.type === "event_msg" && row.payload?.type === "token_count" ? row.payload.rate_limits : null;
    if (limits && (!limits.limit_id || limits.limit_id === "codex")) {
      if (typeof limits.credits?.has_credits === "boolean") hasCredits = limits.credits.has_credits;
      const windows = [limits.primary, limits.secondary].filter(
        (window) => window && Number.isFinite(window.used_percent) && Number(window.resets_at) * 1000 > time,
      );
      const exhausted = windows.filter((window) => window.used_percent >= 100);
      if (hasCredits && exhausted.length)
        creditsUntil = Math.max(...exhausted.map((window) => Number(window.resets_at) * 1000));
      else if (windows.length && !exhausted.length) {
        creditsUntil = 0;
        recovered = true;
      }
    }
    if (provider && !["openai", "codex"].includes(provider)) return { quotaSource: "external", quotaSourceUntil: 0 };
    return {
      quotaSource: time < creditsUntil ? "credits" : recovered ? "plan" : "unknown",
      quotaSourceUntil: time < creditsUntil ? creditsUntil : 0,
    };
  };
  track.snapshot = () => ({ provider, hasCredits, creditsUntil, recovered });
  return track;
}

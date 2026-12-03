import { createHash } from "node:crypto";
import path from "node:path";
import { codexGuardianKey, reconcileCodexGuardianEvidence } from "./codex-guardian.js";

export const GUARDIAN_AUXILIARY_PREFIX = "codex:guardian:";
export const GUARDIAN_CHILD_PREFIX = "codex:guardian-child:";

export function isCodexGuardianChild(id) {
  return typeof id === "string" && id.startsWith(GUARDIAN_CHILD_PREFIX);
}

export function isCodexGuardianUsage(id) {
  return typeof id === "string" && (id.startsWith(GUARDIAN_AUXILIARY_PREFIX) || isCodexGuardianChild(id));
}

export function guardianStoredQuotaSource(id, quotaSource) {
  return typeof id === "string" && id.startsWith(GUARDIAN_AUXILIARY_PREFIX) && quotaSource === "plan"
    ? "unknown"
    : quotaSource;
}

export function isCodexGuardianAuxiliarySource(row) {
  return row.path === codexGuardianAuxiliaryPath(row.home_path);
}

export function codexGuardianAuxiliaryPath(homePath) {
  // This internal binding follows the home when the parent rollout is relocated or compressed.
  return path.join(homePath, ".waifu-guardian-usage");
}

export function ensureCodexGuardianSchema(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS usage_codex_guardian_evidence (
      source_path TEXT NOT NULL REFERENCES source_files(path) ON DELETE CASCADE,
      home_id TEXT NOT NULL,
      identity TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (source_path, identity, fingerprint)
    ) STRICT, WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS usage_codex_guardian_evidence_home
      ON usage_codex_guardian_evidence(home_id, identity);
    CREATE INDEX IF NOT EXISTS usage_codex_guardian_booked_fact
      ON usage_codex_guardian_evidence(home_id, json_extract(payload, '$.evidence.factId'));
    CREATE TABLE IF NOT EXISTS usage_codex_guardian_dirty (
      home_id TEXT PRIMARY KEY
    ) STRICT, WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS usage_codex_guardian_evidence_insert
      AFTER INSERT ON usage_codex_guardian_evidence BEGIN
      INSERT OR IGNORE INTO usage_codex_guardian_dirty(home_id) VALUES (NEW.home_id);
    END;
    CREATE TRIGGER IF NOT EXISTS usage_codex_guardian_evidence_delete
      AFTER DELETE ON usage_codex_guardian_evidence BEGIN
      INSERT OR IGNORE INTO usage_codex_guardian_dirty(home_id) VALUES (OLD.home_id);
    END;
  `);
}

export function hasCodexGuardianChildElsewhere(database, sourcePath, homeId, factId) {
  return Boolean(
    database
      .prepare(`
    SELECT 1 FROM usage_codex_guardian_evidence
    WHERE home_id=? AND json_extract(payload, '$.evidence.factId')=? AND source_path<>?
    LIMIT 1
  `)
      .get(homeId, factId, sourcePath),
  );
}

export function codexGuardianEvidenceWriter(database, sourcePath, { replace = false } = {}) {
  if (replace) database.prepare("DELETE FROM usage_codex_guardian_evidence WHERE source_path=?").run(sourcePath);
  const insert = database.prepare(`
    INSERT OR IGNORE INTO usage_codex_guardian_evidence(source_path,home_id,identity,fingerprint,payload)
    VALUES (?,?,?,?,?)
  `);
  return (evidence, event) => {
    const payload = JSON.stringify({ evidence, event });
    const fingerprint = createHash("sha256").update(payload).digest("hex");
    insert.run(sourcePath, evidence.homeId, codexGuardianKey(evidence), fingerprint, payload);
  };
}

export function* storedCodexGuardianEvents(database, homeId, onConflict) {
  const records = database.prepare(`
    SELECT identity,payload FROM usage_codex_guardian_evidence
    WHERE home_id=? ORDER BY identity,source_path,fingerprint
  `);
  let key;
  let parents = new Map();
  let children = [];
  function* flush() {
    for (const { parent, child, conflict } of reconcileCodexGuardianEvidence(parents.keys(), children)) {
      if (conflict) onConflict();
      else if (!child) yield parents.get(parent);
    }
  }
  for (const record of records.iterate(homeId)) {
    if (record.identity !== key) {
      yield* flush();
      parents = new Map();
      children = [];
      key = record.identity;
    }
    const { evidence, event } = JSON.parse(String(record.payload));
    if (event) parents.set(evidence, event);
    else children.push(evidence);
  }
  yield* flush();
}

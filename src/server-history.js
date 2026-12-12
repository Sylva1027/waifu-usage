import { httpError, readJsonBody, sendJson } from "./server-http.js";

// The history API is available in both products. It shares the compatibility reader's snapshot handles.
export async function handleHistoryRequest(request, response, url, { usageStore, snapshots }) {
  const archiveEventsMatch = /^\/api\/history\/archives\/([^/]+)\/events$/.exec(url.pathname);
  if (archiveEventsMatch) {
    if (request.method !== "GET") {
      sendJson(response, 405, { code: "METHOD_NOT_ALLOWED", error: "Method not allowed" });
      return true;
    }
    let segmentId;
    try {
      segmentId = decodeURIComponent(archiveEventsMatch[1]);
    } catch {
      throw httpError(400, "Invalid archive segment id.", "INVALID_ARCHIVE_SEGMENT_ID");
    }
    /** @type {{startMs: number, endMs: number, afterId?: number, limit?: number}} */
    const page = { startMs: 0, endMs: 0 };
    for (const key of ["startMs", "endMs", "afterId", "limit"]) {
      const values = url.searchParams.getAll(key);
      if (!values.length && (key === "afterId" || key === "limit")) continue;
      if (values.length !== 1 || !/^-?\d+$/.test(values[0]) || !Number.isSafeInteger(Number(values[0]))) {
        throw httpError(400, "Archive page requires integer bounds and cursor.", "INVALID_ARCHIVE_EVENT_PAGE");
      }
      page[key] = Number(values[0]);
    }
    if (
      page.startMs >= page.endMs ||
      (page.afterId !== undefined && page.afterId < 0) ||
      (page.limit !== undefined && (page.limit < 1 || page.limit > 500))
    ) {
      throw httpError(400, "Invalid archive page bounds, cursor or limit.", "INVALID_ARCHIVE_EVENT_PAGE");
    }
    const snapshotId = url.searchParams.get("snapshot");
    const snapshot = snapshotId ? snapshots.get(snapshotId) : null;
    if (snapshotId && !snapshot) throw httpError(410, "Snapshot is no longer available.", "SNAPSHOT_EXPIRED");
    try {
      sendJson(
        response,
        200,
        snapshot
          ? await snapshot.store.historyArchiveEventPage(segmentId, page)
          : await usageStore.historyArchiveEventPage(segmentId, page),
      );
    } catch (error) {
      if (error.code === "HISTORY_ARCHIVE_SEGMENT_NOT_FOUND") throw httpError(404, error.message, error.code);
      throw error;
    }
    return true;
  }

  const archiveDaysMatch = /^\/api\/history\/archives\/([^/]+)\/days$/.exec(url.pathname);
  if (archiveDaysMatch) {
    if (request.method !== "GET") {
      sendJson(response, 405, { code: "METHOD_NOT_ALLOWED", error: "Method not allowed" });
      return true;
    }
    let segmentId;
    try {
      segmentId = decodeURIComponent(archiveDaysMatch[1]);
    } catch {
      throw httpError(400, "Invalid archive segment id.", "INVALID_ARCHIVE_SEGMENT_ID");
    }
    const snapshotId = url.searchParams.get("snapshot");
    const snapshot = snapshotId ? snapshots.get(snapshotId) : null;
    if (snapshotId && !snapshot) throw httpError(410, "Snapshot is no longer available.", "SNAPSHOT_EXPIRED");
    try {
      sendJson(
        response,
        200,
        snapshot ? await snapshot.store.historyArchiveDays(segmentId) : await usageStore.historyArchiveDays(segmentId),
      );
    } catch (error) {
      if (error.code === "HISTORY_ARCHIVE_SEGMENT_NOT_FOUND") {
        throw httpError(404, error.message, error.code);
      }
      throw error;
    }
    return true;
  }

  if (url.pathname === "/api/history/archives") {
    if (request.method !== "GET") {
      sendJson(response, 405, { code: "METHOD_NOT_ALLOWED", error: "Method not allowed" });
      return true;
    }
    const snapshotId = url.searchParams.get("snapshot");
    const snapshot = snapshotId ? snapshots.get(snapshotId) : null;
    if (snapshotId && !snapshot) throw httpError(410, "Snapshot is no longer available.", "SNAPSHOT_EXPIRED");
    sendJson(response, 200, snapshot ? await snapshot.store.historyArchives() : await usageStore.historyArchives());
    return true;
  }

  if (url.pathname === "/api/history/imports") {
    if (request.method !== "POST") {
      sendJson(response, 405, { code: "METHOD_NOT_ALLOWED", error: "Method not allowed" });
      return true;
    }
    const body = await readJsonBody(request);
    if ([body.sourceDirectory, body.importDirectory].some((value) => typeof value !== "string" || !value.trim())) {
      throw httpError(
        400,
        "sourceDirectory and importDirectory must be non-empty paths.",
        "INVALID_HISTORY_IMPORT_PATH",
      );
    }
    try {
      const result = await usageStore.historyArchiveImport({
        sourceDirectory: body.sourceDirectory,
        importDirectory: body.importDirectory,
      });
      sendJson(response, 201, result);
    } catch (error) {
      if (error.code === "HISTORY_ARCHIVE_IMPORT_DESTINATION_EXISTS") {
        throw httpError(409, error.message, error.code);
      }
      throw error;
    }
    return true;
  }
  return false;
}

// Only fixed append DML lives here. Reuse a compiled program, never row
// results, iterators or validation decisions. Both calendars' inputs are
// passed in full on every run, inside the original writer transaction.
const connectionWrites = new WeakMap();

// Two event/source writes and three rollups per calendar (local + UTC).
// No SQL is constructed from the user's data.
export function appendStatement(database, sql) {
  let entries = connectionWrites.get(database);
  if (!entries) {
    entries = new Map();
    connectionWrites.set(database, entries);
  }
  const hit = entries.get(sql);
  if (hit) return hit;
  let statement = database.prepare(sql);
  const writer = {
    run(...values) {
      try {
        return statement.run(...values);
      } catch (error) {
        // A reopened DatabaseSync leaves the old statement finalized.
        // The driver rejects it before binding. Never repeat a failed write.
        if (error.code !== "ERR_INVALID_STATE" || error.message !== "statement has been finalized") throw error;
        statement = database.prepare(sql);
        return statement.run(...values);
      }
    },
  };
  if (entries.size < 8) entries.set(sql, writer);
  return writer;
}

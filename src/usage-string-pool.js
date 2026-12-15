// SQLite and process IPC return a fresh copy of each path, session id and
// label. Share values only within a single materialized result, never across
// requests. High-cardinality or very long text does not grow the map further.
export function createUsageStringPool() {
  const strings = new Map();
  return (value) => {
    if (typeof value !== "string" || value.length > 512) return value;
    const previous = strings.get(value);
    if (previous !== undefined) return previous;
    if (strings.size < 8192) strings.set(value, value);
    return value;
  };
}

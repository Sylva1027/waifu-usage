import { emptyUsage, USAGE_FIELDS } from "../../public/usage-fields.js";
import { compareSqliteText as binary } from "../usage-sql.js";

// Ordinals refer to the ordered session dictionary in the same checkpoint.
// A member's first appearance in a group determines its order in the detail
// response. Don't materialize those arrays on ordinary dashboard reads.
const LIMIT = 1024 * 1024;
export function createDetailGroups(saved, sessionCount, aggregate) {
  if (saved === null) return null;
  let bytes = 0;
  const restore = (dimension) => {
    const groups = new Map();
    if (saved === undefined) return groups;
    const rows = saved[dimension];
    if (!Array.isArray(rows)) throw new TypeError("Invalid detail groups");
    const totals = emptyUsage();
    let count = 0;
    for (const row of rows) {
      if (
        !row ||
        typeof row.key !== "string" ||
        groups.has(row.key) ||
        !Number.isSafeInteger(row.count) ||
        row.count < 1 ||
        !USAGE_FIELDS.every((field) => Number.isSafeInteger(row.total?.[field])) ||
        !Array.isArray(row.members) ||
        !row.members.length ||
        row.members.length > row.count ||
        row.members.some((id) => !Number.isSafeInteger(id) || id < 0 || id >= sessionCount)
      )
        throw new TypeError("Invalid detail group");
      const members = new Set(row.members);
      if (members.size !== row.members.length) throw new TypeError("Duplicate detail group member");
      bytes += 512 + row.key.length * 2 + row.members.length * 32;
      let paths;
      if (dimension === "repositories") {
        if (
          !Array.isArray(row.paths) ||
          row.paths.some((path) => typeof path !== "string") ||
          typeof row.name !== "string" ||
          typeof row.kind !== "string"
        )
          throw new TypeError("Invalid repository group");
        paths = new Set(row.paths);
        bytes += 128 + row.name.length * 2 + row.kind.length * 2;
        for (const path of paths) bytes += 64 + path.length * 2;
      }
      count += row.count;
      for (const field of USAGE_FIELDS) totals[field] += row.total[field];
      groups.set(row.key, { ...row, paths, members });
    }
    if (
      aggregate &&
      (count !== aggregate.event_count || USAGE_FIELDS.some((field) => totals[field] !== aggregate[field]))
    )
      throw new TypeError("Detail groups disagree with the event totals");
    return groups;
  };
  const homes = restore("homes");
  const projects = restore("projects");
  const repositories = restore("repositories");
  const increment = (groups, key, event, id) => {
    let row = groups.get(key);
    if (!row) {
      bytes += 512 + key.length * 2;
      row = { key, total: emptyUsage(), count: 0, members: new Set() };
      groups.set(key, row);
    }
    row.count++;
    if (!row.members.has(id)) {
      row.members.add(id);
      bytes += 32;
    }
    for (const field of USAGE_FIELDS) {
      row.total[field] += event.total[field];
      if (!Number.isSafeInteger(row.total[field])) bytes = Infinity;
    }
    return row;
  };
  const snapshot = (groups) =>
    Array.from(groups.values(), (row) => ({
      ...row,
      members: [...row.members],
      paths: row.paths && [...row.paths],
    }));
  const dimension = (groups) => {
    const rows = Array.from(groups.values(), ({ key, count, members, total }) => ({
      key,
      name: key,
      count,
      sessions: members.size,
      total,
    })).sort((a, b) => b.total.total - a.total.total || binary(a.name, b.name));
    // Only projects have an explicit secondary sort key.
    if (groups === homes && rows.some((row, i) => i && row.total.total === rows[i - 1].total.total)) return null;
    return rows;
  };
  function repositoryRows(aliases, sessions) {
    const ids = Array.from(sessions.keys(), (identity) => JSON.parse(identity)[1]);
    const rows = [];
    const keys = new Set();
    for (const row of repositories.values()) {
      const alias = aliases.resolve(row.key);
      const key = alias?.key ?? row.key;
      // A worktree may join another repository after the checkpoint was
      // written. SQL retains the exact interleaved first-appearance order.
      if (keys.has(key)) return null;
      keys.add(key);
      rows.push({
        key,
        name: alias?.path ?? row.name,
        kind: alias?.kind ?? row.kind,
        pathCount: row.paths.size,
        count: row.count,
        sessions: row.members.size,
        sessionIds: Array.from(row.members, (id) => ids[id]),
        total: row.total,
      });
    }
    rows.sort((a, b) => b.total.total - a.total.total || binary(a.name, b.name));
    return rows.some((row, i) => i && row.total.total === rows[i - 1].total.total && row.name === rows[i - 1].name)
      ? null
      : rows;
  }
  return {
    add(event, id) {
      if (bytes > LIMIT) return;
      increment(homes, event.homeLabel, event, id);
      increment(projects, event.project, event, id);
      const row = increment(repositories, event.repositoryKey, event, id);
      if (!row.paths) {
        row.paths = new Set();
        row.name = event.repositoryPath;
        row.kind = event.repositoryKind;
        bytes += 128 + row.name.length * 2 + row.kind.length * 2;
      } else {
        if (binary(event.repositoryPath, row.name) < 0) row.name = event.repositoryPath;
        if (binary(event.repositoryKind, row.kind) > 0) row.kind = event.repositoryKind;
      }
      if (event.cwd && !row.paths.has(event.cwd)) {
        bytes += 64 + event.cwd.length * 2;
        row.paths.add(event.cwd);
      }
    },
    snapshot: () =>
      bytes > LIMIT
        ? null
        : {
            homes: snapshot(homes),
            projects: snapshot(projects),
            repositories: snapshot(repositories),
          },
    result: (aliases, sessions) =>
      bytes > LIMIT
        ? null
        : {
            homes: dimension(homes),
            projects: dimension(projects),
            repositories: repositoryRows(aliases, sessions),
          },
  };
}

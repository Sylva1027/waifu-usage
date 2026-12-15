import { sourceGroup } from "../public/timeline-utils.js";

export function createFusedSummaryGroups(
  sourceKindsByPath,
  modelNameFor,
  { includeDetails = true, rawChannel = false, state = undefined } = {},
) {
  // Intern each (home, session) once across dimensions. A project, model and
  // channel can share the same small integer even when the source IDs are long.
  const members = state?.members ?? new Map();
  let nextMember = state?.nextMember ?? 0;
  let memberBytes = state?.memberBytes ?? 0;
  let active = true;
  const groupsByDimension = state?.groupsByDimension ?? {
    channels: new Map(),
    models: new Map(),
    ...(includeDetails ? { homes: new Map(), projects: new Map() } : {}),
  };
  const add = (groups, key, event, member) => {
    if (!active) return;
    const name = String(key);
    const group = groups.get(name) || {
      key: name,
      name,
      count: 0,
      sessions: new Set(),
      total: { total: 0, input: 0, cached: 0, output: 0, reasoning: 0 },
    };
    group.count += 1;
    if (!group.sessions.has(member)) {
      memberBytes += 32;
      if (memberBytes > 1024 * 1024) {
        active = false;
        members.clear();
        for (const dimension of Object.values(groupsByDimension)) dimension.clear();
        return;
      }
      group.sessions.add(member);
    }
    group.total.total += event.total.total;
    group.total.input += event.total.input;
    group.total.cached += event.total.cached;
    group.total.output += event.total.output;
    group.total.reasoning += event.total.reasoning;
    groups.set(name, group);
  };
  const materialize = (groups) => {
    const rows = [...groups.values()]
      .map(({ key, name, count, sessions, total }) => ({
        key,
        name,
        count,
        sessions: sessions.size,
        total,
      }))
      .sort((left, right) => right.total.total - left.total.total);
    // SQLite owns tie order, including UTF-8 BINARY collation, so tied dimensions use the old SQL path.
    return rows.some((row, index) => index > 0 && row.total.total === rows[index - 1].total.total) ? null : rows;
  };
  return {
    add(event) {
      if (!active) return;
      const home = String(event.homeId ?? "");
      let sessions = members.get(home);
      if (!sessions) {
        sessions = new Map();
        members.set(home, sessions);
        memberBytes += 256 + home.length * 2;
      }
      const id = String(event.sessionId ?? "");
      let member = sessions.get(id);
      if (member === undefined) {
        member = nextMember++;
        sessions.set(id, member);
        memberBytes += 112 + id.length * 2;
      }
      const channel = rawChannel
        ? event.channel
        : sourceGroup(event.channel, sourceKindsByPath.get(event.sourcePath) ?? "");
      add(groupsByDimension.channels, channel, event, member);
      add(groupsByDimension.models, modelNameFor(event.model), event, member);
      if (includeDetails) {
        add(groupsByDimension.homes, event.homeLabel, event, member);
        add(groupsByDimension.projects, event.project, event, member);
      }
    },
    snapshot() {
      return active ? { members, nextMember, memberBytes, groupsByDimension } : null;
    },
    result() {
      if (!active) return null;
      return {
        channels: materialize(groupsByDimension.channels),
        models: materialize(groupsByDimension.models),
        ...(includeDetails
          ? { homes: materialize(groupsByDimension.homes), projects: materialize(groupsByDimension.projects) }
          : {}),
      };
    },
  };
}

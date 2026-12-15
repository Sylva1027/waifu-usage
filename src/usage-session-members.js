import { DatabaseSync } from "node:sqlite";

/** Exact session sets share a small memory budget, then spill to an anonymous SQLite file. */
export class UsageSessionMembers {
  constructor(maxBytes = 1024 * 1024) {
    this.maxBytes = maxBytes;
    this.bytes = 0;
    this.sets = [];
    this.database = null;
    this.insert = null;
    this.lastMember = null;
    this.sequence = 0;
  }

  createSet(initial = undefined) {
    const owner = this;
    const id = this.sets.length;
    const state = { values: new Set(), count: 0, sequence: -1 };
    this.sets.push(state);
    const set = {
      add(value) {
        const member = String(value);
        if (owner.database) {
          // One event touches several sets. Consecutive events from the same
          // session need at most one disk probe per set, even after spill.
          if (member !== owner.lastMember) {
            owner.lastMember = member.length <= 1024 ? member : null;
            owner.sequence++;
          }
          if (state.sequence === owner.sequence) return this;
          state.count += Number(owner.insert.run(id, member).changes);
          state.sequence = owner.sequence;
        } else if (!state.values.has(member)) {
          state.values.add(member);
          state.count += 1;
          owner.bytes += 160 + member.length * 2;
          if (owner.bytes > owner.maxBytes) owner.spill();
        }
        return this;
      },
      get size() {
        return state.count;
      },
      snapshot() {
        return [...state.values];
      },
    };
    if (initial) for (const member of initial) set.add(member);
    return set;
  }

  spill() {
    this.database = new DatabaseSync("");
    this.database.exec(`PRAGMA cache_size = -2048;
      CREATE TABLE members (scope INTEGER NOT NULL, member TEXT NOT NULL,
        PRIMARY KEY (scope, member)) WITHOUT ROWID; BEGIN`);
    this.insert = this.database.prepare("INSERT OR IGNORE INTO members VALUES (?, ?)");
    for (let id = 0; id < this.sets.length; id += 1) {
      for (const member of this.sets[id].values) this.insert.run(id, member);
      this.sets[id].values.clear();
    }
    this.bytes = 0;
  }

  close() {
    this.database?.close();
    this.database = null;
    this.insert = null;
    this.sets = [];
    this.bytes = 0;
    this.lastMember = null;
  }
}

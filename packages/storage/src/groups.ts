import type { Group, GroupMember, GroupMessage, GroupDelivery } from "@cwb/runtime-core";
import type { Storage } from "./index.js";
/** Shares the runtime SQLite connection: ledger transitions and execution insertion can commit together. */
export class GroupLedger {
  constructor(
    private readonly db: Storage["db"],
    private readonly transaction: <T>(operation: () => T) => T,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS runtime_groups(id TEXT PRIMARY KEY,payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_group_members(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES runtime_groups(id),agent_id TEXT NOT NULL REFERENCES runtime_agents(id),conversation_id TEXT NOT NULL UNIQUE REFERENCES runtime_conversations(id),payload TEXT NOT NULL,UNIQUE(group_id,agent_id));
      CREATE TABLE IF NOT EXISTS runtime_group_messages(sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,group_id TEXT NOT NULL REFERENCES runtime_groups(id),delivery_id TEXT UNIQUE,payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runtime_group_messages_group ON runtime_group_messages(group_id,sequence);
      CREATE TABLE IF NOT EXISTS runtime_group_deliveries(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES runtime_groups(id),member_id TEXT NOT NULL REFERENCES runtime_group_members(id),trigger_message_id TEXT NOT NULL REFERENCES runtime_group_messages(id),execution_id TEXT NOT NULL UNIQUE,state TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(member_id,trigger_message_id));
      CREATE INDEX IF NOT EXISTS runtime_group_delivery_state ON runtime_group_deliveries(group_id,state);
      CREATE UNIQUE INDEX IF NOT EXISTS runtime_group_member_active ON runtime_group_deliveries(member_id) WHERE state IN ('dispatching','active','unknown');
    `);
  }
  atomic<T>(operation: () => T): T {
    return this.transaction(operation);
  }
  private all<T>(sql: string, ...args: string[]): T[] {
    return (this.db.prepare(sql).all(...args) as { payload: string }[]).map((row) => JSON.parse(row.payload) as T);
  }
  groups() {
    return this.all<Group>("SELECT payload FROM runtime_groups ORDER BY rowid");
  }
  group(id: string) {
    return this.all<Group>("SELECT payload FROM runtime_groups WHERE id=?", id)[0];
  }
  members(groupId: string) {
    return this.all<GroupMember>("SELECT payload FROM runtime_group_members WHERE group_id=? ORDER BY rowid", groupId);
  }
  member(id: string) {
    return this.all<GroupMember>("SELECT payload FROM runtime_group_members WHERE id=?", id)[0];
  }
  conversation(id: string) {
    return this.all<GroupMember>("SELECT payload FROM runtime_group_members WHERE conversation_id=?", id)[0];
  }
  messages(groupId: string) {
    return this.all<GroupMessage>(
      "SELECT payload FROM runtime_group_messages WHERE group_id=? ORDER BY sequence",
      groupId,
    );
  }
  message(id: string) {
    return this.all<GroupMessage>("SELECT payload FROM runtime_group_messages WHERE id=?", id)[0];
  }
  deliveries(groupId: string) {
    return this.all<GroupDelivery>(
      "SELECT payload FROM runtime_group_deliveries WHERE group_id=? ORDER BY rowid",
      groupId,
    );
  }
  unfinished() {
    return this.all<GroupDelivery>(
      "SELECT payload FROM runtime_group_deliveries WHERE state IN ('pending','dispatching','active','unknown') ORDER BY rowid",
    );
  }
  delivery(id: string) {
    return this.all<GroupDelivery>("SELECT payload FROM runtime_group_deliveries WHERE id=?", id)[0];
  }
  create(group: Group, members: readonly GroupMember[]) {
    this.atomic(() => {
      this.db.prepare("INSERT INTO runtime_groups(id,payload) VALUES(?,?)").run(group.id, JSON.stringify(group));
      for (const member of members)
        this.db
          .prepare("INSERT INTO runtime_group_members(id,group_id,agent_id,conversation_id,payload) VALUES(?,?,?,?,?)")
          .run(member.id, group.id, member.agentId, member.conversationId, JSON.stringify(member));
    });
  }
  pause(groupId: string, expectedRevision: number, paused: boolean): Group {
    return this.atomic(() => {
      const current = this.group(groupId);
      if (!current || current.revision !== expectedRevision) throw new Error("Group revision changed");
      const next = { ...current, paused, revision: current.revision + 1 };
      this.db.prepare("UPDATE runtime_groups SET payload=? WHERE id=?").run(JSON.stringify(next), groupId);
      return next;
    });
  }
  post(message: Omit<GroupMessage, "sequence">, deliveries: readonly GroupDelivery[]): GroupMessage {
    return this.atomic(() => {
      this.db
        .prepare("INSERT INTO runtime_group_messages(id,group_id,delivery_id,payload) VALUES(?,?,?,?)")
        .run(message.id, message.groupId, message.deliveryId ?? null, "{}");
      const value = {
        ...message,
        sequence: (this.db.prepare("SELECT last_insert_rowid() AS sequence").get() as { sequence: number }).sequence,
      };
      this.db.prepare("UPDATE runtime_group_messages SET payload=? WHERE id=?").run(JSON.stringify(value), value.id);
      for (const delivery of deliveries)
        this.db
          .prepare(
            "INSERT INTO runtime_group_deliveries(id,group_id,member_id,trigger_message_id,execution_id,state,payload) VALUES(?,?,?,?,?,?,?)",
          )
          .run(
            delivery.id,
            delivery.groupId,
            delivery.memberId,
            delivery.triggerMessageId,
            delivery.executionId,
            delivery.state,
            JSON.stringify(delivery),
          );
      return value;
    });
  }
  /** Admission is synchronous and transactional with Runtime's queued record insertion. */
  admit(delivery: GroupDelivery, insertExecution: () => void): boolean {
    return this.atomic(() => {
      const current = this.delivery(delivery.id);
      if (!current || current.state !== "pending" || this.group(delivery.groupId)?.paused) return false;
      if (
        this.db
          .prepare(
            "SELECT 1 FROM runtime_group_deliveries WHERE member_id=? AND state IN ('dispatching','active','unknown')",
          )
          .get(delivery.memberId)
      )
        return false;
      this.save({ ...delivery, state: "dispatching" });
      insertExecution();
      this.save({ ...delivery, state: "active" });
      return true;
    });
  }
  save(delivery: GroupDelivery) {
    if (
      this.db
        .prepare("UPDATE runtime_group_deliveries SET state=?,payload=? WHERE id=? AND execution_id=? AND member_id=?")
        .run(delivery.state, JSON.stringify(delivery), delivery.id, delivery.executionId, delivery.memberId).changes !==
      1
    )
      throw new Error("Group delivery identity changed");
  }
  complete(delivery: GroupDelivery, reply: Omit<GroupMessage, "sequence">) {
    this.atomic(() => {
      const current = this.delivery(delivery.id);
      if (!current || current.state === "completed") return;
      const member = this.member(delivery.memberId);
      if (!member || delivery.throughSequence === undefined) throw new Error("Group completion boundary missing");
      this.post(reply, []);
      this.db
        .prepare("UPDATE runtime_group_members SET payload=? WHERE id=?")
        .run(
          JSON.stringify({ ...member, completedThrough: Math.max(member.completedThrough, delivery.throughSequence) }),
          member.id,
        );
      this.save({ ...delivery, state: "completed" });
    });
  }
}

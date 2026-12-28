import { browserReturnInstruction } from "@cwb/runtime-core";
import { groupAttachmentSummary, groupDeliveryIsAutomatic, groupTurnFits, plainGroupMessage } from "@cwb/runtime-core";
import { randomUUID } from "node:crypto";
import type {
  Group,
  GroupMember,
  GroupMessage,
  GroupProfile,
  GroupProfileUpdate,
  GroupSidebarEntry,
  GroupSidebarMember,
  GroupSidebarPreferencesPatch,
  GroupDelivery,
  GroupWorkerBinding,
  GroupWorkerDelivery,
  GroupOutboxEntry,
  GroupPublication,
  GroupSummary,
  GroupSteering,
  BrowserContinuation,
} from "@cwb/runtime-core";
import type { SqliteDatabase } from "./sqlite.js";
const flag = (value: boolean | undefined) => (value === undefined ? null : Number(value));

/** Shares the runtime SQLite connection: ledger transitions and execution insertion can commit together. */
export class GroupLedger {
  constructor(
    private readonly db: SqliteDatabase["db"],
    private readonly transaction: <T>(operation: () => T) => T,
  ) {
    this.migrateMembers();
    db.exec(`
      CREATE TABLE IF NOT EXISTS runtime_groups(id TEXT PRIMARY KEY,payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_group_creation(group_id TEXT PRIMARY KEY REFERENCES runtime_groups(id),intent_hash TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_group_profiles(group_id TEXT PRIMARY KEY REFERENCES runtime_groups(id),initial_name TEXT NOT NULL,avatar TEXT,last_request_id TEXT NOT NULL,expected_revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_group_sidebar(group_id TEXT PRIMARY KEY REFERENCES runtime_groups(id),read_through INTEGER NOT NULL DEFAULT 0,pinned INTEGER NOT NULL DEFAULT 0,muted INTEGER NOT NULL DEFAULT 0,archived INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS runtime_group_members(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES runtime_groups(id),agent_id TEXT REFERENCES runtime_agents(id),agent_key TEXT NOT NULL,device_key TEXT NOT NULL,conversation_id TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(group_id,device_key,agent_key),UNIQUE(device_key,conversation_id));
      CREATE TABLE IF NOT EXISTS runtime_group_old_bindings(member_id TEXT NOT NULL REFERENCES runtime_group_members(id),conversation_id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(member_id,conversation_id));
      CREATE TABLE IF NOT EXISTS runtime_group_messages(sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,group_id TEXT NOT NULL REFERENCES runtime_groups(id),delivery_id TEXT UNIQUE,payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runtime_group_messages_group ON runtime_group_messages(group_id,sequence);
      CREATE TABLE IF NOT EXISTS runtime_group_deliveries(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES runtime_groups(id),member_id TEXT NOT NULL REFERENCES runtime_group_members(id),trigger_message_id TEXT NOT NULL REFERENCES runtime_group_messages(id),execution_id TEXT NOT NULL UNIQUE,state TEXT NOT NULL,payload TEXT NOT NULL,admission_key TEXT NOT NULL,UNIQUE(member_id,admission_key));
      CREATE INDEX IF NOT EXISTS runtime_group_delivery_state ON runtime_group_deliveries(group_id,state);
      CREATE UNIQUE INDEX IF NOT EXISTS runtime_group_member_active ON runtime_group_deliveries(member_id) WHERE state IN ('dispatching','active','unknown');
      CREATE TABLE IF NOT EXISTS runtime_group_message_path_proofs(message_id TEXT PRIMARY KEY REFERENCES runtime_group_messages(id),digest TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_group_steering(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES runtime_groups(id),binding_id TEXT,state TEXT NOT NULL,payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runtime_group_steering_binding ON runtime_group_steering(binding_id,state);
      CREATE INDEX IF NOT EXISTS runtime_group_steering_group ON runtime_group_steering(group_id);
      CREATE TABLE IF NOT EXISTS runtime_group_summaries(dispatch_id TEXT PRIMARY KEY REFERENCES runtime_group_messages(id),group_id TEXT NOT NULL REFERENCES runtime_groups(id),state TEXT NOT NULL,payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runtime_group_summaries_state ON runtime_group_summaries(state);
      CREATE INDEX IF NOT EXISTS runtime_group_summaries_group ON runtime_group_summaries(group_id);
      CREATE TABLE IF NOT EXISTS runtime_group_outbox(id TEXT PRIMARY KEY,execution_id TEXT NOT NULL REFERENCES runtime_executions(id),request_id TEXT NOT NULL,binding_id TEXT,acked INTEGER NOT NULL,payload TEXT NOT NULL,UNIQUE(execution_id,request_id));
      CREATE INDEX IF NOT EXISTS runtime_group_outbox_pending ON runtime_group_outbox(binding_id,acked);
      CREATE TABLE IF NOT EXISTS runtime_group_outbox_imports(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES runtime_groups(id),member_id TEXT NOT NULL REFERENCES runtime_group_members(id),request_hash TEXT NOT NULL,acked INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_group_round_slots(delivery_id TEXT PRIMARY KEY REFERENCES runtime_group_deliveries(id),group_id TEXT NOT NULL REFERENCES runtime_groups(id),epoch_id TEXT NOT NULL,state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_group_worker_bindings(id TEXT PRIMARY KEY,conversation_id TEXT NOT NULL UNIQUE REFERENCES runtime_conversations(id),payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_group_worker_deliveries(id TEXT PRIMARY KEY,binding_id TEXT NOT NULL REFERENCES runtime_group_worker_bindings(id),execution_id TEXT NOT NULL UNIQUE REFERENCES runtime_executions(id),payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_group_dispatch_decisions(root_execution_id TEXT PRIMARY KEY REFERENCES runtime_executions(id),outbox_id TEXT NOT NULL UNIQUE REFERENCES runtime_group_outbox(id));
    `);
    const importColumns = this.db.prepare("PRAGMA table_info(runtime_group_outbox_imports)").all() as {
      name: string;
    }[];
    this.atomic(() => {
      if (!importColumns.some((column) => column.name === "binding_id"))
        this.db.exec("ALTER TABLE runtime_group_outbox_imports ADD COLUMN binding_id TEXT");
      if (!importColumns.some((column) => column.name === "publication"))
        this.db.exec("ALTER TABLE runtime_group_outbox_imports ADD COLUMN publication TEXT");
    });
    this.migrateDeliveryKeys();
    this.atomic(() => {
      for (const entry of this.all<GroupOutboxEntry>("SELECT payload FROM runtime_group_outbox ORDER BY rowid"))
        if (entry.kind === "dispatch" && entry.publication?.state !== "rejected") {
          const rootId = entry.context.dispatchRootExecutionId ?? entry.executionId;
          const old = this.dispatchForExecution(rootId);
          if (old && old.id !== entry.id) throw new Error("Conflicting historical group dispatch decisions");
          this.db
            .prepare("INSERT OR IGNORE INTO runtime_group_dispatch_decisions(root_execution_id,outbox_id) VALUES(?,?)")
            .run(rootId, entry.id);
        }
    });
    this.atomic(() => {
      for (const group of this.groups()) if (!group.rounds) this.saveGroup(this.withRounds(group));
    });
  }
  private withRounds(group: Group): Group {
    return group.rounds
      ? group
      : { ...group, rounds: { epochId: randomUUID(), used: 0, manualPaused: group.paused, limitPaused: false } };
  }
  private saveGroup(group: Group) {
    this.db.prepare("UPDATE runtime_groups SET payload=? WHERE id=?").run(JSON.stringify(group), group.id);
  }
  private migrateMembers() {
    const columns = this.db.prepare("PRAGMA table_info(runtime_group_members)").all() as { name: string }[];
    if (!columns.length || columns.some((column) => column.name === "device_key")) return;
    this.atomic(() => {
      this.db.exec(`
        CREATE TABLE runtime_group_members_next(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES runtime_groups(id),agent_id TEXT REFERENCES runtime_agents(id),agent_key TEXT NOT NULL,device_key TEXT NOT NULL,conversation_id TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(group_id,device_key,agent_key),UNIQUE(device_key,conversation_id));
        INSERT INTO runtime_group_members_next SELECT id,group_id,agent_id,agent_id,'local',conversation_id,payload FROM runtime_group_members;
        CREATE TABLE runtime_group_deliveries_next(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES runtime_groups(id),member_id TEXT NOT NULL REFERENCES runtime_group_members_next(id),trigger_message_id TEXT NOT NULL REFERENCES runtime_group_messages(id),execution_id TEXT NOT NULL UNIQUE,state TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(member_id,trigger_message_id));
        INSERT INTO runtime_group_deliveries_next SELECT * FROM runtime_group_deliveries;
        DROP TABLE runtime_group_deliveries;
        DROP TABLE runtime_group_members;
        ALTER TABLE runtime_group_members_next RENAME TO runtime_group_members;
        ALTER TABLE runtime_group_deliveries_next RENAME TO runtime_group_deliveries;
      `);
    });
  }
  private migrateDeliveryKeys(): void {
    const columns = this.db.prepare("PRAGMA table_info(runtime_group_deliveries)").all() as { name: string }[];
    if (columns.some((column) => column.name === "admission_key")) return;
    this.atomic(() => {
      this.db.exec(`
        CREATE TABLE runtime_group_deliveries_next(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES runtime_groups(id),member_id TEXT NOT NULL REFERENCES runtime_group_members(id),trigger_message_id TEXT NOT NULL REFERENCES runtime_group_messages(id),execution_id TEXT NOT NULL UNIQUE,state TEXT NOT NULL,payload TEXT NOT NULL,admission_key TEXT NOT NULL,UNIQUE(member_id,admission_key));
        INSERT INTO runtime_group_deliveries_next SELECT id,group_id,member_id,trigger_message_id,execution_id,state,payload,'message:'||trigger_message_id FROM runtime_group_deliveries ORDER BY rowid;
        CREATE TABLE runtime_group_round_slots_next(delivery_id TEXT PRIMARY KEY REFERENCES runtime_group_deliveries_next(id),group_id TEXT NOT NULL REFERENCES runtime_groups(id),epoch_id TEXT NOT NULL,state TEXT NOT NULL);
        INSERT INTO runtime_group_round_slots_next SELECT delivery_id,group_id,epoch_id,state FROM runtime_group_round_slots ORDER BY rowid;
        DROP TABLE runtime_group_round_slots;
        DROP TABLE runtime_group_deliveries;
        ALTER TABLE runtime_group_deliveries_next RENAME TO runtime_group_deliveries;
        ALTER TABLE runtime_group_round_slots_next RENAME TO runtime_group_round_slots;
        CREATE INDEX runtime_group_delivery_state ON runtime_group_deliveries(group_id,state);
        CREATE UNIQUE INDEX runtime_group_member_active ON runtime_group_deliveries(member_id) WHERE state IN ('dispatching','active','unknown');
      `);
      if (this.db.prepare("PRAGMA foreign_key_check").all().length)
        throw new Error("Group delivery migration foreign key check failed");
    });
  }
  initializeIdentity(): void {
    if (this.db.prepare("SELECT value FROM runtime_metadata WHERE key='group-data-id'").get()) {
      this.identity();
      return;
    }
    if (
      this.db.prepare("SELECT 1 FROM runtime_group_worker_bindings LIMIT 1").get() ||
      this.all<GroupMember>("SELECT payload FROM runtime_group_members").some((member) => member.remote)
    )
      throw new Error("Group data identity is missing; existing bindings require review");
    this.db.prepare("INSERT INTO runtime_metadata(key,value) VALUES('group-data-id',?)").run(randomUUID());
  }
  identity(): string {
    const current = this.db.prepare("SELECT value FROM runtime_metadata WHERE key='group-data-id'").get() as
      { value: string } | undefined;
    if (!current || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(current.value))
      throw new Error("Group data identity is missing or invalid");
    return current.value;
  }
  atomic<T>(operation: () => T): T {
    return this.transaction(operation);
  }
  private all<T>(sql: string, ...args: (string | number)[]): T[] {
    return (this.db.prepare(sql).all(...args) as { payload: string }[]).map((row) => JSON.parse(row.payload) as T);
  }
  groups() {
    return this.all<Group>("SELECT payload FROM runtime_groups ORDER BY rowid");
  }
  sidebar(): GroupSidebarEntry[] {
    const rows = this.db
      .prepare(
        `
      SELECT g.payload AS groupPayload, profile.avatar,
        COALESCE(p.read_through,0) AS readThrough, COALESCE(p.pinned,0) AS pinned,
        COALESCE(p.muted,0) AS muted, COALESCE(p.archived,0) AS archived,
        latest.sequence, json_extract(latest.payload,'$.author') AS author,
        json_extract(latest.payload,'$.authorName') AS authorName,
        json_extract(latest.payload,'$.createdAt') AS createdAt,
        substr(json_extract(latest.payload,'$.text'),1,240) AS text,
        json_extract(latest.payload,'$.attachments') AS attachments,
        (SELECT count(*) FROM runtime_group_messages unread
          WHERE unread.group_id=g.id AND unread.sequence > COALESCE(p.read_through,0)
          AND json_extract(unread.payload,'$.author') = 'member') AS unread,
        EXISTS (SELECT 1 FROM runtime_group_deliveries d
          WHERE d.group_id=g.id AND d.state IN ('pending','dispatching','active')) AS running,
        (EXISTS (SELECT 1 FROM runtime_group_deliveries d
          JOIN runtime_group_members m ON m.id=d.member_id
          JOIN runtime_pending request ON request.execution_id=d.execution_id
          WHERE d.group_id=g.id AND request.state <> 'resolved'
          AND json_extract(m.payload,'$.remote') IS NULL
          AND NOT ((json_extract(request.payload,'$.kind')='input'
               OR (json_extract(request.payload,'$.kind') IS NULL
                   AND json_extract(request.payload,'$.method') IN ('user.questions','item/tool/requestUserInput')))
               AND COALESCE(json_extract(request.payload,'$.responseAccepted'),0)=1))
         OR EXISTS (SELECT 1 FROM runtime_group_deliveries d
          JOIN runtime_group_members m ON m.id=d.member_id
          WHERE d.group_id=g.id AND d.state IN ('active','unknown','dispatching')
          AND json_extract(m.payload,'$.remote') IS NOT NULL
          AND (json_extract(d.payload,'$.requests.pendingInput')=1
               OR json_extract(d.payload,'$.requests.pendingApproval')=1))) AS pending
      FROM runtime_groups g
      LEFT JOIN runtime_group_sidebar p ON p.group_id=g.id
      LEFT JOIN runtime_group_profiles profile ON profile.group_id=g.id
      LEFT JOIN runtime_group_messages latest ON latest.sequence=(
        SELECT sequence FROM runtime_group_messages WHERE group_id=g.id ORDER BY sequence DESC LIMIT 1
      )
      ORDER BY g.rowid
    `,
      )
      .all() as {
      groupPayload: string;
      avatar: string | null;
      readThrough: number;
      pinned: number;
      muted: number;
      archived: number;
      sequence: number | null;
      author: GroupMessage["author"];
      authorName: string | null;
      createdAt: string;
      text: string;
      attachments: string | null;
      unread: number;
      running: number;
      pending: number;
    }[];
    const roster = this.db
      .prepare(
        `
      SELECT groupId, agentId, name, hostId, instanceId FROM (
        SELECT m.group_id AS groupId, m.agent_key AS agentId,
          COALESCE(json_extract(m.payload,'$.alias'),json_extract(a.payload,'$.name'),m.agent_key) AS name,
          json_extract(m.payload,'$.remote.hostId') AS hostId,
          json_extract(m.payload,'$.remote.instanceId') AS instanceId,
          row_number() OVER (PARTITION BY m.group_id ORDER BY m.rowid) AS slot
        FROM runtime_group_members m LEFT JOIN runtime_agents a ON a.id=m.agent_id
        WHERE json_extract(m.payload,'$.departedAt') IS NULL
      ) WHERE slot<=4 ORDER BY groupId,slot
    `,
      )
      .all() as ({ groupId: string; hostId: string | null; instanceId: string | null } & Pick<
      GroupSidebarMember,
      "agentId" | "name"
    >)[];
    const membersByGroup = new Map<string, GroupSidebarMember[]>();
    for (const { groupId, agentId, name, hostId, instanceId } of roster) {
      const members = membersByGroup.get(groupId) ?? [];
      members.push({ agentId, name, ...(hostId && instanceId ? { hostId, instanceId } : {}) });
      membersByGroup.set(groupId, members);
    }
    return rows.map((row) => {
      const group = JSON.parse(row.groupPayload) as Group;
      return {
        group,
        ...(row.avatar ? { avatar: row.avatar } : {}),
        preferences: {
          readThrough: row.readThrough,
          pinned: !!row.pinned,
          muted: !!row.muted,
          archived: !!row.archived,
        },
        ...(row.sequence !== null
          ? {
              latest: {
                sequence: row.sequence,
                author: row.author,
                createdAt: row.createdAt,
                ...(row.authorName ? { authorName: row.authorName } : {}),
                text:
                  row.text.replace(/\s+/g, " ").trim() ||
                  (row.attachments ? groupAttachmentSummary(JSON.parse(row.attachments)) : ""),
              },
            }
          : {}),
        unread: row.unread,
        members: membersByGroup.get(group.id) ?? [],
        running: !!row.running,
        pending: !!row.pending,
      };
    });
  }
  private profileRecord(id: string) {
    return this.db
      .prepare(
        "SELECT initial_name AS initialName, avatar, last_request_id AS lastRequestId, expected_revision AS expectedRevision FROM runtime_group_profiles WHERE group_id=?",
      )
      .get(id) as
      { initialName: string; avatar: string | null; lastRequestId: string; expectedRevision: number } | undefined;
  }
  creationName(id: string): string | undefined {
    return this.profileRecord(id)?.initialName;
  }
  profile(id: string): GroupProfile | undefined {
    const group = this.group(id);
    if (!group) return;
    const saved = this.profileRecord(id);
    return {
      name: group.name,
      revision: group.revision,
      avatar: saved?.avatar ?? null,
      ...(saved ? { lastRequestId: saved.lastRequestId } : {}),
    };
  }
  updateProfile(id: string, input: GroupProfileUpdate): GroupProfile | undefined {
    return this.atomic(() => {
      const group = this.group(id);
      if (!group) return;
      const saved = this.profileRecord(id);
      if (saved?.lastRequestId === input.requestId) {
        if (
          saved.expectedRevision === input.expectedRevision &&
          group.name === input.name &&
          saved.avatar === input.avatar
        )
          return this.profile(id);
        return;
      }
      if (group.revision !== input.expectedRevision) return;
      const revision = group.revision + 1;
      this.saveGroup({ ...group, revision, name: input.name });
      this.db
        .prepare(
          `
        INSERT INTO runtime_group_profiles(group_id,initial_name,avatar,last_request_id,expected_revision)
        VALUES (?,?,?,?,?)
        ON CONFLICT(group_id) DO UPDATE SET avatar=excluded.avatar,last_request_id=excluded.last_request_id,
          expected_revision=excluded.expected_revision
      `,
        )
        .run(id, group.name, input.avatar, input.requestId, input.expectedRevision);
      return { name: input.name, revision, avatar: input.avatar, lastRequestId: input.requestId };
    });
  }
  updateSidebar(id: string, patch: GroupSidebarPreferencesPatch): boolean {
    if (
      patch.readThrough !== undefined &&
      !this.db
        .prepare("SELECT 1 FROM runtime_group_messages WHERE group_id=? AND sequence=?")
        .get(id, patch.readThrough)
    )
      return false;
    this.db
      .prepare(
        `
      INSERT INTO runtime_group_sidebar(group_id,read_through,pinned,muted,archived)
      VALUES (?,COALESCE(?,0),COALESCE(?,0),COALESCE(?,0),COALESCE(?,0))
      ON CONFLICT(group_id) DO UPDATE SET read_through=MAX(runtime_group_sidebar.read_through,excluded.read_through),
        pinned=COALESCE(?,runtime_group_sidebar.pinned),
        muted=COALESCE(?,runtime_group_sidebar.muted),
        archived=COALESCE(?,runtime_group_sidebar.archived)
    `,
      )
      .run(
        id,
        patch.readThrough ?? null,
        flag(patch.pinned),
        flag(patch.muted),
        flag(patch.archived),
        flag(patch.pinned),
        flag(patch.muted),
        flag(patch.archived),
      );
    return true;
  }
  group(id: string) {
    return this.all<Group>("SELECT payload FROM runtime_groups WHERE id=?", id)[0];
  }
  members(groupId: string) {
    return this.allMembers(groupId).filter((member) => !member.departedAt);
  }
  allMembers(groupId: string) {
    return this.all<GroupMember>("SELECT payload FROM runtime_group_members WHERE group_id=? ORDER BY rowid", groupId);
  }
  freezeAuthor(member: GroupMember) {
    for (const message of this.messages(member.groupId)) {
      if (message.author === "member" && message.memberId === member.id && !message.authorName)
        this.db
          .prepare("UPDATE runtime_group_messages SET payload=? WHERE id=?")
          .run(JSON.stringify({ ...message, authorName: this.memberName(member) }), message.id);
    }
  }
  memberName(member: GroupMember): string {
    if (member.alias || member.remote) return member.alias ?? member.agentId;
    const agent = this.all<{ name?: string }>("SELECT payload FROM runtime_agents WHERE id=?", member.agentId)[0];
    return agent?.name ?? member.agentId;
  }
  member(id: string) {
    return this.all<GroupMember>("SELECT payload FROM runtime_group_members WHERE id=?", id)[0];
  }
  memberBinding(id: string, conversationId?: string) {
    const member = this.member(id);
    if (!conversationId || member?.conversationId === conversationId) return member;
    return this.all<GroupMember>(
      "SELECT payload FROM runtime_group_old_bindings WHERE member_id=? AND conversation_id=?",
      id,
      conversationId,
    )[0];
  }
  memberForDelivery(delivery: GroupDelivery) {
    return this.memberBinding(delivery.memberId, delivery.conversationId);
  }
  conversation(id: string) {
    return (
      this.all<GroupMember>(
        "SELECT payload FROM runtime_group_members WHERE agent_id IS NOT NULL AND conversation_id=?",
        id,
      )[0] ??
      this.all<GroupMember>(
        "SELECT payload FROM runtime_group_old_bindings WHERE conversation_id=? AND json_extract(payload,'$.remote') IS NULL",
        id,
      )[0]
    );
  }
  moveMember(member: GroupMember, next: GroupMember) {
    this.atomic(() => {
      this.freezeDeliveries(member);
      this.db
        .prepare("INSERT INTO runtime_group_old_bindings VALUES(?,?,?)")
        .run(member.id, member.conversationId, JSON.stringify(member));
      this.db
        .prepare("UPDATE runtime_group_members SET conversation_id=?,payload=? WHERE id=?")
        .run(next.conversationId, JSON.stringify(next), member.id);
    });
  }
  departMember(member: GroupMember, departedAt: string) {
    this.atomic(() => {
      this.freezeDeliveries(member);
      this.db
        .prepare("UPDATE runtime_group_members SET device_key=?,payload=? WHERE id=?")
        .run(`departed:${member.id}`, JSON.stringify({ ...member, departedAt }), member.id);
      for (const delivery of this.deliveries(member.groupId)) {
        if (delivery.memberId === member.id && delivery.state === "pending")
          this.save({ ...delivery, state: "cancelled", error: "原成员已离群，未入队。" });
      }
    });
  }
  system(groupId: string, text: string) {
    return this.post(
      { id: randomUUID(), groupId, author: "system", text, mentions: [], createdAt: new Date().toISOString() },
      [],
    );
  }
  lastSequence(groupId: string) {
    const result = this.db
      .prepare("SELECT COALESCE(MAX(sequence),0) AS sequence FROM runtime_group_messages WHERE group_id=?")
      .get(groupId) as { sequence: number };
    return result.sequence;
  }
  oldBindings(groupId: string) {
    return this.all<GroupMember>(
      "SELECT payload FROM runtime_group_old_bindings WHERE member_id IN (SELECT id FROM runtime_group_members WHERE group_id=?)",
      groupId,
    );
  }
  private freezeDeliveries(member: GroupMember) {
    for (const delivery of this.deliveries(member.groupId)) {
      if (delivery.memberId === member.id && !delivery.conversationId)
        this.save({ ...delivery, conversationId: member.conversationId });
    }
  }
  touch(groupId: string) {
    const group = this.group(groupId)!;
    this.saveGroup({ ...group, revision: group.revision + 1 });
  }
  messages(groupId: string) {
    return this.all<GroupMessage>(
      "SELECT payload FROM runtime_group_messages WHERE group_id=? ORDER BY sequence",
      groupId,
    );
  }
  historyAfter(member: GroupMember): number {
    if (member.historyAfter !== undefined) return member.historyAfter;
    // Legacy bindings recover the earliest frozen cursor proven by a delivery of that conversation.
    const old = this.db
      .prepare(
        `
      SELECT MIN(json_extract(payload,'$.fromSequence')) AS earliest
      FROM runtime_group_deliveries WHERE member_id=? AND
        (json_extract(payload,'$.conversationId')=? OR
          (json_extract(payload,'$.conversationId') IS NULL AND
           EXISTS (SELECT 1 FROM runtime_group_members WHERE id=? AND conversation_id=?)))
    `,
      )
      .get(member.id, member.conversationId, member.id, member.conversationId) as { earliest: number | null };
    return old.earliest ?? member.completedThrough;
  }
  *historyRows(groupId: string, from: number, through: number) {
    const next = this.db.prepare(`
      SELECT sequence,payload FROM runtime_group_messages
      WHERE group_id=? AND sequence BETWEEN ? AND ? ORDER BY sequence LIMIT 1
    `);
    for (let cursor = from; cursor <= through;) {
      const row = next.get(groupId, cursor, through) as { sequence: number; payload: string } | undefined;
      if (!row) break;
      yield JSON.parse(row.payload) as GroupMessage;
      cursor = row.sequence + 1;
    }
  }
  turnHistory(groupId: string, after: number, through: number, memberId: string, triggerId: string) {
    const where =
      "group_id=? AND sequence>? AND sequence<=? AND id<>? AND COALESCE(json_extract(payload,'$.memberId'),'')<>?";
    const first = this.db
      .prepare(`SELECT sequence FROM runtime_group_messages WHERE ${where} ORDER BY sequence LIMIT 1`)
      .get(groupId, after, through, triggerId, memberId) as { sequence: number } | undefined;
    const recent = this.db.prepare(
      `SELECT sequence,payload FROM runtime_group_messages WHERE ${where} ORDER BY sequence DESC LIMIT 1`,
    );
    return {
      first: first?.sequence,
      recent: (function* () {
        for (let cursor = through; cursor > after;) {
          const row = recent.get(groupId, after, cursor, triggerId, memberId) as
            { sequence: number; payload: string } | undefined;
          if (!row) break;
          yield JSON.parse(row.payload) as GroupMessage;
          cursor = row.sequence - 1;
        }
      })(),
    };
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
  creationIntentHash(id: string): string | undefined {
    const row = this.db.prepare("SELECT intent_hash FROM runtime_group_creation WHERE group_id=?").get(id) as
      { intent_hash: string } | undefined;
    return row?.intent_hash;
  }
  create(group: Group, members: readonly GroupMember[], options?: { intentHash: string; avatar?: string }) {
    this.atomic(() => {
      this.db
        .prepare("INSERT INTO runtime_groups(id,payload) VALUES(?,?)")
        .run(group.id, JSON.stringify(this.withRounds(group)));
      if (options) {
        this.db
          .prepare("INSERT INTO runtime_group_creation(group_id,intent_hash) VALUES(?,?)")
          .run(group.id, options.intentHash);
        if (options.avatar) {
          this.db
            .prepare(
              "INSERT INTO runtime_group_profiles(group_id,initial_name,avatar,last_request_id,expected_revision) VALUES(?,?,?,?,?)",
            )
            .run(group.id, group.name, options.avatar, group.id, 0);
        }
      }
      for (const member of members) {
        this.addMember(member);
        if (member.alias) {
          const joined = this.system(group.id, `${this.memberName(member)} 加入了群。`);
          this.saveMember({ ...member, completedThrough: joined.sequence - 1, historyAfter: joined.sequence - 1 });
        }
      }
    });
  }
  addMember(member: GroupMember) {
    this.db
      .prepare(
        "INSERT INTO runtime_group_members(id,group_id,agent_id,agent_key,device_key,conversation_id,payload) VALUES(?,?,?,?,?,?,?)",
      )
      .run(
        member.id,
        member.groupId,
        member.remote ? null : member.agentId,
        member.agentId,
        member.remote?.hostId ?? "local",
        member.conversationId,
        JSON.stringify(member),
      );
  }
  saveMember(member: GroupMember) {
    const current = this.member(member.id);
    if (current?.conversationId !== member.conversationId) {
      if (
        this.db
          .prepare("UPDATE runtime_group_old_bindings SET payload=? WHERE member_id=? AND conversation_id=?")
          .run(JSON.stringify(member), member.id, member.conversationId).changes !== 1
      )
        throw new Error("Group historical binding changed");
      return;
    }
    if (
      this.db
        .prepare(
          "UPDATE runtime_group_members SET payload=? WHERE id=? AND group_id=? AND agent_key=? AND device_key=? AND conversation_id=?",
        )
        .run(
          JSON.stringify(member),
          member.id,
          member.groupId,
          member.agentId,
          current?.departedAt ? `departed:${member.id}` : (member.remote?.hostId ?? "local"),
          member.conversationId,
        ).changes !== 1
    )
      throw new Error("Group member identity changed");
  }
  pause(groupId: string, expectedRevision: number, paused: boolean): Group {
    return this.atomic(() => {
      const current = this.group(groupId);
      if (!current || current.revision !== expectedRevision) throw new Error("Group revision changed");
      const rounds = { ...this.withRounds(current).rounds!, manualPaused: paused };
      const next = {
        ...current,
        paused: rounds.manualPaused || rounds.limitPaused,
        rounds,
        revision: current.revision + 1,
      };
      this.db.prepare("UPDATE runtime_groups SET payload=? WHERE id=?").run(JSON.stringify(next), groupId);
      return next;
    });
  }
  post(message: Omit<GroupMessage, "sequence">, deliveries: readonly GroupDelivery[], human = false): GroupMessage {
    return this.atomic(() => {
      this.db
        .prepare("INSERT INTO runtime_group_messages(id,group_id,delivery_id,payload) VALUES(?,?,?,?)")
        .run(message.id, message.groupId, message.deliveryId ?? null, "{}");
      const author = message.memberId && message.author === "member" ? this.member(message.memberId) : undefined;
      const value = {
        ...message,
        ...(message.authorName || !author ? {} : { authorName: this.memberName(author) }),
        sequence: (this.db.prepare("SELECT last_insert_rowid() AS sequence").get() as { sequence: number }).sequence,
      };
      if (human) {
        const group = this.withRounds(this.group(message.groupId)!);
        const rounds = { epochId: randomUUID(), used: 0, manualPaused: group.rounds!.manualPaused, limitPaused: false };
        this.saveGroup({ ...group, rounds, paused: rounds.manualPaused });
      }
      this.db.prepare("UPDATE runtime_group_messages SET payload=? WHERE id=?").run(JSON.stringify(value), value.id);
      for (const delivery of deliveries) this.queueDelivery(delivery);
      return value;
    });
  }
  private queueDelivery(delivery: GroupDelivery) {
    this.db
      .prepare(
        "INSERT INTO runtime_group_deliveries(id,group_id,member_id,trigger_message_id,execution_id,state,payload,admission_key) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(
        delivery.id,
        delivery.groupId,
        delivery.memberId,
        delivery.triggerMessageId,
        delivery.executionId,
        delivery.state,
        JSON.stringify({
          ...delivery,
          conversationId: delivery.conversationId ?? this.member(delivery.memberId)?.conversationId,
        }),
        `message:${delivery.triggerMessageId}`,
      );
  }
  steering(id: string) {
    return this.all<GroupSteering>("SELECT payload FROM runtime_group_steering WHERE id=?", id)[0];
  }
  groupSteering(groupId: string) {
    return this.all<GroupSteering>(
      "SELECT payload FROM runtime_group_steering WHERE group_id=? ORDER BY rowid",
      groupId,
    );
  }
  unconfirmedSteering(bindingId?: string) {
    return bindingId === undefined
      ? this.all<GroupSteering>(
          "SELECT payload FROM runtime_group_steering WHERE binding_id IS NULL AND state IN ('sending','unknown') ORDER BY rowid",
        )
      : this.all<GroupSteering>(
          "SELECT payload FROM runtime_group_steering WHERE binding_id=? AND state IN ('sending','unknown') ORDER BY rowid",
          bindingId,
        );
  }
  createSteering(intent: GroupSteering) {
    this.db
      .prepare("INSERT INTO runtime_group_steering(id,group_id,binding_id,state,payload) VALUES(?,?,?,?,?)")
      .run(intent.id, intent.groupId, intent.bindingId ?? null, intent.state, JSON.stringify(intent));
  }
  settleSteering(intent: GroupSteering) {
    return this.atomic(() => {
      const current = this.steering(intent.id);
      if (!current) throw new Error("Group steering intent disappeared");
      if (
        current.state === "accepted" ||
        current.state === "rejected" ||
        (current.state === intent.state && current.error === intent.error)
      )
        return current;
      if (intent.state === "accepted") {
        const delivery = this.delivery(intent.deliveryId);
        if (!delivery) throw new Error("Group steering delivery disappeared");
        this.post(
          {
            id: intent.id,
            groupId: intent.groupId,
            author: "user",
            text: intent.input,
            mentions: [],
            createdAt: new Date().toISOString(),
            causeMessageId: delivery.triggerMessageId,
            steeringDeliveryId: intent.deliveryId,
          },
          [],
        );
      }
      this.db
        .prepare("UPDATE runtime_group_steering SET state=?,payload=? WHERE id=?")
        .run(intent.state, JSON.stringify(intent), intent.id);
      return intent;
    });
  }
  groupSummaries(groupId: string) {
    return this.all<GroupSummary>(
      "SELECT payload FROM runtime_group_summaries WHERE group_id=? ORDER BY rowid",
      groupId,
    );
  }
  waitingSummaries() {
    return this.all<GroupSummary>("SELECT payload FROM runtime_group_summaries WHERE state='waiting' ORDER BY rowid");
  }
  replyForDelivery(id: string) {
    return this.all<GroupMessage>("SELECT payload FROM runtime_group_messages WHERE delivery_id=?", id)[0];
  }
  finishSummary(summary: GroupSummary, outcome: GroupDelivery | string) {
    this.atomic(() => {
      const next: GroupSummary =
        typeof outcome === "string"
          ? { ...summary, state: "skipped", reason: outcome }
          : { ...summary, state: "scheduled", deliveryId: outcome.id };
      const claimed = this.db
        .prepare("UPDATE runtime_group_summaries SET state=?,payload=? WHERE dispatch_id=? AND state='waiting'")
        .run(next.state, JSON.stringify(next), summary.dispatchMessageId);
      if (claimed.changes !== 0 && typeof outcome !== "string") this.queueDelivery(outcome);
    });
  }
  summaryOriginError(delivery: GroupDelivery) {
    if (!delivery.summary) return;
    const origin = this.member(delivery.memberId);
    if (!origin || origin.departedAt) return "原助理成员已离群。";
    if (origin.conversationId !== delivery.conversationId) return "原助理成员已更换会话。";
  }
  setPathPublicationProof(messageId: string, digest: string) {
    this.db
      .prepare("INSERT INTO runtime_group_message_path_proofs(message_id,digest) VALUES(?,?)")
      .run(messageId, digest);
  }
  pathPublicationProof(messageId: string) {
    const row = this.db
      .prepare("SELECT digest FROM runtime_group_message_path_proofs WHERE message_id=?")
      .get(messageId) as { digest: string } | undefined;
    return row?.digest;
  }
  /** Admission is synchronous and transactional with Runtime's queued record insertion. */
  admit(delivery: GroupDelivery, insertExecution: () => void): boolean {
    return this.atomic(() => {
      const current = this.delivery(delivery.id);
      if (!current || current.state !== "pending" || !this.canAdmit(delivery)) return false;
      const head = this.admissionHead(delivery.groupId, delivery.memberId);
      if (head?.id !== delivery.id) return false;
      if (
        this.db
          .prepare(
            "SELECT 1 FROM runtime_group_deliveries WHERE member_id=? AND state IN ('dispatching','active','unknown')",
          )
          .get(delivery.memberId)
      )
        return false;
      const group = this.withRounds(this.group(delivery.groupId)!),
        rounds = group.rounds!;
      const slot = this.roundSlot(delivery.id),
        automatic = groupDeliveryIsAutomatic(delivery);
      if (automatic && (!slot || slot.state === "released") && rounds.used >= 50) return false;
      if (automatic && (!slot || slot.state === "released")) {
        this.db
          .prepare(
            "INSERT INTO runtime_group_round_slots(delivery_id,group_id,epoch_id,state) VALUES(?,?,?,'reserved') ON CONFLICT(delivery_id) DO UPDATE SET epoch_id=excluded.epoch_id,state='reserved'",
          )
          .run(delivery.id, delivery.groupId, rounds.epochId);
        const next = { ...rounds, used: rounds.used + 1, limitPaused: rounds.used + 1 >= 50 };
        this.saveGroup({ ...group, rounds: next, paused: next.manualPaused || next.limitPaused });
      }
      const frozen = delivery.toolContext
        ? { ...delivery, toolContext: { ...delivery.toolContext, sourceEpochId: rounds.epochId } }
        : delivery;
      this.save({ ...frozen, state: "dispatching" });
      insertExecution();
      this.save({ ...frozen, state: "active" });
      if (!this.member(delivery.memberId)?.remote) this.commitRound(delivery.id);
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
  roundSlot(deliveryId: string) {
    return this.db
      .prepare(
        "SELECT delivery_id AS deliveryId,group_id AS groupId,epoch_id AS epochId,state FROM runtime_group_round_slots WHERE delivery_id=?",
      )
      .get(deliveryId) as
      | { deliveryId: string; groupId: string; epochId: string; state: "reserved" | "committed" | "released" }
      | undefined;
  }
  commitRound(deliveryId: string) {
    this.db
      .prepare("UPDATE runtime_group_round_slots SET state='committed' WHERE delivery_id=? AND state='reserved'")
      .run(deliveryId);
  }
  admissionHead(groupId: string, memberId: string) {
    return this.all<GroupDelivery>(
      "SELECT payload FROM runtime_group_deliveries WHERE group_id=? AND member_id=? AND state IN ('pending','dispatching','active','unknown') ORDER BY rowid",
      groupId,
      memberId,
    ).find((item) => item.state !== "pending" || this.canAdmit(item));
  }
  canAdmit(delivery: GroupDelivery): boolean {
    const rounds = this.group(delivery.groupId)?.rounds;
    const member = this.member(delivery.memberId);
    if (delivery.source === "cron")
      return !!member && !member.departedAt && member.conversationId === delivery.conversationId;
    return (
      !!member &&
      !member.paused &&
      !member.departedAt &&
      !this.summaryOriginError(delivery) &&
      !!rounds &&
      !rounds.manualPaused &&
      (!groupDeliveryIsAutomatic(delivery) || !rounds.limitPaused)
    );
  }
  canSendReserved(deliveryId: string): boolean {
    const delivery = this.delivery(deliveryId);
    if (delivery?.source === "cron") return this.canAdmit(delivery);
    if (
      !delivery ||
      this.member(delivery.memberId)?.departedAt ||
      this.summaryOriginError(delivery) ||
      this.member(delivery.memberId)?.paused ||
      this.group(delivery.groupId)?.rounds?.manualPaused !== false
    )
      return false;
    if (!groupDeliveryIsAutomatic(delivery)) return true;
    const slot = this.roundSlot(deliveryId);
    return !!slot && slot.state !== "released";
  }
  releaseRound(deliveryId: string) {
    this.atomic(() => {
      const slot = this.roundSlot(deliveryId);
      if (!slot || slot.state !== "reserved") return;
      this.db.prepare("UPDATE runtime_group_round_slots SET state='released' WHERE delivery_id=?").run(deliveryId);
      const group = this.group(slot.groupId)!;
      if (group.rounds?.epochId !== slot.epochId) return;
      const rounds = { ...group.rounds, used: Math.max(0, group.rounds.used - 1), limitPaused: false };
      this.saveGroup({ ...group, rounds, paused: rounds.manualPaused });
    });
  }
  continue(groupId: string, expectedRevision: number): Group {
    return this.atomic(() => {
      const group = this.group(groupId);
      if (!group || group.revision !== expectedRevision) throw new Error("Group revision changed");
      const previous = this.withRounds(group).rounds!;
      const rounds = previous.limitPaused
        ? { epochId: randomUUID(), used: 0, manualPaused: false, limitPaused: false }
        : { ...previous, manualPaused: false };
      const next = { ...group, rounds, paused: false, revision: group.revision + 1 };
      this.saveGroup(next);
      return next;
    });
  }
  configureRouting(groupId: string, expectedRevision: number, mode: Group["mode"], assistantMemberId?: string) {
    const group = this.group(groupId)!;
    if (group.revision !== expectedRevision) throw new Error("Group revision changed");
    const next = {
      ...group,
      mode,
      assistantMemberId: mode === "assistant" ? assistantMemberId : undefined,
      revision: group.revision + 1,
    };
    this.saveGroup(next);
    return next;
  }
  dispatchForExecution(executionId: string) {
    return this.all<GroupOutboxEntry>(
      "SELECT o.payload FROM runtime_group_dispatch_decisions d JOIN runtime_group_outbox o ON o.id=d.outbox_id WHERE d.root_execution_id=?",
      executionId,
    )[0];
  }
  deliveryForExecution(executionId: string) {
    return this.all<GroupDelivery>("SELECT payload FROM runtime_group_deliveries WHERE execution_id=?", executionId)[0];
  }
  /** Only application-created local ancestry can name a shared router decision. */
  browserRootDelivery(delivery: GroupDelivery): GroupDelivery {
    const expectedRoot = delivery.continuation?.rootDeliveryId ?? delivery.id;
    const seen = new Set<string>();
    let current = delivery;
    while (current.continuation) {
      if (seen.has(current.id) || seen.size >= 256)
        throw new Error("Browser group continuation ancestry is invalid or too deep");
      seen.add(current.id);
      const continuation = current.continuation;
      const intent = this.all<BrowserContinuation>(
        "SELECT payload FROM runtime_browser_continuations WHERE id=?",
        continuation.intentId,
      )[0];
      const source = this.delivery(continuation.sourceDeliveryId),
        member = this.member(current.memberId);
      if (
        !intent?.group ||
        !source ||
        !member ||
        member.remote ||
        intent.id !== continuation.intentId ||
        intent.group.deliveryId !== current.id ||
        intent.executionId !== current.executionId ||
        intent.group.sourceDeliveryId !== source.id ||
        intent.owner.executionId !== source.executionId ||
        intent.owner.conversationId !== member.conversationId ||
        intent.agentId !== member.agentId ||
        intent.group.groupId !== current.groupId ||
        intent.group.memberId !== current.memberId ||
        source.groupId !== current.groupId ||
        source.memberId !== current.memberId ||
        source.triggerMessageId !== current.triggerMessageId ||
        (source.purpose ?? "reply") !== (current.purpose ?? "reply") ||
        intent.group.triggerMessageId !== current.triggerMessageId ||
        intent.group.rootDeliveryId !== expectedRoot ||
        continuation.rootDeliveryId !== expectedRoot ||
        intent.group.cutoffSequence !== continuation.cutoffSequence
      )
        throw new Error("Browser group continuation ancestry does not match its durable intent");
      current = source;
    }
    const trigger = this.message(current.triggerMessageId);
    if (
      current.id !== expectedRoot ||
      !trigger ||
      trigger.groupId !== current.groupId ||
      (current.purpose === "router" && (current.source !== "assistant-router" || trigger.author !== "user"))
    )
      throw new Error("Browser group root lacks its original routing trigger");
    return current;
  }
  addBrowserContinuation(intent: BrowserContinuation): GroupDelivery {
    const group = intent.group;
    if (!group || !intent.proof) throw new Error("Browser continuation group/proof missing");
    const old = this.delivery(group.deliveryId);
    if (old) {
      if (old.executionId !== intent.executionId || old.continuation?.intentId !== intent.id)
        throw new Error("Browser delivery identity conflict");
      this.browserRootDelivery(old);
      return old;
    }
    const source = this.delivery(group.sourceDeliveryId),
      member = source && this.memberForDelivery(source);
    if (
      !source ||
      !member ||
      member.remote ||
      source.executionId !== intent.owner.executionId ||
      source.groupId !== group.groupId ||
      source.memberId !== member.id ||
      member.conversationId !== intent.owner.conversationId ||
      member.agentId !== intent.agentId ||
      this.browserRootDelivery(source).id !== group.rootDeliveryId ||
      source.triggerMessageId !== group.triggerMessageId
    )
      throw new Error("Browser group continuation source changed");
    const delivery: GroupDelivery = {
      id: group.deliveryId,
      groupId: group.groupId,
      memberId: group.memberId,
      conversationId: member.conversationId,
      executionId: intent.executionId,
      triggerMessageId: group.triggerMessageId,
      state: "pending",
      source: "browser-continuation",
      purpose: source.purpose ?? "reply",
      continuation: {
        intentId: intent.id,
        sourceDeliveryId: source.id,
        rootDeliveryId: group.rootDeliveryId,
        cutoffSequence: group.cutoffSequence,
        notice: browserReturnInstruction,
        details: intent.details,
      },
    };
    this.db
      .prepare(
        "INSERT INTO runtime_group_deliveries(id,group_id,member_id,trigger_message_id,execution_id,state,payload,admission_key) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(
        delivery.id,
        delivery.groupId,
        delivery.memberId,
        delivery.triggerMessageId,
        delivery.executionId,
        delivery.state,
        JSON.stringify(delivery),
        `browser:${intent.id}`,
      );
    return delivery;
  }
  addBrowserReady(session: import("@cwb/runtime-core").BrowserHumanSession): GroupDelivery {
    const handoff = session.handoff!;
    const old = this.delivery(handoff.groupDeliveryId!);
    if (old) {
      if (old.executionId !== handoff.executionId || old.browserReady?.sessionId !== session.id)
        throw Error("Browser ready delivery identity conflict");
      return old;
    }
    const source = this.delivery(handoff.sourceDeliveryId!),
      member = source && this.memberForDelivery(source);
    if (
      !source ||
      !member ||
      member.remote ||
      member.agentId !== session.agentId ||
      member.conversationId !== handoff.conversationId
    )
      throw Error("Browser ready target changed");
    const delivery: GroupDelivery = {
      id: handoff.groupDeliveryId!,
      groupId: source.groupId,
      memberId: source.memberId,
      conversationId: member.conversationId,
      triggerMessageId: source.triggerMessageId,
      executionId: handoff.executionId,
      state: "pending",
      source: "browser-ready",
      purpose: "reply",
      browserReady: { sessionId: session.id, sourceDeliveryId: source.id, details: handoff.details },
    };
    this.db
      .prepare(
        "INSERT INTO runtime_group_deliveries(id,group_id,member_id,trigger_message_id,execution_id,state,payload,admission_key) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(
        delivery.id,
        delivery.groupId,
        delivery.memberId,
        delivery.triggerMessageId,
        delivery.executionId,
        delivery.state,
        JSON.stringify(delivery),
        `browser-ready:${session.id}`,
      );
    return delivery;
  }
  /** Strict local attempt-zero cancellation only; deferred or attempted slots remain charged. */
  refundUnstartedBrowserContinuation(deliveryId: string, executionId: string): void {
    this.atomic(() => {
      const delivery = this.delivery(deliveryId),
        slot = this.roundSlot(deliveryId);
      if (
        !delivery?.continuation ||
        delivery.source !== "browser-continuation" ||
        delivery.executionId !== executionId ||
        !slot ||
        slot.state === "released" ||
        this.member(delivery.memberId)?.remote
      )
        return;
      const intent = this.all<BrowserContinuation>(
        "SELECT payload FROM runtime_browser_continuations WHERE id=?",
        delivery.continuation.intentId,
      )[0];
      const execution = this.all<{
        attempts: number;
        nativeTurnId?: string;
        status: string;
        origin?: { intentId: string };
      }>("SELECT payload FROM runtime_executions WHERE id=?", executionId)[0];
      const source =
        intent &&
        this.all<{ status: string }>("SELECT payload FROM runtime_executions WHERE id=?", intent.owner.executionId)[0];
      if (
        !intent ||
        intent.state !== "suppressed-cancelled" ||
        intent.shutdownDeferred ||
        !execution ||
        execution.attempts !== 0 ||
        execution.nativeTurnId ||
        execution.status !== "cancelled" ||
        execution.origin?.intentId !== intent.id ||
        !(
          source?.status === "cancelled" ||
          this.db
            .prepare("SELECT 1 FROM runtime_browser_cancel_markers WHERE execution_id IN (?,?) LIMIT 1")
            .get(intent.owner.executionId, executionId)
        )
      )
        return;
      this.browserRootDelivery(delivery);
      this.db.prepare("UPDATE runtime_group_round_slots SET state='released' WHERE delivery_id=?").run(deliveryId);
      const group = this.group(delivery.groupId)!;
      if (group.rounds?.epochId !== slot.epochId) return;
      const rounds = { ...group.rounds, used: Math.max(0, group.rounds.used - 1), limitPaused: false };
      this.saveGroup({ ...group, rounds, paused: rounds.manualPaused });
    });
  }
  workerDeliveryForExecution(executionId: string) {
    return this.all<GroupWorkerDelivery>(
      "SELECT payload FROM runtime_group_worker_deliveries WHERE execution_id=?",
      executionId,
    )[0];
  }
  outboxForRequest(executionId: string, requestId: string) {
    return this.all<GroupOutboxEntry>(
      "SELECT payload FROM runtime_group_outbox WHERE execution_id=? AND request_id=?",
      executionId,
      requestId,
    )[0];
  }
  outbox(id: string) {
    return this.all<GroupOutboxEntry>("SELECT payload FROM runtime_group_outbox WHERE id=?", id)[0];
  }
  pendingOutbox(bindingId?: string, limit = 20) {
    return bindingId === undefined
      ? this.all<GroupOutboxEntry>(
          "SELECT payload FROM runtime_group_outbox WHERE binding_id IS NULL AND acked=0 ORDER BY rowid LIMIT ?",
          limit,
        )
      : this.all<GroupOutboxEntry>(
          "SELECT payload FROM runtime_group_outbox WHERE binding_id=? AND acked=0 ORDER BY rowid LIMIT ?",
          bindingId,
          limit,
        );
  }
  createOutbox(entry: GroupOutboxEntry) {
    this.atomic(() => {
      this.db
        .prepare(
          "INSERT INTO runtime_group_outbox(id,execution_id,request_id,binding_id,acked,payload) VALUES(?,?,?,?,0,?)",
        )
        .run(entry.id, entry.executionId, entry.requestId, entry.bindingId ?? null, JSON.stringify(entry));
      if (entry.kind === "dispatch") {
        const delivery = this.deliveryForExecution(entry.executionId);
        const rootId = delivery?.continuation ? this.browserRootDelivery(delivery).executionId : entry.executionId;
        if (entry.context.dispatchRootExecutionId !== undefined && entry.context.dispatchRootExecutionId !== rootId)
          throw new Error("Group dispatch root identity mismatch");
        this.db
          .prepare("INSERT INTO runtime_group_dispatch_decisions(root_execution_id,outbox_id) VALUES(?,?)")
          .run(rootId, entry.id);
      }
    });
  }
  acknowledgeOutbox(id: string, publication?: GroupPublication) {
    const entry = this.outbox(id);
    if (!entry) throw new Error("Group outbox does not exist");
    const confirmed = { ...entry, acknowledged: true, ...(publication ? { publication } : {}) };
    this.atomic(() => {
      if (!entry.acknowledged || (publication && !entry.publication)) {
        this.db
          .prepare("UPDATE runtime_group_outbox SET acked=1,payload=? WHERE id=?")
          .run(JSON.stringify(confirmed), id);
        if (publication?.state === "rejected" && entry.kind === "dispatch")
          this.db.prepare("DELETE FROM runtime_group_dispatch_decisions WHERE outbox_id=?").run(id);
      }
    });
    return entry.publication ? { ...entry, acknowledged: true } : confirmed;
  }
  private imported(id: string) {
    return this.db
      .prepare("SELECT request_hash, binding_id, publication FROM runtime_group_outbox_imports WHERE id=?")
      .get(id) as { request_hash: string; binding_id: string | null; publication: string | null } | undefined;
  }
  outboxPublication(id: string): GroupPublication | undefined {
    const row = this.imported(id);
    if (!row) return;
    if (row.publication) return JSON.parse(row.publication) as GroupPublication;
    // Older ledgers only stored acceptance of the outbox acknowledgement.
    return this.message(id) ? { state: "published" } : { state: "rejected", reason: "member-left" };
  }
  private outboxRecipients(entry: GroupOutboxEntry): readonly string[] {
    return entry.all
      ? this.members(entry.groupId)
          .filter(({ id }) => id !== entry.memberId)
          .map(({ id }) => id)
      : entry.memberIds;
  }
  validateOutbox(entry: GroupOutboxEntry): GroupPublication {
    const author = this.member(entry.memberId);
    if (!author || author.groupId !== entry.groupId || entry.coordinatorId !== this.identity())
      return { state: "rejected", reason: "source-unavailable" };
    if (entry.all && (entry.kind !== "send" || this.group(entry.groupId)?.assistantMemberId !== author.id))
      return { state: "rejected", reason: "source-unavailable" };
    const recipients = this.outboxRecipients(entry);
    if (
      author.departedAt ||
      !recipients.length ||
      new Set(entry.memberIds).size !== entry.memberIds.length ||
      entry.memberIds.some(
        (id) => id === author.id || this.member(id)?.groupId !== entry.groupId || this.member(id)?.departedAt,
      )
    )
      return { state: "rejected", reason: "member-left" };
    const trigger = this.message(entry.context.triggerMessageId);
    if (
      !trigger ||
      trigger.groupId !== entry.groupId ||
      (entry.kind === "dispatch" && (entry.context.purpose !== "router" || trigger.author !== "user"))
    )
      return { state: "rejected", reason: "source-unavailable" };
    if (entry.summarize) {
      const source = this.deliveryForExecution(entry.executionId);
      const origin = source && this.memberForDelivery(source);
      if (
        entry.kind !== "dispatch" ||
        !source ||
        !origin ||
        source.memberId !== entry.memberId ||
        source.groupId !== entry.groupId ||
        origin.remote?.bindingId !== entry.bindingId
      )
        return { state: "rejected", reason: "source-unavailable" };
    }
    const quoted = entry.quoteMessageId && this.message(entry.quoteMessageId);
    if (
      entry.quoteMessageId &&
      (!quoted || quoted.groupId !== entry.groupId || !entry.context.readableMessageIds?.includes(entry.quoteMessageId))
    )
      return { state: "rejected", reason: "quote-unavailable" };
    const message = { ...this.outboxMessage(entry, recipients), sequence: Number.MAX_SAFE_INTEGER };
    if (recipients.some((memberId) => !groupTurnFits(message, memberId)))
      return { state: "rejected", reason: "too-large" };
    return { state: "published" };
  }
  private outboxMessage(entry: GroupOutboxEntry, recipients: readonly string[]): Omit<GroupMessage, "sequence"> {
    const author = this.member(entry.memberId)!;
    const trigger = this.message(entry.context.triggerMessageId)!;
    const quoted = entry.quoteMessageId && this.message(entry.quoteMessageId);
    return {
      id: entry.id,
      groupId: entry.groupId,
      author: "member",
      memberId: author.id,
      authorName: this.memberName(author),
      causeMessageId: trigger.id,
      text:
        entry.kind === "dispatch"
          ? JSON.stringify({ type: "assistant-dispatch", sourceMessageId: trigger.id, text: trigger.text })
          : (entry.text ?? ""),
      ...(quoted
        ? { quote: plainGroupMessage(quoted) }
        : entry.kind === "dispatch" && trigger.quote
          ? { quote: trigger.quote }
          : {}),
      mentions: [...recipients],
      ...(entry.all ? { mentionAll: true } : {}),
      createdAt: entry.createdAt,
    };
  }
  importOutbox(entry: GroupOutboxEntry): boolean {
    return this.atomic(() => {
      const old = this.imported(entry.id);
      if (old) {
        if (old.request_hash !== entry.requestHash || (old.binding_id && old.binding_id !== entry.bindingId))
          throw new Error("Group outbox identity changed");
        if (!old.binding_id && entry.bindingId)
          this.db
            .prepare("UPDATE runtime_group_outbox_imports SET binding_id=? WHERE id=?")
            .run(entry.bindingId, entry.id);
        return false;
      }
      const publication = this.validateOutbox(entry);
      if (publication.state === "published") {
        const recipients = this.outboxRecipients(entry);
        const deliveries = recipients.map((memberId) => ({
          id: randomUUID(),
          groupId: entry.groupId,
          memberId,
          triggerMessageId: entry.id,
          executionId: randomUUID(),
          state: "pending" as const,
          source: entry.kind === "dispatch" ? ("assistant-dispatch" as const) : ("agent-mention" as const),
          purpose: "reply" as const,
        }));
        this.post(this.outboxMessage(entry, recipients), deliveries);
        if (entry.summarize) {
          const source = this.deliveryForExecution(entry.executionId);
          const origin = source && this.memberForDelivery(source);
          if (!origin) throw new Error("Group summary origin changed after validation");
          const summary: GroupSummary = {
            dispatchMessageId: entry.id,
            groupId: entry.groupId,
            memberId: entry.memberId,
            conversationId: origin.conversationId,
            directDeliveryIds: deliveries.map(({ id }) => id),
            state: "waiting",
          };
          this.db
            .prepare("INSERT INTO runtime_group_summaries(dispatch_id,group_id,state,payload) VALUES(?,?,?,?)")
            .run(entry.id, entry.groupId, summary.state, JSON.stringify(summary));
        }
      }
      this.db
        .prepare(
          "INSERT INTO runtime_group_outbox_imports(id,group_id,member_id,request_hash,acked,binding_id,publication) VALUES(?,?,?,?,0,?,?)",
        )
        .run(
          entry.id,
          entry.groupId,
          entry.memberId,
          entry.requestHash,
          entry.bindingId ?? null,
          JSON.stringify(publication),
        );
      return publication.state === "published";
    });
  }
  acknowledgeImport(id: string) {
    this.db.prepare("UPDATE runtime_group_outbox_imports SET acked=1 WHERE id=?").run(id);
  }
  pendingImportAcks(memberId: string, bindingId: string) {
    return this.db
      .prepare(
        "SELECT id,request_hash AS requestHash FROM runtime_group_outbox_imports WHERE member_id=? AND binding_id=? AND acked=0 ORDER BY rowid LIMIT 20",
      )
      .all(memberId, bindingId) as { id: string; requestHash: string }[];
  }
  workerBinding(id: string) {
    return this.all<GroupWorkerBinding>("SELECT payload FROM runtime_group_worker_bindings WHERE id=?", id)[0];
  }
  workerConversation(id: string) {
    return this.all<GroupWorkerBinding>(
      "SELECT payload FROM runtime_group_worker_bindings WHERE conversation_id=?",
      id,
    )[0];
  }
  createWorkerBinding(binding: GroupWorkerBinding) {
    this.db
      .prepare("INSERT INTO runtime_group_worker_bindings(id,conversation_id,payload) VALUES(?,?,?)")
      .run(binding.id, binding.conversationId, JSON.stringify(binding));
  }
  workerDelivery(id: string) {
    return this.all<GroupWorkerDelivery>("SELECT payload FROM runtime_group_worker_deliveries WHERE id=?", id)[0];
  }
  createWorkerDelivery(receipt: GroupWorkerDelivery) {
    this.db
      .prepare("INSERT INTO runtime_group_worker_deliveries(id,binding_id,execution_id,payload) VALUES(?,?,?,?)")
      .run(receipt.id, receipt.bindingId, receipt.executionId, JSON.stringify(receipt));
  }
  complete(delivery: GroupDelivery, reply: Omit<GroupMessage, "sequence">) {
    this.atomic(() => {
      const current = this.delivery(delivery.id);
      if (!current || current.state === "completed") return;
      const member = this.memberForDelivery(delivery);
      if (!member || delivery.throughSequence === undefined) throw new Error("Group completion boundary missing");
      const currentName = this.member(member.id);
      this.post(
        {
          ...reply,
          authorName: currentName && this.memberName(currentName),
          authorCwd:
            member.cwd ??
            member.remote?.cwd ??
            this.all<{ cwd: string }>("SELECT payload FROM runtime_conversations WHERE id=?", member.conversationId)[0]
              ?.cwd,
        },
        [],
      );
      this.saveMember({ ...member, completedThrough: Math.max(member.completedThrough, delivery.throughSequence) });
      this.save({ ...delivery, state: "completed" });
    });
  }
}

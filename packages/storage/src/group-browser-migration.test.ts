import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { SqliteDatabase } from "./sqlite.js";
import { RuntimeStorage } from "./runtime.js";
function oldFixture() {
  const dir = mkdtempSync(join(tmpdir(), "cwb-group-key-migration-")),
    file = join(dir, "runtime.sqlite");
  const store = new RuntimeStorage(file);
  for (const id of ["a", "b"]) {
    store.createAgent({ id, engine: "codex" });
    store.createConversation({ id: `c-${id}`, agentId: id, cwd: "/tmp" });
  }
  store.bindNativeThread("c-a", "native-id");
  store.groups.create({ id: "g", name: "g", revision: 1, paused: false, mode: "assistant", assistantMemberId: "m" }, [
    { id: "m", agentId: "a", conversationId: "c-a", groupId: "g", completedThrough: 0 },
    { id: "other", agentId: "b", conversationId: "c-b", groupId: "g", completedThrough: 0 },
  ]);
  const delivery = {
    id: "z-first",
    groupId: "g",
    memberId: "m",
    triggerMessageId: "human-1",
    executionId: "e1",
    state: "pending" as const,
    source: "assistant-router" as const,
    purpose: "router" as const,
    input: "input",
    throughSequence: 1,
  };
  store.groups.post({ id: "human-1", groupId: "g", author: "user", text: "human", mentions: [], createdAt: "now" }, [
    delivery,
  ]);
  store.groups.admit(delivery, () =>
    store.createExecution({
      id: "e1",
      agentId: "a",
      conversationId: "c-a",
      input: "input",
      status: "completed",
      attempts: 1,
    }),
  );
  store.groups.complete(store.groups.delivery(delivery.id)!, {
    id: "reply",
    groupId: "g",
    author: "member",
    memberId: "m",
    deliveryId: delivery.id,
    text: "reply",
    mentions: [],
    createdAt: "now",
  });
  store.groups.post({ id: "human-2", groupId: "g", author: "user", text: "later", mentions: ["m"], createdAt: "now" }, [
    { id: "a-second", groupId: "g", memberId: "m", triggerMessageId: "human-2", executionId: "e2", state: "pending" },
  ]);
  store.groups.createOutbox({
    id: "dispatch",
    dataId: store.groups.identity(),
    coordinatorId: store.groups.identity(),
    groupId: "g",
    memberId: "m",
    executionId: "e1",
    attempt: 1,
    requestId: "decision",
    context: {
      coordinatorId: store.groups.identity(),
      groupId: "g",
      memberId: "m",
      triggerMessageId: "human-1",
      sourceEpochId: store.groups.group("g")!.rounds!.epochId,
      purpose: "router",
      roster: [
        { id: "m", name: "a" },
        { id: "other", name: "b" },
      ],
    },
    kind: "dispatch",
    memberIds: ["other"],
    requestHash: "hash",
    acknowledged: false,
    createdAt: "now",
  });
  const before = {
    deliveries: store.groups.deliveries("g"),
    slot: store.groups.roundSlot("z-first"),
    identity: store.groups.identity(),
    group: store.groups.group("g"),
    messages: store.groups.messages("g"),
  };
  store.close();
  const raw = new SqliteDatabase(file);
  raw.db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE deliveries_old(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES runtime_groups(id),member_id TEXT NOT NULL REFERENCES runtime_group_members(id),trigger_message_id TEXT NOT NULL REFERENCES runtime_group_messages(id),execution_id TEXT NOT NULL UNIQUE,state TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(member_id,trigger_message_id));
    INSERT INTO deliveries_old SELECT id,group_id,member_id,trigger_message_id,execution_id,state,payload FROM runtime_group_deliveries ORDER BY rowid;
    CREATE TABLE slots_old(delivery_id TEXT PRIMARY KEY REFERENCES deliveries_old(id),group_id TEXT NOT NULL REFERENCES runtime_groups(id),epoch_id TEXT NOT NULL,state TEXT NOT NULL);
    INSERT INTO slots_old SELECT * FROM runtime_group_round_slots ORDER BY rowid;
    DROP TABLE runtime_group_round_slots; DROP TABLE runtime_group_deliveries;
    ALTER TABLE deliveries_old RENAME TO runtime_group_deliveries; ALTER TABLE slots_old RENAME TO runtime_group_round_slots;
    CREATE INDEX runtime_group_delivery_state ON runtime_group_deliveries(group_id,state);
    CREATE UNIQUE INDEX runtime_group_member_active ON runtime_group_deliveries(member_id) WHERE state IN ('dispatching','active','unknown');
    DROP TABLE runtime_group_dispatch_decisions;
    COMMIT;`);
  raw.close();
  return { dir, file, before };
}
describe("group browser admission schema migration", () => {
  it("preserves old IDs/FIFO/round slots/native identity and backfills the original dispatch decision", () => {
    const f = oldFixture();
    let store: RuntimeStorage | undefined;
    try {
      store = new RuntimeStorage(f.file);
      expect(store.groups.deliveries("g")).toEqual(f.before.deliveries);
      expect(store.groups.roundSlot("z-first")).toEqual(f.before.slot);
      expect(store.groups.identity()).toBe(f.before.identity);
      expect(store.groups.group("g")).toEqual(f.before.group);
      expect(store.groups.messages("g")).toEqual(f.before.messages);
      expect(store.nativeThreadId("c-a")).toBe("native-id");
      expect(store.groups.dispatchForExecution("e1")?.requestId).toBe("decision");
      const raw = new SqliteDatabase(f.file);
      try {
        expect(raw.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
        expect(
          (raw.db.prepare("SELECT id FROM runtime_group_deliveries ORDER BY rowid").all() as { id: string }[]).map(
            (row) => row.id,
          ),
        ).toEqual(["z-first", "a-second"]);
        expect(
          raw.db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type='index' AND name IN ('runtime_group_delivery_state','runtime_group_member_active')",
            )
            .all(),
        ).toHaveLength(2);
        expect(() =>
          raw.db
            .prepare(
              "INSERT INTO runtime_group_deliveries SELECT 'duplicate',group_id,member_id,trigger_message_id,'other-exec',state,payload,admission_key FROM runtime_group_deliveries WHERE id='a-second'",
            )
            .run(),
        ).toThrow();
      } finally {
        raw.close();
      }
    } finally {
      store?.close();
      rmSync(f.dir, { recursive: true, force: true });
    }
  });
  it("rolls back failed migration without dropping old slots/order and closes the failed connection", () => {
    const f = oldFixture();
    const raw = new SqliteDatabase(f.file);
    raw.db.exec("PRAGMA foreign_keys=OFF");
    raw.db.prepare("INSERT INTO runtime_group_round_slots VALUES('orphan','g','epoch','reserved')").run();
    raw.close();
    const close = vi.spyOn(SqliteDatabase.prototype, "close");
    try {
      expect(() => new RuntimeStorage(f.file)).toThrow();
      expect(close).toHaveBeenCalled();
      const check = new SqliteDatabase(f.file);
      try {
        expect(
          (check.db.prepare("PRAGMA table_info(runtime_group_deliveries)").all() as { name: string }[]).some(
            (column) => column.name === "admission_key",
          ),
        ).toBe(false);
        expect(check.db.prepare("SELECT delivery_id FROM runtime_group_round_slots ORDER BY rowid").all()).toEqual([
          { delivery_id: "z-first" },
          { delivery_id: "orphan" },
        ]);
        check.db.prepare("DELETE FROM runtime_group_round_slots WHERE delivery_id='orphan'").run();
      } finally {
        check.close();
      }
      const repaired = new RuntimeStorage(f.file);
      repaired.close();
    } finally {
      close.mockRestore();
      rmSync(f.dir, { recursive: true, force: true });
    }
  });
});

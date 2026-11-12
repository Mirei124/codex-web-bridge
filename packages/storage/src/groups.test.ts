import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Storage } from "./index.js";
import { RuntimeStorage } from "./runtime.js";

function setup() {
  const store = new RuntimeStorage(":memory:");
  store.createAgent({ id: "a", engine: "codex" });
  return store;
}
describe("atomic group ledger", () => {
  it("rolls back all member conversations and events if group creation fails", () => {
    const store = setup();
    try {
      const sequence = store.latestSequence();
      expect(() =>
        store.groups.atomic(() => {
          store.createConversation({ id: "c", agentId: "a", cwd: "/tmp" });
          store.groups.create({ id: "g", name: "group", paused: false, revision: 1, mode: "mentions" }, [
            { id: "m", groupId: "g", agentId: "a", conversationId: "c", completedThrough: 0 },
            { id: "m2", groupId: "g", agentId: "a", conversationId: "c", completedThrough: 0 },
          ]);
        }),
      ).toThrow();
      expect(store.groups.groups()).toEqual([]);
      expect(store.conversations()).toEqual([]);
      expect(store.latestSequence()).toBe(sequence);
      store.createConversation({ id: "c", agentId: "a", cwd: "/tmp" });
      expect(store.conversations()).toHaveLength(1);
    } finally {
      store.close();
    }
  });
  it("rolls back nested execution admission and permits a later valid transaction", () => {
    const store = setup();
    try {
      store.createConversation({ id: "c", agentId: "a", cwd: "/tmp" });
      store.groups.create({ id: "g", name: "group", paused: false, revision: 1, mode: "mentions" }, [
        { id: "m", groupId: "g", agentId: "a", conversationId: "c", completedThrough: 0 },
      ]);
      const delivery = {
        id: "d",
        groupId: "g",
        memberId: "m",
        triggerMessageId: "msg",
        executionId: "e",
        state: "pending" as const,
      };
      store.groups.post({ id: "msg", groupId: "g", author: "user", text: "hi", mentions: ["m"], createdAt: "now" }, [
        delivery,
      ]);
      const seq = store.latestSequence();
      expect(() =>
        store.groups.admit(delivery, () => {
          store.createExecution({
            id: "e",
            conversationId: "c",
            agentId: "a",
            input: "hi",
            attempts: 0,
            status: "queued",
          });
          throw new Error("write failure");
        }),
      ).toThrow("write failure");
      expect(store.execution("e")).toBeUndefined();
      expect(store.groups.delivery("d")?.state).toBe("pending");
      expect(store.latestSequence()).toBe(seq);
      expect(
        store.groups.admit(delivery, () =>
          store.createExecution({
            id: "e",
            conversationId: "c",
            agentId: "a",
            input: "hi",
            attempts: 0,
            status: "queued",
          }),
        ),
      ).toBe(true);
      expect(store.groups.delivery("d")?.state).toBe("active");
    } finally {
      store.close();
    }
  });
  it("scopes remote Agent and conversation identities to their device without local FK placeholders", () => {
    const dir = mkdtempSync(join(tmpdir(), "cwb-group-schema-")),
      path = join(dir, "runtime.sqlite"),
      store = new RuntimeStorage(path);
    try {
      store.createAgent({ id: "a", engine: "codex" });
      store.createConversation({ id: "same-conversation", agentId: "a", cwd: "/tmp" });
      store.groups.create({ id: "g", name: "g", paused: false, revision: 1, mode: "mentions" }, [
        { id: "local", groupId: "g", agentId: "a", conversationId: "same-conversation", completedThrough: 0 },
      ]);
      store.groups.addMember({
        id: "remote",
        groupId: "g",
        agentId: "a",
        conversationId: "same-conversation",
        completedThrough: 0,
        remote: {
          hostId: "host",
          bindingId: "b",
          setupRequestId: "r",
          setupIntentHash: "hash",
          coordinatorId: store.groups.identity(),
          cwd: "/tmp",
          instanceId: "i",
          state: "creating",
        },
      });
      expect(store.groups.members("g")).toHaveLength(2);
      expect(store.agents()).toHaveLength(1);
      expect(store.conversations()).toHaveLength(1);
      const raw = new Storage(path);
      try {
        expect(raw.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      } finally {
        raw.close();
      }
    } finally {
      store.close();
      rmSync(dir, { recursive: true });
    }
  });
  it("migrates the previous local schema while preserving ledger identities, FK integrity and restart dataId", () => {
    const dir = mkdtempSync(join(tmpdir(), "cwb-group-migration-")),
      path = join(dir, "runtime.sqlite");
    let store = new RuntimeStorage(path);
    try {
      store.createAgent({ id: "a", engine: "codex" });
      store.createConversation({ id: "c", agentId: "a", cwd: "/tmp" });
      store.groups.create({ id: "g", name: "g", paused: true, revision: 1, mode: "mentions" }, [
        { id: "m", groupId: "g", agentId: "a", conversationId: "c", completedThrough: 0 },
      ]);
      store.groups.post({ id: "msg", groupId: "g", author: "user", text: "hi", mentions: ["m"], createdAt: "now" }, [
        { id: "d", groupId: "g", memberId: "m", triggerMessageId: "msg", executionId: "e", state: "pending" },
      ]);
      const identity = store.groups.identity();
      store.close();
      const old = new Storage(path);
      old.db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE members_old(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES runtime_groups(id),agent_id TEXT NOT NULL REFERENCES runtime_agents(id),conversation_id TEXT NOT NULL UNIQUE REFERENCES runtime_conversations(id),payload TEXT NOT NULL,UNIQUE(group_id,agent_id));
        INSERT INTO members_old SELECT id,group_id,agent_id,conversation_id,payload FROM runtime_group_members;
        CREATE TABLE deliveries_old(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES runtime_groups(id),member_id TEXT NOT NULL REFERENCES members_old(id),trigger_message_id TEXT NOT NULL REFERENCES runtime_group_messages(id),execution_id TEXT NOT NULL UNIQUE,state TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(member_id,trigger_message_id));
        INSERT INTO deliveries_old SELECT * FROM runtime_group_deliveries;
        DROP TABLE runtime_group_deliveries; DROP TABLE runtime_group_members;
        ALTER TABLE members_old RENAME TO runtime_group_members; ALTER TABLE deliveries_old RENAME TO runtime_group_deliveries;
        COMMIT;
      `);
      old.close();
      store = new RuntimeStorage(path);
      expect(store.groups.identity()).toBe(identity);
      expect(store.groups.member("m")?.conversationId).toBe("c");
      expect(store.groups.delivery("d")?.executionId).toBe("e");
      const raw = new Storage(path);
      try {
        expect(raw.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      } finally {
        raw.close();
      }
    } finally {
      store.close();
      rmSync(dir, { recursive: true });
    }
  });
});

import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteDatabase } from "./sqlite.js";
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
      const raw = new SqliteDatabase(path);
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
      const old = new SqliteDatabase(path);
      old.db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE members_old(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES runtime_groups(id),agent_id TEXT NOT NULL REFERENCES runtime_agents(id),conversation_id TEXT NOT NULL UNIQUE REFERENCES runtime_conversations(id),payload TEXT NOT NULL,UNIQUE(group_id,agent_id));
        INSERT INTO members_old SELECT id,group_id,agent_id,conversation_id,payload FROM runtime_group_members;
        CREATE TABLE deliveries_old(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES runtime_groups(id),member_id TEXT NOT NULL REFERENCES members_old(id),trigger_message_id TEXT NOT NULL REFERENCES runtime_group_messages(id),execution_id TEXT NOT NULL UNIQUE,state TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(member_id,trigger_message_id));
        INSERT INTO deliveries_old SELECT id,group_id,member_id,trigger_message_id,execution_id,state,payload FROM runtime_group_deliveries;
        DROP TABLE runtime_group_deliveries; DROP TABLE runtime_group_members;
        ALTER TABLE members_old RENAME TO runtime_group_members; ALTER TABLE deliveries_old RENAME TO runtime_group_deliveries;
        COMMIT;
      `);
      old.close();
      store = new RuntimeStorage(path);
      expect(store.groups.identity()).toBe(identity);
      expect(store.groups.member("m")?.conversationId).toBe("c");
      expect(store.groups.delivery("d")?.executionId).toBe("e");
      const raw = new SqliteDatabase(path);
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
  it("admits the fiftieth logical reply before pausing and continue grants a new budget", () => {
    const store = setup();
    try {
      store.createConversation({ id: "c", agentId: "a", cwd: "/tmp" });
      store.groups.create({ id: "g", name: "g", paused: false, revision: 1, mode: "mentions" }, [
        { id: "m", groupId: "g", agentId: "a", conversationId: "c", completedThrough: 0 },
      ]);
      let fiftieth!: import("@cwb/runtime-core").GroupDelivery;
      for (let i = 1; i <= 51; i++) {
        const d: import("@cwb/runtime-core").GroupDelivery = {
          id: `d${i}`,
          groupId: "g",
          memberId: "m",
          triggerMessageId: `msg${i}`,
          executionId: `e${i}`,
          state: "pending",
          source: "agent-mention",
        };
        const msg = store.groups.post(
          {
            id: d.triggerMessageId,
            groupId: "g",
            author: "member",
            memberId: "other",
            text: "auto",
            mentions: ["m"],
            createdAt: "now",
          },
          [d],
        );
        const frozen = { ...d, throughSequence: msg.sequence, input: "input" };
        expect(store.groups.admit(frozen, () => {})).toBe(i <= 50);
        if (i <= 50) {
          if (i === 50) {
            fiftieth = frozen;
            expect(store.groups.canSendReserved(d.id)).toBe(true);
          }
          store.groups.complete(frozen, {
            id: `reply${i}`,
            groupId: "g",
            author: "member",
            memberId: "m",
            text: "done",
            mentions: [],
            deliveryId: d.id,
            createdAt: "now",
          });
        }
      }
      expect(store.groups.group("g")).toMatchObject({
        paused: true,
        rounds: { used: 50, limitPaused: true, manualPaused: false },
      });
      expect(store.groups.roundSlot(fiftieth.id)?.state).toBe("committed");
      const epoch = store.groups.group("g")!.rounds!.epochId;
      const resumed = store.groups.continue("g", 1);
      expect(resumed.rounds?.used).toBe(0);
      expect(resumed.rounds?.epochId).not.toBe(epoch);
      expect(resumed.paused).toBe(false);
      const next = store.groups.delivery("d51")!;
      expect(store.groups.admit(next, () => {})).toBe(true);
      expect(store.groups.group("g")?.rounds?.used).toBe(1);
    } finally {
      store.close();
    }
  });
  it("does not let a late unsent reservation roll back a new human epoch or clear manual pause", () => {
    const store = setup();
    try {
      store.groups.create({ id: "g", name: "g", paused: false, revision: 1, mode: "mentions" }, []);
      store.groups.addMember({
        id: "m",
        groupId: "g",
        agentId: "remote-a",
        conversationId: "remote-c",
        completedThrough: 0,
        remote: {
          hostId: "host",
          bindingId: "b",
          setupRequestId: "r",
          setupIntentHash: "hash",
          coordinatorId: store.groups.identity(),
          cwd: "/tmp",
          instanceId: "i",
          state: "ready",
        },
      });
      const d: import("@cwb/runtime-core").GroupDelivery = {
        id: "d",
        groupId: "g",
        memberId: "m",
        triggerMessageId: "auto",
        executionId: "e",
        state: "pending",
        source: "agent-mention",
      };
      store.groups.post(
        {
          id: "auto",
          groupId: "g",
          author: "member",
          memberId: "other",
          text: "auto",
          mentions: ["m"],
          createdAt: "now",
        },
        [d],
      );
      store.groups.admit(d, () => {});
      expect(store.groups.group("g")?.rounds?.used).toBe(1);
      store.groups.pause("g", 1, true);
      store.groups.post(
        { id: "human", groupId: "g", author: "user", text: "new topic", mentions: [], createdAt: "now" },
        [],
        true,
      );
      const epoch = store.groups.group("g")!.rounds!.epochId;
      store.groups.releaseRound("d");
      expect(store.groups.group("g")).toMatchObject({
        paused: true,
        rounds: { epochId: epoch, used: 0, manualPaused: true, limitPaused: false },
      });
    } finally {
      store.close();
    }
  });
});

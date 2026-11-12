import { describe, expect, it } from "vitest";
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
});

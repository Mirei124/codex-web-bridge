import { describe, expect, it } from "vitest";
import { RuntimeStorage } from "./runtime.js";

describe("namespaced runtime storage", () => {
  it("recovers unresolved steering as unknown without replaying or changing accepted records", () => {
    const store = new RuntimeStorage(":memory:");
    try {
      store.createAgent({ id: "a", engine: "codex" });
      store.createConversation({ id: "c", agentId: "a", cwd: "/tmp" });
      store.createExecution({
        id: "e",
        conversationId: "c",
        agentId: "a",
        input: "original",
        status: "completed",
        attempts: 1,
      });
      const input = {
        id: "s",
        conversationId: "c",
        executionId: "e",
        attempt: 1,
        nativeThreadId: "n",
        nativeTurnId: "t",
        input: "append",
        state: "sending" as const,
      };
      store.createSteering(input);
      store.createSteering({ ...input, id: "accepted", state: "accepted" });
      const events = store.recover();
      expect(store.steering().map((item) => item.state)).toEqual(["unknown", "accepted"]);
      expect(events[0]?.event.type).toBe("steering.updated");
      expect(store.recover()).toEqual([]);
    } finally {
      store.close();
    }
  });
  it("does not append an event when a failed insert rolls back", () => {
    const store = new RuntimeStorage(":memory:");
    try {
      store.createAgent({ id: "a", engine: "codex" });
      const cursor = store.latestSequence();
      expect(() => store.createConversation({ id: "bad", agentId: "missing", cwd: "/tmp" })).toThrow();
      expect(store.conversations()).toEqual([]);
      expect(store.eventsAfter(cursor)).toEqual([]);
      store.createConversation({ id: "good", agentId: "a", cwd: "/tmp" });
      expect(store.conversations()).toHaveLength(1);
    } finally {
      store.close();
    }
  });
});

it("reuses resolved RPC IDs only for a later attempt and fences late old resolutions", () => {
  const store = new RuntimeStorage(":memory:");
  try {
    store.createAgent({ id: "a", engine: "codex" });
    store.createConversation({ id: "c", agentId: "a", cwd: "/tmp" });
    store.createExecution({ id: "e", conversationId: "c", agentId: "a", input: "go", status: "running", attempts: 1 });
    const pending = {
      executionId: "e",
      conversationId: "c",
      requestId: 77,
      method: "approval",
      params: {},
      attempt: 1,
      nativeTurnId: "first",
    };
    store.savePending(pending);
    expect(() => store.savePending({ ...pending, attempt: 2, nativeTurnId: "second" })).toThrow("unresolved");
    store.resolvePending("e", 77, { attempt: 1, nativeTurnId: "first" });
    store.savePending({ ...pending, attempt: 2, nativeTurnId: "second" });
    expect(store.resolvePending("e", 77, { attempt: 1, nativeTurnId: "first" })).toBeUndefined();
    expect(store.pending()[0]).toMatchObject({ state: "pending", attempt: 2, nativeTurnId: "second" });
    store.transitionPending("e", 77, ["pending"], "responding");
    store.transitionPending("e", 77, ["responding"], "submitted");
    store.recover();
    expect(store.pending()[0]?.state).toBe("unknown");
  } finally {
    store.close();
  }
});

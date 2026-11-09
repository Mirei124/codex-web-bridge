import { describe, expect, it } from "vitest";
import { RuntimeStorage } from "./runtime.js";

describe("namespaced runtime storage", () => {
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

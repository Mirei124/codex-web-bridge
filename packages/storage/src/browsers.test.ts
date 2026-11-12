import { describe, expect, it } from "vitest";
import { RuntimeStorage } from "./runtime.js";
import type { BrowserOperation, BrowserState } from "@cwb/runtime-core";
describe("browser durable ledger", () => {
  it("rolls back the state and intent together when the execution foreign key fails", () => {
    const store = new RuntimeStorage(":memory:");
    try {
      store.createAgent({ id: "a", engine: "codex" });
      const state: BrowserState = { agentId: "a", revision: 1, phase: "claiming" };
      const operation: BrowserOperation = {
        expectedRevision: 0,
        state: "pending",
        request: {
          id: "request",
          kind: "grant",
          agentId: "a",
          hostInstanceId: "host",
          runtimeInstanceId: "runtime",
          owner: { leaseId: "l", executionId: "missing", conversationId: "c", attempt: 1 },
        },
      };
      expect(() => store.browsers.save(state, 0, operation)).toThrow();
      expect(store.browsers.states()).toEqual([]);
      expect(store.browsers.operation("request")).toBeUndefined();
      const sequence = store.latestSequence();
      expect(store.browsers.state("a")).toBeUndefined();
      expect(store.latestSequence()).toBe(sequence);
      store.browsers.save({ ...state, phase: "idle" }, 0);
      expect(() => store.browsers.save({ ...state, revision: 2 }, 0)).toThrow();
      expect(store.browsers.state("a")?.phase).toBe("idle");
    } finally {
      store.close();
    }
  });
});

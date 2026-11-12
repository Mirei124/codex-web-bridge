import { describe, expect, it } from "vitest";
import { RuntimeStorage } from "./runtime.js";
import type { BrowserOperation, BrowserState, BrowserContinuation } from "@cwb/runtime-core";
describe("browser durable ledger", () => {
  it("rolls back finish aliases and cancellation markers together and enforces one intent per takeover", () => {
    const store = new RuntimeStorage(":memory:");
    try {
      store.createAgent({ id: "a", engine: "codex" });
      store.createConversation({ id: "c", agentId: "a", cwd: "/tmp" });
      store.createExecution({
        id: "source",
        agentId: "a",
        conversationId: "c",
        input: "task",
        status: "running",
        attempts: 1,
      });
      const intent: BrowserContinuation = {
        id: "intent",
        takeoverId: "take",
        agentId: "a",
        executionId: "continuation",
        owner: { leaseId: "lease", executionId: "source", conversationId: "c", attempt: 1 },
        createdAt: "now",
        state: "await-host",
      };
      const alias = { id: "finish", intentId: "intent", takeoverId: "take", agentId: "a", expectedRevision: 4 };
      expect(() =>
        store.browsers.atomic(() => {
          store.browsers.createContinuation(intent);
          store.browsers.aliasFinish(alias);
          store.browsers.cancel("source", 1);
          store.browsers.cancel("nonexistent", 1);
        }),
      ).toThrow();
      expect(store.browsers.continuations()).toEqual([]);
      expect(store.browsers.finishRequest("finish")).toBeUndefined();
      expect(store.browsers.cancelled("source")).toBe(false);
      store.browsers.atomic(() => {
        store.browsers.createContinuation(intent);
        store.browsers.aliasFinish(alias);
      });
      expect(() =>
        store.browsers.createContinuation({ ...intent, id: "new-id", executionId: "new-execution" }),
      ).toThrow();
      expect(store.browsers.forTakeover("take")?.id).toBe("intent");
      store.browsers.cancel("source", 2);
      expect(store.browsers.cancelled("source", 1)).toBe(false);
      expect(store.browsers.cancelled("source")).toBe(true);
    } finally {
      store.close();
    }
  });
  it("preserves the system origin through start, output, turn binding and restart projection events", () => {
    const store = new RuntimeStorage(":memory:");
    try {
      store.createAgent({ id: "a", engine: "codex" });
      store.createConversation({ id: "c", agentId: "a", cwd: "/tmp" });
      const origin = {
        kind: "browser-continuation" as const,
        intentId: "intent",
        takeoverId: "take",
        sourceExecutionId: "source",
        sourceAttempt: 1,
      };
      store.createExecution({
        id: "continued",
        agentId: "a",
        conversationId: "c",
        input: "notice",
        status: "queued",
        attempts: 0,
        origin,
      });
      store.saveExecution({ ...store.execution("continued")!, status: "running", attempts: 1 });
      store.appendOutput("continued", "answer");
      store.bindNativeTurn("continued", "turn");
      store.recover();
      expect(store.execution("continued")).toMatchObject({
        status: "unknown",
        attempts: 1,
        output: "answer",
        nativeTurnId: "turn",
        origin,
      });
      const projected = store
        .eventsAfter()
        .filter((event) => event.event.type === "execution.stored" && event.event.execution.id === "continued");
      expect(projected.length).toBeGreaterThanOrEqual(3);
      for (const event of projected)
        if (event.event.type === "execution.stored") expect(event.event.execution.origin).toEqual(origin);
    } finally {
      store.close();
    }
  });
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

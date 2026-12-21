import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RuntimeStorage } from "./runtime.js";
import type { SaveConversationExecutionPreferences } from "@cwb/runtime-core";
afterEach(() => vi.restoreAllMocks());
const intent: SaveConversationExecutionPreferences = {
  id: "save",
  conversationId: "c",
  expectedRevision: 0,
  model: "custom/model",
  reasoningEffort: "engine-default",
};
function initialize(path = ":memory:") {
  const store = new RuntimeStorage(path);
  store.createAgent({ id: "a", engine: "codex" });
  store.createConversation({ id: "c", agentId: "a", cwd: "/original" });
  return store;
}
it("atomically CAS saves a complete pair and keeps historical proof after later changes and replay", () => {
  const store = initialize();
  try {
    expect(store.executionPreferences.receipt("save")).toBeUndefined();
    const first = store.executionPreferences.apply(intent);
    expect(first.receipt.applied).toEqual({ revision: 1, model: "custom/model", reasoningEffort: "engine-default" });
    expect(first.event?.event.type).toBe("conversation.updated");
    store.executionPreferences.apply({
      ...intent,
      id: "later",
      expectedRevision: 1,
      model: null,
      reasoningEffort: "low",
    });
    const current = store.conversations()[0];
    store.updateConversation({ ...current, cwd: "/changed" });
    const cursor = store.latestSequence();
    expect(store.executionPreferences.apply({ ...intent })).toEqual({ receipt: first.receipt });
    expect(store.executionPreferences.receipt("save")).toEqual(first.receipt);
    expect(store.conversations()[0]).toMatchObject({
      cwd: "/changed",
      executionPreferences: { revision: 2, model: null, reasoningEffort: "low" },
    });
    expect(store.eventsAfter(cursor)).toEqual([]);
    expect(() => store.executionPreferences.apply({ ...intent, model: "changed" })).toThrow(/身份/);
    expect(() => store.executionPreferences.apply({ ...intent, id: "stale" })).toThrow(/版本/);
    expect(store.executionPreferences.receipt("stale")).toBeUndefined();
  } finally {
    store.close();
  }
});
it("rolls conversation/options/event back if the transaction fails before receipt publication", () => {
  const store = initialize();
  try {
    const update = store.updateConversation.bind(store),
      cursor = store.latestSequence();
    vi.spyOn(store, "updateConversation").mockImplementation((value) => {
      update(value);
      throw Error("durable write failed");
    });
    expect(() => store.executionPreferences.apply(intent)).toThrow("durable write failed");
    expect(store.conversations()[0].executionPreferences).toBeUndefined();
    expect(store.executionPreferences.receipt(intent.id)).toBeUndefined();
    expect(store.eventsAfter(cursor)).toEqual([]);
  } finally {
    store.close();
  }
});
it("persists original receipt and current revision across reopening without creating executions", () => {
  const directory = mkdtempSync(join(tmpdir(), "cwb-preferences-ledger-")),
    path = join(directory, "runtime.sqlite");
  let store = initialize(path);
  try {
    store.executionPreferences.apply(intent);
    const agent = store.executionPreferences.applyAgent({
      id: "agent-persist",
      agentId: "a",
      expectedRevision: 0,
      model: "persisted-agent",
      reasoningEffort: null,
    }).receipt;
    store.close();
    store = new RuntimeStorage(path);
    expect(store.executionPreferences.receipt(intent.id)?.intent).toEqual(intent);
    expect(store.conversations()[0].executionPreferences?.revision).toBe(2);
    expect(store.agents()[0].executionPreferences).toEqual(agent.applied);
    expect(store.executionPreferences.receipt("agent-persist")).toEqual(agent);
    expect(store.executions()).toEqual([]);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
it("atomically applies Agent defaults and resets all owned conversation overrides, preserving old receipts", () => {
  const store = initialize();
  try {
    store.createAgent({ id: "other", engine: "codex" });
    store.createConversation({ id: "other-chat", agentId: "other", cwd: "/other" });
    store.createConversation({
      id: "group-chat",
      agentId: "a",
      cwd: "/group",
      purpose: { kind: "group-member", groupId: "g", memberId: "m" },
    });
    const before = store.executionPreferences.apply(intent).receipt;
    const change = { id: "agent-save", agentId: "a", expectedRevision: 0, model: "new-model", reasoningEffort: "high" };
    const result = store.executionPreferences.applyAgent(change);
    expect(result.events).toHaveLength(3);
    expect(store.agents().find((a) => a.id === "a")?.executionPreferences).toEqual(result.receipt.applied);
    expect(store.conversations().find((c) => c.id === "c")?.executionPreferences).toEqual({
      revision: 2,
      model: null,
      reasoningEffort: null,
    });
    expect(store.conversations().find((c) => c.id === "group-chat")?.executionPreferences).toEqual({
      revision: 1,
      model: null,
      reasoningEffort: null,
    });
    expect(store.conversations().find((c) => c.id === "other-chat")?.executionPreferences).toBeUndefined();
    expect(store.executionPreferences.receipt(intent.id)).toEqual(before);
    expect(store.executionPreferences.applyAgent(change)).toEqual({ receipt: result.receipt, events: [] });
    expect(() => store.executionPreferences.apply({ ...intent, id: change.id })).toThrow(/身份/);
    expect(() => store.executionPreferences.applyAgent({ ...change, id: intent.id })).toThrow(/身份/);
    expect(() => store.executionPreferences.apply({ ...intent, id: "stale", expectedRevision: 1 })).toThrow(/版本/);
    expect(() => store.executionPreferences.applyAgent({ ...change, id: "stale-agent" })).toThrow(/版本/);
    store.updateAgentProfile({ ...store.agents()[0], name: "Renamed" });
    store.setAgentArchived("a", true);
    expect(store.agents()[0].executionPreferences).toEqual(result.receipt.applied);
  } finally {
    store.close();
  }
});
it("rolls the Agent and all chats back when a later conversation write fails", () => {
  const store = initialize();
  try {
    store.createConversation({ id: "second", agentId: "a", cwd: "/second" });
    const cursor = store.latestSequence();
    const update = store.updateConversation.bind(store);
    vi.spyOn(store, "updateConversation").mockImplementation((conversation) => {
      if (conversation.id === "second") throw Error("second write failed");
      return update(conversation);
    });
    expect(() =>
      store.executionPreferences.applyAgent({
        id: "failed",
        agentId: "a",
        expectedRevision: 0,
        model: "new",
        reasoningEffort: null,
      }),
    ).toThrow("second write failed");
    expect(store.agents()[0].executionPreferences).toBeUndefined();
    expect(store.conversations().every((c) => c.executionPreferences === undefined)).toBe(true);
    expect(store.executionPreferences.receipt("failed")).toBeUndefined();
    expect(store.eventsAfter(cursor)).toEqual([]);
  } finally {
    store.close();
  }
});

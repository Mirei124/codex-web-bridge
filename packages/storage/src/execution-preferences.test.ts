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
    store.close();
    store = new RuntimeStorage(path);
    expect(store.executionPreferences.receipt(intent.id)?.intent).toEqual(intent);
    expect(store.conversations()[0].executionPreferences?.revision).toBe(1);
    expect(store.executions()).toEqual([]);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

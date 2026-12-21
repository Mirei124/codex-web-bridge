import { expect, it, vi } from "vitest";
import {
  inheritedExecutionPreferences,
  type SaveExecutionPreferences,
  type ExecutionPreferencesReceipt,
  type ConversationExecutionPreferences,
} from "@cwb/runtime-core";
import { ExecutionPreferencesClient, ExecutionPreferencesRegistry, type ExecutionPreferencesBridge } from "./client";
import { deferred } from "../../test-bridge";
const origin = { kind: "primary" as const, instanceId: "A", label: "Primary A" };
const accepted = (intent: SaveExecutionPreferences): ExecutionPreferencesReceipt => ({
  state: "accepted",
  intent: { ...intent },
  applied: { revision: intent.expectedRevision + 1, model: intent.model, reasoningEffort: intent.reasoningEffort },
});
function fixture() {
  const bridge = {
    read: vi.fn<ExecutionPreferencesBridge["read"]>(async () => inheritedExecutionPreferences()),
    save: vi.fn<ExecutionPreferencesBridge["save"]>(async (input) => accepted(input)),
    receipt: vi.fn<ExecutionPreferencesBridge["receipt"]>(async () => ({ state: "not_found" })),
  };
  const client = new ExecutionPreferencesClient(origin, bridge);
  client.connect(true, 1);
  client.begin("c", "codex", inheritedExecutionPreferences());
  return { client, bridge };
}
it("preserves edited candidates on late current reads and only rebases an explicit conflict retry", async () => {
  const { client, bridge } = fixture(),
    read = deferred<ConversationExecutionPreferences>();
  bridge.read.mockReturnValue(read.promise);
  const loading = client.refresh("c");
  client.change("c", { model: "custom/provider/model", reasoningEffort: "minimal" });
  read.resolve({ revision: 2, model: "other-client", reasoningEffort: "low" });
  await loading;
  expect(client.getState().drafts.get("c")).toMatchObject({
    candidate: { model: "custom/provider/model", reasoningEffort: "minimal" },
    baseRevision: 0,
    current: { revision: 2 },
    status: "conflict",
  });
  await client.apply("c");
  expect(bridge.save).not.toHaveBeenCalled();
  await client.apply("c", true);
  expect(bridge.save).toHaveBeenCalledWith(
    expect.objectContaining({
      conversationId: "c",
      expectedRevision: 2,
      model: "custom/provider/model",
      reasoningEffort: "minimal",
    }),
  );
  expect(client.getState().drafts.get("c")).toMatchObject({
    status: "applied",
    current: { revision: 3 },
    pending: undefined,
  });
});
it("keeps write-after-disconnect unknown even when a late guard says 409, not_found/current reads never unlock proof", async () => {
  const { client, bridge } = fixture();
  let reject!: (error: unknown) => void;
  bridge.save.mockImplementation(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  client.change("c", { model: "custom/model", reasoningEffort: "high" });
  const saving = client.apply("c");
  const intent = client.getState().drafts.get("c")!.pending!;
  client.connect(false, 2);
  client.connect(true, 3);
  reject(Object.assign(Error("stale guard"), { statusCode: 409 }));
  await saving;
  expect(client.getState().drafts.get("c")).toMatchObject({ status: "unknown", busy: false, pending: intent });
  await client.check("c");
  expect(client.blocked("c")).toBe(true);
  bridge.receipt.mockResolvedValueOnce(accepted({ ...intent, model: "foreign-proof" }));
  await client.check("c");
  expect(client.blocked("c")).toBe(true);
  client.observe("c", { revision: 2, model: "even-newer", reasoningEffort: "low" });
  expect(client.blocked("c")).toBe(true);
  bridge.receipt.mockResolvedValue(accepted(intent));
  await client.check("c");
  expect(client.getState().drafts.get("c")).toMatchObject({
    current: { revision: 2, model: "even-newer" },
    candidate: { model: "custom/model" },
    status: "conflict",
    pending: undefined,
    receipt: { applied: { revision: 1 } },
  });
  expect(client.getState().drafts.get("c")?.error).toContain("原请求已保存");
  expect(bridge.save).toHaveBeenCalledOnce();
});
it("retains fixed-origin clients and proofs across same-ID instances and never applies a late ACK to another origin", async () => {
  const registry = new ExecutionPreferencesRegistry(),
    ack = deferred<ExecutionPreferencesReceipt>();
  const bridge: ExecutionPreferencesBridge = {
    read: async () => inheritedExecutionPreferences(),
    save: () => ack.promise,
    receipt: async () => ({ state: "not_found" }),
  };
  const a = registry.get(origin, () => bridge),
    b = registry.get({ ...origin, instanceId: "B", label: "Primary B" }, () => bridge);
  a.connect(true, 1);
  a.begin("same", "codex", inheritedExecutionPreferences());
  a.change("same", { model: "A-model" });
  const pending = a.apply("same"),
    proof = a.getState().drafts.get("same")!.pending!;
  a.connect(false, 2);
  b.connect(true, 1);
  b.begin("same", "claude", { revision: 5, model: "B-model", reasoningEffort: null });
  ack.resolve(accepted(proof));
  await pending;
  expect(a.getState().drafts.get("same")).toMatchObject({ pending: proof, busy: false, status: "unknown" });
  expect(b.getState().drafts.get("same")).toMatchObject({ current: { model: "B-model", revision: 5 } });
  expect(b.getState().drafts.get("same")?.pending).toBeUndefined();
  expect(
    registry.get(origin, () => {
      throw Error("must reuse");
    }),
  ).toBe(a);
  expect(registry.all()).toHaveLength(2);
});
it("known CAS rejection keeps the candidate and allows only a new explicit request with the observed revision", async () => {
  const { client, bridge } = fixture();
  client.change("c", { model: "candidate" });
  bridge.save.mockRejectedValueOnce(Object.assign(Error("revision changed"), { statusCode: 409 }));
  bridge.read.mockResolvedValue({ revision: 1, model: "current", reasoningEffort: null });
  await client.apply("c");
  const first = bridge.save.mock.calls[0][0];
  expect(client.getState().drafts.get("c")).toMatchObject({
    candidate: { model: "candidate" },
    current: { revision: 1 },
    pending: undefined,
    status: "conflict",
  });
  await client.apply("c", true);
  const second = bridge.save.mock.calls[1][0];
  expect(second.id).not.toBe(first.id);
  expect(second.expectedRevision).toBe(1);
});
it("loads an initial revision-zero custom value and validates Claude before writing", async () => {
  const { client, bridge } = fixture();
  client.begin("initial", "claude");
  bridge.read.mockResolvedValue({ revision: 0, model: "claude-custom-initial", reasoningEffort: null });
  await client.refresh("initial");
  expect(client.getState().drafts.get("initial")).toMatchObject({
    loaded: true,
    current: { model: "claude-custom-initial" },
    candidate: { model: "claude-custom-initial" },
  });
  client.change("initial", { model: "invalid/slash" });
  await client.apply("initial");
  expect(bridge.save).not.toHaveBeenCalled();
  client.change("initial", { model: "claude-valid-custom" });
  await client.apply("initial");
  expect(bridge.save).toHaveBeenCalledOnce();
});

it("repeated begin without a known current never invents a loaded baseline or permits a write", async () => {
  const { client, bridge } = fixture();
  client.begin("unknown", "claude");
  client.begin("unknown", "claude");
  client.change("unknown", { model: "claude-before-read" });
  await client.apply("unknown");
  expect(bridge.save).not.toHaveBeenCalled();
  expect(client.getState().drafts.get("unknown")?.loaded).toBe(false);
  bridge.read.mockResolvedValue({ revision: 0, model: "claude-original-custom", reasoningEffort: null });
  await client.refresh("unknown");
  expect(client.getState().drafts.get("unknown")).toMatchObject({
    loaded: true,
    current: { revision: 0, model: "claude-original-custom" },
    candidate: { model: "claude-before-read" },
    baseRevision: 0,
  });
});

it("retains verified Agent receipt identity after reconnect and a later Agent setting for a returning first draft", async () => {
  const { client, bridge } = fixture();
  const key = "agent:owner";
  client.begin(key, "codex", inheritedExecutionPreferences());
  bridge.save.mockRejectedValueOnce(Error("ACK lost"));
  client.change(key, { model: "first" });
  await client.apply(key);
  const original = bridge.save.mock.calls[0][0];
  expect(original).toMatchObject({ agentId: "owner", model: "first" });
  expect(client.blocked(key)).toBe(true);
  client.connect(false, 2);
  await client.check(key);
  expect(bridge.receipt).not.toHaveBeenCalled();
  client.connect(true, 3);
  bridge.receipt.mockResolvedValueOnce(accepted(original));
  await client.check(key);
  expect(client.agentAccepted(original.id)).toBe(true);
  client.change(key, { model: "second" });
  await client.apply(key);
  expect(client.agentAccepted(original.id)).toBe(true);
  expect(client.getState().drafts.get(key)?.current).toMatchObject({ revision: 2, model: "second" });
  expect(bridge.save).toHaveBeenCalledTimes(2);
});

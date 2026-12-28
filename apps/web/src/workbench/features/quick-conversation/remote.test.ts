import { expect, it, vi } from "vitest";
import type { ConversationStartInput, ConversationStartReceipt, RemoteDirectorySelection } from "@cwb/runtime-core";
import { makeBridge, deferred, makeDevicesClient } from "../../test-bridge";
import { RemoteQuickAdapter } from "./remote";
const target = { hostId: "worker", instanceId: "instance" };
const defaults = { revision: 2, defaultAgentId: "a", defaultCwd: "/remote/default", onboardingHandled: true };
const accepted = (intent: ConversationStartInput): ConversationStartReceipt => ({
  state: "accepted",
  intent,
  resolved: { id: intent.conversationId, agentId: "a", cwd: intent.cwd ?? defaults.defaultCwd },
  conversation: { id: intent.conversationId, agentId: "a", cwd: intent.cwd ?? defaults.defaultCwd },
  execution: {
    id: intent.executionId,
    conversationId: intent.conversationId,
    agentId: "a",
    input: intent.input,
    status: "queued",
    attempts: 0,
  },
});
function fixture() {
  const { bridge } = makeBridge();
  const devices = makeDevicesClient(bridge, { hostId: "worker", instanceId: "instance" });
  vi.spyOn(devices, "workspaceRead").mockImplementation(async (_, call) => call());
  vi.spyOn(devices, "mutation").mockImplementation(async (_, call) => (await call()).result);
  const grant: RemoteDirectorySelection = {
    ...target,
    path: "/remote/chosen",
    selectionId: "grant",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  const adapter = new RemoteQuickAdapter(devices, target, async () => grant);
  adapter.connection(true, 1);
  adapter.quick.begin("private", "a", defaults);
  return { bridge, devices, adapter };
}
it("uses one fixed atomic request and a selection capability, preserves later typing", async () => {
  const { bridge, adapter } = fixture();
  const ack = deferred<Awaited<ReturnType<typeof bridge.startRemoteConversation>>>();
  bridge.startRemoteConversation.mockReturnValue(ack.promise);
  await adapter.quick.chooseDirectory("private");
  adapter.quick.change("private", { text: "first" });
  const pending = adapter.quick.submit("private");
  adapter.quick.change("private", { text: "later" });
  await adapter.quick.submit("private");
  const input = bridge.startRemoteConversation.mock.calls[0][0];
  expect(input).toMatchObject({ ...target, requestId: input.id, selectionId: "grant", input: "first" });
  expect(input).not.toHaveProperty("cwd");
  ack.resolve({ result: accepted({ ...input, cwd: "/remote/chosen" }) } as never);
  await pending;
  expect(adapter.quick.getState().messages.get(input.conversationId)).toBe("later");
  expect(bridge.startRemoteConversation).toHaveBeenCalledTimes(1);
  expect(bridge.sendRemoteMessage).not.toHaveBeenCalled();
});
it("keeps unknown original identity across reconnect and only reads receipt; expired generation cannot reuse cwd grants", async () => {
  const { bridge, adapter } = fixture();
  await adapter.quick.chooseDirectory("private");
  adapter.quick.change("private", { text: "first" });
  bridge.startRemoteConversation.mockRejectedValue(Error("lost ACK"));
  await adapter.quick.submit("private");
  const input = bridge.startRemoteConversation.mock.calls[0][0];
  adapter.connection(false, 1);
  adapter.connection(true, 2);
  bridge.remoteConversationStartReceipt.mockResolvedValue(accepted({ ...input, cwd: "/remote/chosen" }));
  await adapter.quick.submit("private");
  await adapter.quick.check("private");
  expect(bridge.startRemoteConversation).toHaveBeenCalledTimes(1);
  expect(bridge.remoteConversationStartReceipt).toHaveBeenCalledWith({ ...target, requestId: input.id });
  expect(adapter.quick.getState().drafts.get("private")?.receipt?.state).toBe("accepted");
  adapter.quick.begin("next", "a", defaults);
  await adapter.quick.chooseDirectory("next");
  adapter.connection(false, 2);
  adapter.connection(true, 3);
  adapter.quick.change("next", { text: "new" });
  await adapter.quick.submit("next");
  expect(bridge.startRemoteConversation).toHaveBeenCalledTimes(1);
  expect(adapter.quick.getState().drafts.get("next")?.pending).toBeUndefined();
});
it("late ACK after connection changes stays unknown, and independent host clients keep drafts isolated", async () => {
  const { bridge, devices, adapter } = fixture();
  const ack = deferred<Awaited<ReturnType<typeof bridge.startRemoteConversation>>>();
  bridge.startRemoteConversation.mockReturnValue(ack.promise);
  adapter.quick.change("private", { text: "old host" });
  const pending = adapter.quick.submit("private");
  const input = bridge.startRemoteConversation.mock.calls[0][0];
  adapter.connection(false, 1);
  const other = new RemoteQuickAdapter(devices, { hostId: "other", instanceId: "instance" }, async () => undefined);
  other.connection(true, 1);
  other.quick.begin("private", "b", defaults);
  other.quick.change("private", { text: "other draft" });
  ack.resolve({ result: accepted(input) } as never);
  await pending;
  expect(adapter.quick.getState().drafts.get("private")?.pending?.id).toBe(input.id);
  expect(other.quick.getState().drafts.get("private")?.text).toBe("other draft");
});

it("checks nested worker initial proof before restoring redacted input and never overwrites unknown initial options", async () => {
  const { bridge, adapter } = fixture();
  adapter.quick.change("private", { text: "first" });
  adapter.quick.changeInitialCandidate("private", { model: "custom/provider", reasoningEffort: "low" });
  adapter.quick.applyInitial("private", "codex");
  bridge.startRemoteConversation.mockRejectedValueOnce(Error("lost ACK"));
  await adapter.quick.submit("private", "codex");
  const original = bridge.startRemoteConversation.mock.calls[0][0];
  bridge.remoteConversationStartReceipt.mockResolvedValueOnce(
    accepted({ ...original, initialExecutionPreferences: { model: "other", reasoningEffort: "low" } }),
  );
  await adapter.quick.check("private");
  expect(adapter.quick.getState().drafts.get("private")?.pending?.initialExecutionPreferences).toEqual({
    model: "custom/provider",
    reasoningEffort: "low",
  });
  bridge.remoteConversationStartReceipt.mockResolvedValueOnce(
    accepted({ ...original, initialExecutionPreferences: { model: "custom/provider", reasoningEffort: "low" } }),
  );
  await adapter.quick.check("private");
  expect(adapter.quick.getState().drafts.get("private")?.receipt?.state).toBe("accepted");
  expect(bridge.startRemoteConversation).toHaveBeenCalledOnce();
});
it("device-owned cached adapters retain first proof while presentation/picker callbacks may be rebound", async () => {
  const { bridge, devices } = fixture(),
    firstChooser = vi.fn(async () => undefined),
    secondChooser = vi.fn(async () => undefined);
  const first = devices.quickAdapter(target, firstChooser);
  first.connection(true, 1);
  first.quick.begin("private", "a", defaults);
  first.quick.change("private", { text: "resident" });
  bridge.startRemoteConversation.mockRejectedValueOnce(Error("unknown"));
  await first.quick.submit("private");
  const proof = first.quick.getState().drafts.get("private")?.pending;
  first.connection(false, 2);
  const same = devices.quickAdapter({ ...target }, secondChooser);
  expect(same).toBe(first);
  expect(same.quick.getState().drafts.get("private")).toMatchObject({ pending: proof, busy: false });
  expect(devices.retainedQuickAdapters().some((value) => value === same)).toBe(true);
  const another = devices.quickAdapter({ ...target, instanceId: "another" }, secondChooser);
  expect(another.quick.getState().drafts.size).toBe(0);
  expect(another).not.toBe(first);
  same.connection(true, 3);
  same.setChoose(undefined);
  const noPendingKey = "new-picker";
  same.quick.begin(noPendingKey, "a", defaults);
  await same.quick.chooseDirectory(noPendingKey);
  expect(firstChooser).not.toHaveBeenCalled();
  expect(secondChooser).not.toHaveBeenCalled();
  same.setChoose(secondChooser);
  await same.quick.chooseDirectory(noPendingKey);
  expect(secondChooser).toHaveBeenCalledOnce();
});

it("direct ready generation replacement releases busy but retains first proof and ignores its late ACK", async () => {
  const { bridge, adapter } = fixture(),
    ack = deferred<Awaited<ReturnType<typeof bridge.startRemoteConversation>>>();
  bridge.startRemoteConversation.mockReturnValue(ack.promise);
  adapter.quick.change("private", { text: "original" });
  const saving = adapter.quick.submit("private"),
    input = bridge.startRemoteConversation.mock.calls[0][0];
  adapter.connection(true, 2);
  expect(adapter.quick.getState().drafts.get("private")).toMatchObject({
    busy: false,
    pending: { id: input.id, input: "original" },
  });
  ack.resolve({ result: accepted(input) } as never);
  await saving;
  expect(adapter.quick.getState().drafts.get("private")?.pending?.id).toBe(input.id);
  bridge.remoteConversationStartReceipt.mockResolvedValue(accepted(input));
  await adapter.quick.check("private");
  expect(adapter.quick.getState().drafts.get("private")?.receipt?.state).toBe("accepted");
  expect(bridge.startRemoteConversation).toHaveBeenCalledOnce();
});

it("uses fresh draft and upload identities only after a matching Worker rejection", async () => {
  const { bridge, devices, adapter } = fixture();
  await adapter.quick.chooseDirectory("private");
  bridge.searchFirstConversationPaths.mockImplementation(async ({ conversationId }) => ({
    entries: [{ path: "docs.txt", kind: "file" }],
    partial: false,
    scope: { conversationId, cwd: "/remote/chosen", root: "/remote/chosen", scopeId: conversationId },
  }));
  const select = async () => {
    const { entries } = await adapter.quick.searchPaths("private", "docs", () => true);
    adapter.quick.addPath("private", entries[0]!, () => "same body");
  };
  const file = new File(["fixture bytes"], "fixture.png", { type: "image/png" });
  adapter.quick.addFirstImages("private", [{ id: "image-a", kind: "upload", uploaded: false, file }]);
  bridge.uploadConversationImage.mockImplementation(async ({ id }) => ({ id }));
  await select();
  bridge.startRemoteConversation.mockImplementationOnce(
    async ({ id }) =>
      ({
        operation: { ...target, requestId: id, target: id, action: "startConversation", state: "rejected" },
      }) as Awaited<ReturnType<typeof bridge.startRemoteConversation>>,
  );
  vi.mocked(devices.mutation).mockImplementationOnce(async (_, call, expected) => {
    const { operation } = await call();
    expect(operation).toMatchObject(expected!);
    throw Object.assign(Error("file moved"), { statusCode: 404 });
  });
  await adapter.quick.submit("private");
  const original = bridge.startRemoteConversation.mock.calls[0]![0];
  const retry = adapter.quick.getState().drafts.get("private")!;
  expect(retry.id).not.toBe(original.id);
  expect(retry.conversationId).not.toBe(original.conversationId);
  expect(retry.executionId).not.toBe(original.executionId);
  expect(retry.pending).toBeUndefined();
  expect(retry.paths).toBeUndefined();
  expect(retry.text).toBe("same body");
  expect(retry.images?.[0]).toMatchObject({ uploaded: false, file });
  expect(retry.images?.[0]?.id).not.toBe("image-a");
  expect(bridge.startRemoteConversation).toHaveBeenCalledTimes(1);

  await select();
  bridge.startRemoteConversation.mockRejectedValueOnce(Error("new ACK lost"));
  await adapter.quick.submit("private");
  expect(adapter.quick.getState().drafts.get("private")?.pending?.id).toBe(retry.id);
  expect(bridge.uploadConversationImage).toHaveBeenLastCalledWith(
    expect.objectContaining({
      conversationId: retry.conversationId,
      firstMessage: { requestId: retry.id, executionId: retry.executionId },
    }),
  );
  await adapter.quick.submit("private");
  expect(bridge.startRemoteConversation).toHaveBeenCalledTimes(2);
});

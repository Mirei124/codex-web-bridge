import { expect, it, vi } from "vitest";
import type { ConversationStartInput, ConversationStartReceipt } from "@cwb/runtime-core";
import { deferred, makeBridge } from "../../test-bridge";
import { QuickConversationClient } from "./client";
const defaults = { revision: 4, defaultAgentId: "a", defaultCwd: "/server/workspace", onboardingHandled: true };
const ready = { status: "ready" as const, instanceId: "server-a" };
export function accepted(intent: ConversationStartInput): Extract<ConversationStartReceipt, { state: "accepted" }> {
  const conversation = {
    id: intent.conversationId,
    agentId: intent.agentId ?? "a",
    cwd: intent.cwd ?? defaults.defaultCwd,
    title: "First",
    titleRevision: 0,
    titleSource: "provisional" as const,
  };
  return {
    state: "accepted",
    intent,
    resolved: conversation,
    conversation,
    execution: {
      id: intent.executionId,
      conversationId: intent.conversationId,
      agentId: conversation.agentId,
      input: intent.input,
      status: "queued",
      attempts: 0,
    },
  };
}
it("submits fixed first-message identity once, retains later typing and only reads unknown receipts", async () => {
  const { bridge } = makeBridge(),
    client = new QuickConversationClient(bridge);
  client.connect(ready);
  client.begin("private", "a", defaults);
  client.change("private", { text: "first" });
  const pending = deferred<ConversationStartReceipt>();
  bridge.startConversation.mockReturnValueOnce(
    pending.promise.then(() => {
      throw Error("lost ACK");
    }),
  );
  const saving = client.submit("private");
  client.change("private", { text: "later" });
  await client.submit("private");
  expect(bridge.startConversation).toHaveBeenCalledTimes(1);
  pending.resolve({ state: "not_found" });
  await saving;
  const original = client.getState().drafts.get("private")!.pending!;
  await client.submit("private");
  expect(bridge.startConversation).toHaveBeenCalledTimes(1);
  await client.check("private");
  expect(client.getState().drafts.get("private")?.pending).toEqual(original);
  bridge.conversationStartReceipt.mockResolvedValueOnce(accepted(original));
  await client.check("private");
  expect(client.getState().messages.get(original.conversationId)).toBe("later");
  expect(bridge.startConversation).toHaveBeenCalledTimes(1);
});
it("explicit abandonment keeps original intent queryable and allocates new identity without repeating the old message", async () => {
  const { bridge } = makeBridge(),
    client = new QuickConversationClient(bridge);
  client.connect(ready);
  client.begin("private", "a", defaults);
  client.change("private", { text: "first" });
  bridge.startConversation.mockRejectedValueOnce(Error("lost"));
  await client.submit("private");
  const old = client.getState().drafts.get("private")!;
  client.abandon("private");
  const fresh = client.getState().drafts.get("private")!;
  expect(fresh.id).not.toBe(old.id);
  expect(fresh.text).toBe("");
  expect(client.getState().drafts.get(`abandoned:${old.id}`)?.pending).toEqual(old.pending);
  expect(bridge.startConversation).toHaveBeenCalledTimes(1);
  bridge.conversationStartReceipt.mockResolvedValueOnce(accepted(old.pending!));
  await client.check(`abandoned:${old.id}`);
  expect(client.getState().drafts.get(`abandoned:${old.id}`)?.receipt?.conversation.id).toBe(old.conversationId);
});
it("late results from a previous Server and mismatched receipts cannot open a new Server conversation", async () => {
  const { bridge } = makeBridge(),
    client = new QuickConversationClient(bridge);
  client.connect(ready);
  client.begin("private", "a", defaults);
  client.change("private", { text: "first" });
  const pending = deferred<ConversationStartReceipt>();
  bridge.startConversation.mockReturnValueOnce(pending.promise);
  const sending = client.submit("private");
  const original = client.getState().drafts.get("private")!.pending!;
  client.connect({ ...ready, instanceId: "server-b" });
  pending.resolve(accepted(original));
  await sending;
  expect(client.getState().drafts.size).toBe(0);
  client.begin("private", "a", defaults);
  client.change("private", { text: "new" });
  bridge.startConversation.mockImplementationOnce(async (input) => accepted({ ...input, input: "wrong" }));
  await client.submit("private");
  expect(client.getState().drafts.get("private")?.pending).toBeTruthy();
  expect(client.getState().drafts.get("private")?.error).toMatch(/不符/);
});

it("keeps complete initial option proof distinct from omission and accepts equal cloned structures", async () => {
  const { bridge } = makeBridge(),
    client = new QuickConversationClient(bridge);
  client.connect(ready);
  client.begin("private", "a", defaults);
  client.change("private", { text: "first" });
  client.applyInitial("private", "codex");
  bridge.startConversation.mockRejectedValueOnce(Error("lost ACK"));
  await client.submit("private", "codex");
  const original = bridge.startConversation.mock.calls[0][0];
  expect(original.initialExecutionPreferences).toEqual({ model: null, reasoningEffort: null });
  client.changeInitialCandidate("private", { model: "must-not-replace" });
  client.applyInitial("private", "codex");
  expect(client.getState().drafts.get("private")?.pending?.initialExecutionPreferences).toEqual({
    model: null,
    reasoningEffort: null,
  });
  const { initialExecutionPreferences: _, ...missing } = original;
  bridge.conversationStartReceipt.mockResolvedValueOnce(accepted(missing));
  await client.check("private");
  expect(client.getState().drafts.get("private")?.pending).toBeDefined();
  bridge.conversationStartReceipt.mockResolvedValueOnce(
    accepted({ ...original, initialExecutionPreferences: { model: null, reasoningEffort: null } }),
  );
  await client.check("private");
  expect(client.getState().drafts.get("private")?.receipt?.state).toBe("accepted");
  expect(bridge.startConversation).toHaveBeenCalledOnce();
});
it("archives old-instance first proof with busy released and restores its original candidate on returning", async () => {
  const { bridge } = makeBridge(),
    client = new QuickConversationClient(bridge);
  client.connect(ready);
  client.begin("private", "a", defaults);
  client.change("private", { text: "A original" });
  client.changeInitialCandidate("private", { model: "custom/A", reasoningEffort: "minimal" });
  client.applyInitial("private", "codex");
  const ack = deferred<ConversationStartReceipt>();
  bridge.startConversation.mockReturnValueOnce(ack.promise);
  const pending = client.submit("private", "codex"),
    intent = bridge.startConversation.mock.calls[0][0];
  client.connect({ ...ready, instanceId: "server-b" });
  client.begin("private", "a", defaults);
  client.change("private", { text: "B text" });
  ack.resolve(accepted(intent));
  await pending;
  expect(client.getState().drafts.get("private")?.text).toBe("B text");
  expect(client.getState().archived).toEqual([
    expect.objectContaining({
      instanceId: "server-a",
      draft: expect.objectContaining({ pending: intent, busy: false }),
    }),
  ]);
  client.connect(ready);
  expect(client.getState().drafts.get("private")).toMatchObject({
    text: "A original",
    initialExecutionPreferences: { model: "custom/A", reasoningEffort: "minimal" },
    pending: intent,
    busy: false,
  });
  bridge.conversationStartReceipt.mockResolvedValue(accepted(intent));
  await client.check("private");
  expect(client.getState().drafts.get("private")?.receipt?.state).toBe("accepted");
  expect(bridge.startConversation).toHaveBeenCalledOnce();
});
it("a never-opened settings menu omits initial options rather than fabricating explicit inheritance", async () => {
  const { bridge } = makeBridge(),
    client = new QuickConversationClient(bridge);
  client.connect(ready);
  client.begin("private", "a", defaults);
  client.change("private", { text: "plain" });
  bridge.startConversation.mockImplementation(async (input) => accepted(input));
  await client.submit("private");
  expect(bridge.startConversation.mock.calls[0][0]).not.toHaveProperty("initialExecutionPreferences");
});
it("does not apply late defaults to the same draft key on a different execution instance", async () => {
  const { bridge } = makeBridge(),
    client = new QuickConversationClient(bridge),
    read = deferred<typeof defaults>();
  client.connect(ready);
  client.begin("same-key", "a", defaults);
  const oldId = client.getState().drafts.get("same-key")!.id;
  const pending = client.reloadDefaults("same-key", () => read.promise);
  client.connect({ status: "ready", instanceId: "server-b" });
  client.begin("same-key", "a", { ...defaults, defaultCwd: "/server-b/work" });
  expect(client.getState().drafts.get("same-key")!.id).not.toBe(oldId);
  read.resolve({ ...defaults, revision: 9, defaultCwd: "/old-server/default" });
  await pending;
  expect(client.getState().drafts.get("same-key")).toMatchObject({
    defaultCwd: "/server-b/work",
    preferencesRevision: 4,
  });
});
it("keeps a newer manual directory choice and later typing when older defaults return", async () => {
  const { bridge } = makeBridge(),
    client = new QuickConversationClient(bridge),
    read = deferred<typeof defaults>();
  client.connect(ready);
  client.begin("draft", "a", defaults);
  const pending = client.reloadDefaults("draft", () => read.promise);
  bridge.chooseDirectory.mockResolvedValue("/new-manual-choice");
  await client.chooseDirectory("draft");
  client.change("draft", { text: "later typing" });
  read.resolve({ ...defaults, revision: 9, defaultCwd: "/old-default" });
  await pending;
  expect(client.getState().drafts.get("draft")).toMatchObject({
    cwd: "/new-manual-choice",
    defaultCwd: defaults.defaultCwd,
    text: "later typing",
  });
  await client.reloadDefaults("draft", async () => ({
    ...defaults,
    revision: 10,
    defaultCwd: "/explicit-new-default",
  }));
  expect(client.getState().drafts.get("draft")).toMatchObject({
    cwd: undefined,
    defaultCwd: "/explicit-new-default",
    preferencesRevision: 10,
    text: "later typing",
  });
});
it("fences an old default read after an unknown first-send proof is explicitly abandoned for a new draft", async () => {
  const { bridge } = makeBridge(),
    client = new QuickConversationClient(bridge),
    read = deferred<typeof defaults>();
  client.connect(ready);
  client.begin("draft", "a", defaults);
  const pending = client.reloadDefaults("draft", () => read.promise);
  const oldId = client.getState().drafts.get("draft")!.id;
  client.change("draft", { text: "first" });
  bridge.startConversation.mockRejectedValue(Error("lost ACK"));
  await client.submit("draft");
  client.abandon("draft");
  read.resolve({ ...defaults, revision: 9, defaultCwd: "/old-default" });
  await pending;
  expect(client.getState().drafts.get("draft")!.id).not.toBe(oldId);
  expect(client.getState().drafts.get("draft")).toMatchObject({
    defaultCwd: defaults.defaultCwd,
    preferencesRevision: 4,
  });
  expect([...client.getState().drafts.values()].find((d) => d.id === oldId)?.pending).toBeDefined();
  expect(bridge.startConversation).toHaveBeenCalledOnce();
});
it("versioned source messages preserve same-text edits and never clear another instance's same-ID draft", () => {
  const { bridge } = makeBridge(),
    client = new QuickConversationClient(bridge);
  client.connect(ready);
  client.setMessage("c", "original");
  const baseline = client.messageDraft("server-a", "c").revision;
  client.setMessage("c", "changed");
  client.setMessage("c", "original");
  expect(client.clearSourceMessage("server-a", "c", baseline)).toBe(false);
  const currentRevision = client.messageDraft("server-a", "c").revision;
  client.connect({ status: "ready", instanceId: "server-b" });
  client.setMessage("c", "other source");
  expect(client.clearSourceMessage("server-a", "c", currentRevision)).toBe(true);
  expect(client.getState().messages.get("c")).toBe("other source");
  client.connect(ready);
  expect(client.getState().messages.get("c")).toBe("");
});

it("confirms dismissal after changing only the Agent and treats the original automatic choice as empty", () => {
  const { bridge } = makeBridge();
  const client = new QuickConversationClient(bridge);
  client.connect(ready);
  const confirm = vi.fn(() => false);
  client.begin("draft", "a", defaults);
  client.change("draft", { agentId: "b" });
  expect(client.close("draft", confirm)).toBe(false);
  expect(confirm).toHaveBeenCalledOnce();
  expect(client.getState().drafts.get("draft")?.agentId).toBe("b");
  client.change("draft", { agentId: "a" });
  expect(client.close("draft", confirm)).toBe(true);
  expect(client.getState().drafts.has("draft")).toBe(false);
  expect(confirm).toHaveBeenCalledOnce();
});

it("treats an empty manual directory as an explicit invalid value and fences a late default refresh", async () => {
  const { bridge } = makeBridge();
  const client = new QuickConversationClient(bridge);
  const read = deferred<typeof defaults>();
  client.connect(ready);
  client.begin("draft", "a", defaults);
  const loading = client.reloadDefaults("draft", () => read.promise);
  client.changeDirectory("draft", "");
  client.change("draft", { text: "retain" });
  read.resolve({ ...defaults, defaultCwd: "/late-default" });
  await loading;
  expect(client.getState().drafts.get("draft")?.cwd).toBe("");
  await client.submit("draft");
  expect(bridge.startConversation).not.toHaveBeenCalled();
  client.changeDirectory("draft", "/manual/path");
  bridge.selectPrimarySource.mockRejectedValueOnce(Error("目录不可访问"));
  await client.submit("draft");
  expect(client.getState().drafts.get("draft")).toMatchObject({
    cwd: "/manual/path",
    text: "retain",
    error: "目录不可访问",
  });
  expect(client.getState().drafts.get("draft")?.pending).toBeUndefined();
  expect(bridge.startConversation).not.toHaveBeenCalled();
  bridge.selectPrimarySource.mockImplementation(async ({ purpose, path }) => ({
    instanceId: ready.instanceId,
    purpose,
    path,
  }));
  bridge.startConversation.mockRejectedValueOnce(Object.assign(Error("工作目录不存在或不可访问"), { statusCode: 400 }));
  await client.submit("draft");
  expect(bridge.startConversation).toHaveBeenCalledWith(expect.objectContaining({ cwd: "/manual/path" }));
  expect(client.getState().drafts.get("draft")).toMatchObject({
    cwd: "/manual/path",
    text: "retain",
    pending: undefined,
  });
  client.changeDirectory("draft", "/manual/fixed alias");
  bridge.selectPrimarySource.mockResolvedValueOnce({
    instanceId: ready.instanceId,
    purpose: "cwd",
    path: "/manual/fixed",
  });
  bridge.startConversation.mockImplementation(async (input) => accepted(input));
  await client.submit("draft");
  expect(client.getState().drafts.get("draft")?.receipt?.conversation.cwd).toBe("/manual/fixed");
});

it("freezes only-path first input, verifies its directory, and retains typing after a lost receipt", async () => {
  const { bridge } = makeBridge();
  const client = new QuickConversationClient(bridge);
  client.connect(ready);
  client.begin("private", "a", defaults);
  bridge.searchFirstConversationPaths.mockImplementationOnce(async ({ conversationId }) => ({
    scope: { conversationId, cwd: defaults.defaultCwd, root: defaults.defaultCwd, scopeId: "a".repeat(64) },
    entries: [{ path: "docs/plan.md", kind: "file" }],
    partial: false,
  }));
  const { entries } = await client.searchPaths("private", "plan", () => true);
  client.addPath("private", entries[0]!, () => "");
  bridge.startConversation.mockRejectedValueOnce(Error("lost ACK"));
  const send = client.submit("private");
  client.change("private", { text: "later" });
  await send;
  const original = bridge.startConversation.mock.calls[0]![0];
  expect(original.input).toContain(`文件 "${defaults.defaultCwd}/docs/plan.md"`);
  expect(original.pathReferences?.entries).toEqual([{ path: "docs/plan.md", kind: "file" }]);
  const receipt = accepted(original);
  bridge.conversationStartReceipt.mockResolvedValueOnce({
    ...receipt,
    resolved: { ...receipt.resolved, cwd: "/other" },
    conversation: { ...receipt.conversation, cwd: "/other" },
  });
  await client.check("private");
  expect(client.getState().drafts.get("private")?.pending).toEqual(original);
  bridge.conversationStartReceipt.mockResolvedValueOnce(receipt);
  await client.check("private");
  expect(client.getState().messages.get(original.conversationId)).toBe("later");
  expect(bridge.startConversation).toHaveBeenCalledTimes(1);
});

it("drops delayed candidates across A → B → A and disconnect without clearing draft text", async () => {
  const { bridge } = makeBridge();
  const client = new QuickConversationClient(bridge);
  client.connect(ready);
  client.begin("private", "a", defaults);
  const late = deferred<Awaited<ReturnType<typeof bridge.searchFirstConversationPaths>>>();
  bridge.searchFirstConversationPaths.mockReturnValueOnce(late.promise);
  const result = client.searchPaths("private", "docs", () => true);
  client.changeDirectory("private", "/elsewhere");
  client.changeDirectory("private", defaults.defaultCwd);
  client.change("private", { text: "new unrelated typing" });
  const scope = {
    conversationId: client.getState().drafts.get("private")!.conversationId,
    cwd: defaults.defaultCwd,
    root: defaults.defaultCwd,
    scopeId: "a".repeat(64),
  };
  late.resolve({ scope, entries: [{ path: "docs", kind: "directory" }], partial: false });
  await expect(result).rejects.toThrow("路径查找已失效");
  bridge.selectPrimarySource.mockResolvedValueOnce({ instanceId: ready.instanceId, path: scope.cwd, purpose: "cwd" });
  bridge.searchFirstConversationPaths.mockResolvedValueOnce({
    scope,
    entries: [{ path: "docs", kind: "directory" }],
    partial: false,
  });
  const { entries } = await client.searchPaths("private", "docs", () => true);
  client.addPath("private", entries[0]!, () => "new unrelated typing");
  expect(client.getState().drafts.get("private")?.paths).toHaveLength(1);
  client.connect({ ...ready, status: "failed" });
  expect(client.getState().drafts.get("private")?.paths).toBeUndefined();
  expect(client.getState().drafts.get("private")?.text).toBe("new unrelated typing");
});

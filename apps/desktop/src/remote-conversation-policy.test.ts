import { it, expect, vi } from "vitest";
import { registerRemoteHandlers } from "./remote-handlers.js";
const target = { hostId: "11111111-1111-4111-8111-111111111111", instanceId: "22222222-2222-4222-8222-222222222222" };
const requestId = "33333333-3333-4333-8333-333333333333";
const selectionId = "44444444-4444-4444-8444-444444444444";
it("validates fixed worker first-message/default/title capabilities before host dispatch", () => {
  const handlers = new Map<string, (v: unknown) => unknown>();
  const host = {
    startRemoteConversation: vi.fn(),
    remoteConversationStartReceipt: vi.fn(),
    remoteWorkbenchPreferences: vi.fn(),
    saveRemoteWorkbenchPreferences: vi.fn(),
    renameRemoteConversation: vi.fn(),
  };
  registerRemoteHandlers(
    (name, action) => handlers.set(name, action),
    host as unknown as import("./runtime-host.js").RuntimeHost,
    async () => undefined,
  );
  const start = handlers.get("workbench:start-remote-conversation")!;
  const intent = {
    ...target,
    requestId,
    id: requestId,
    conversationId: "c",
    executionId: "e",
    agentId: "a",
    input: "first",
    preferencesRevision: 0,
  };
  for (const value of [
    { ...intent, cwd: "/arbitrary" },
    { ...intent, id: "different" },
    { ...intent, instanceId: undefined },
    { ...intent, selectionId: "invalid" },
    { ...intent, input: " " },
  ])
    expect(() => start(value)).toThrow();
  expect(host.startRemoteConversation).not.toHaveBeenCalled();
  start(intent);
  start({ ...intent, preferencesRevision: undefined, selectionId });
  expect(host.startRemoteConversation).toHaveBeenCalledWith(intent);
  const save = handlers.get("workbench:save-remote-workbench-preferences")!;
  const defaults = {
    ...target,
    requestId,
    expectedRevision: 0,
    defaultAgentId: null,
    selectionId,
    onboardingHandled: true,
  };
  for (const value of [
    { ...defaults, defaultCwd: "/arbitrary" },
    { ...defaults, selectionId: undefined },
    { ...defaults, expectedRevision: -1 },
    { ...defaults, extra: true },
  ])
    expect(() => save(value)).toThrow();
  expect(host.saveRemoteWorkbenchPreferences).not.toHaveBeenCalled();
  save(defaults);
  const rename = handlers.get("workbench:rename-remote-conversation")!;
  const title = { ...target, requestId, conversationId: "c", expectedRevision: 0, title: "manual" };
  expect(() => rename({ ...title, title: "bad\nname" })).toThrow();
  expect(() => rename({ ...title, expectedRevision: -1 })).toThrow();
  rename(title);
  handlers.get("workbench:remote-conversation-start-receipt")!({ ...target, requestId });
  handlers.get("workbench:remote-workbench-preferences")!(target);
  expect(() => handlers.get("workbench:remote-workbench-preferences")!({ ...target, requestId })).toThrow();
  expect(host.renameRemoteConversation).toHaveBeenCalledWith(title);
  expect(host.remoteConversationStartReceipt).toHaveBeenCalledWith({ ...target, requestId });
});

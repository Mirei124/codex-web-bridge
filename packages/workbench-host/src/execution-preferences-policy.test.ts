import { expect, it, vi } from "vitest";
import { WorkbenchApiClient } from "./api-client.js";
import { createWorkbenchBroker } from "./broker.js";
import { remoteConversationInput } from "./remote-conversation-policy.js";
class Host extends WorkbenchApiClient {
  request = vi.fn(async (_method: string, _path: string, body?: unknown) => body ?? {});
  state() {
    return { status: "ready" as const, ownership: "attached" as const };
  }
  protected call<T>(method: string, path: string, body?: unknown): Promise<T> {
    return this.request(method, path, body) as Promise<T>;
  }
}
const target = { hostId: "11111111-1111-4111-8111-111111111111", instanceId: "22222222-2222-4222-8222-222222222222" },
  id = "33333333-3333-4333-8333-333333333333";
const intent = {
  id,
  conversationId: "c",
  expectedRevision: 0,
  model: "custom/explicit",
  reasoningEffort: "engine-default",
};
it("fixed broker validates complete local/remote settings before dispatch and reads without a body", async () => {
  const host = new Host(),
    broker = createWorkbenchBroker({ host, quit: vi.fn() });
  const call = (name: string, value: unknown) =>
    Promise.resolve().then(() => broker.actions.get("workbench:" + name)!(value));
  for (const input of [
    { ...intent, agentId: "other" },
    { ...intent, credentials: "secret" },
    { ...intent, expectedRevision: "0" },
  ])
    await expect(call("save-conversation-execution-preferences", input)).rejects.toMatchObject({ statusCode: 400 });
  expect(host.request).not.toHaveBeenCalled();
  await call("save-conversation-execution-preferences", intent);
  expect(host.request).toHaveBeenLastCalledWith("POST", "/conversation-execution-preferences", intent);
  await call("execution-preferences-receipt", id);
  expect(host.request).toHaveBeenLastCalledWith("GET", "/conversation-execution-preferences/" + id, undefined);
  await call("save-remote-conversation-execution-preferences", { ...target, requestId: id, ...intent });
  expect(host.request).toHaveBeenLastCalledWith(
    "POST",
    `/remote-hosts/${target.hostId}/runtime/conversation-execution-preferences`,
    { instanceId: target.instanceId, requestId: id, ...intent },
  );
  const count = host.request.mock.calls.length;
  for (const patch of [
    { requestId: "44444444-4444-4444-8444-444444444444" },
    { cwd: "/arbitrary" },
    { engine: "claude" },
    { reasoningEffort: { nested: "bad" } },
  ])
    await expect(
      call("save-remote-conversation-execution-preferences", { ...target, requestId: id, ...intent, ...patch }),
    ).rejects.toMatchObject({ statusCode: 400 });
  expect(host.request).toHaveBeenCalledTimes(count);
  await call("remote-execution-preferences-receipt", { ...target, requestId: id });
  expect(host.request).toHaveBeenLastCalledWith(
    "GET",
    `/remote-hosts/${target.hostId}/runtime/conversation-execution-preferences/${id}?instanceId=${target.instanceId}`,
    undefined,
  );
});
it("worker initial options use the same nested whitelist and ordinary sends cannot carry overrides", () => {
  const initial = {
    ...target,
    requestId: id,
    id,
    conversationId: "c",
    executionId: "e",
    preferencesRevision: 0,
    input: "first",
    initialExecutionPreferences: { model: null, reasoningEffort: null },
  };
  expect(remoteConversationInput(initial, "startRemoteConversation")).toEqual(initial);
  expect(() =>
    remoteConversationInput(
      { ...initial, initialExecutionPreferences: { model: null, reasoningEffort: null, credential: "secret" } },
      "startRemoteConversation",
    ),
  ).toThrow();
  const host = new Host(),
    broker = createWorkbenchBroker({ host, quit: vi.fn() });
  expect(() =>
    broker.actions.get("workbench:send-message")!({ id: "e", conversationId: "c", input: "message", model: "bypass" }),
  ).toThrow();
  expect(host.request).not.toHaveBeenCalled();
});

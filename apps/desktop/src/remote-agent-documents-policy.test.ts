import { it, expect, vi } from "vitest";
import { registerRemoteHandlers } from "./remote-handlers.js";
const identity = {
  hostId: "11111111-1111-4111-8111-111111111111",
  instanceId: "22222222-2222-4222-8222-222222222222",
  requestId: "33333333-3333-4333-8333-333333333333",
};
it("requires explicit Agent and fixed field/body before dispatching an IPC request", () => {
  const handlers = new Map<string, (v: unknown) => unknown>(),
    save = vi.fn(),
    read = vi.fn();
  registerRemoteHandlers(
    (name, action) => handlers.set(name, action),
    { saveRemoteAgentDocument: save, remoteAgentDocuments: read } as unknown as import("./runtime-host.js").RuntimeHost,
    async () => undefined,
  );
  const action = handlers.get("workbench:save-remote-agent-document")!,
    input = { ...identity, agentId: "agent", field: "memory", expectedHash: "a".repeat(64), text: "exact" };
  for (const v of [
    { ...input, path: "/any" },
    { ...input, field: "other" },
    { ...input, agentId: undefined },
    { ...input, expectedHash: undefined },
  ])
    expect(() => action(v)).toThrow();
  expect(save).not.toHaveBeenCalled();
  action(input);
  expect(save).toHaveBeenCalledWith(input);
  expect(() => handlers.get("workbench:remote-agent-documents")!({ ...identity })).toThrow();
  expect(read).not.toHaveBeenCalled();
});

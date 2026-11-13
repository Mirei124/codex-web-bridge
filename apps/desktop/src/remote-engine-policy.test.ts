import { it, expect, vi } from "vitest";
import { registerRemoteHandlers } from "./remote-handlers.js";
const target = {
  hostId: "11111111-1111-4111-8111-111111111111",
  instanceId: "22222222-2222-4222-8222-222222222222",
  requestId: "33333333-3333-4333-8333-333333333333",
};
it("rejects arbitrary source paths and malformed private edits before IPC dispatch", () => {
  const handlers = new Map<string, (v: unknown) => unknown>(),
    update = vi.fn(),
    preview = vi.fn();
  registerRemoteHandlers(
    (n, h) => handlers.set(n, h),
    {
      updateRemoteEngineConfiguration: update,
      previewRemoteEngineImport: preview,
    } as unknown as import("./runtime-host.js").RuntimeHost,
    async () => undefined,
  );
  expect(() =>
    handlers.get("workbench:preview-remote-engine-import")!({ ...target, engine: "codex", configPath: "/arbitrary" }),
  ).toThrow();
  expect(preview).not.toHaveBeenCalled();
  for (const value of [
    { ...target, engine: "codex", patch: { name: "x", model: "m", expectedRevision: 1 } },
    {
      ...target,
      configurationId: target.hostId,
      engine: "codex",
      patch: {
        name: "x",
        model: "m",
        expectedRevision: 1,
        authentication: { kind: "api-key", key: { nested: "secret" } },
      },
    },
  ])
    expect(() => handlers.get("workbench:update-remote-engine-configuration")!(value)).toThrow();
  expect(update).not.toHaveBeenCalled();
  handlers.get("workbench:update-remote-engine-configuration")!({
    ...target,
    configurationId: target.hostId,
    engine: "codex",
    patch: { name: "x", model: "m", expectedRevision: 1 },
  });
  expect(update).toHaveBeenCalledOnce();
  expect(update.mock.calls[0][0].patch).not.toHaveProperty("authentication");
  expect(update.mock.calls[0][0].patch).not.toHaveProperty("baseUrl");
});

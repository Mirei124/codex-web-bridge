import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { EngineFailure } from "@cwb/runtime-core";
import { LocalCodexAdapter, StdioCodexTransport } from "@cwb/codex-runtime";
import { RuntimeService } from "../service.js";
const fixture = fileURLToPath(
  new URL("../../../../../packages/codex-runtime/test/fixtures/app-server.mjs", import.meta.url),
);
const closes: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close();
});
async function setup(model: string, retry = false) {
  const root = await mkdtemp(join(tmpdir(), "cwb-effort-")),
    store = new RuntimeStorage(":memory:");
  let starts = 0;
  const service = new RuntimeService({
    store,
    executable: process.execPath,
    agentDataDirectory: join(root, "agents"),
    adapterFactory: (callbacks) => {
      const adapter = new LocalCodexAdapter({
        ...callbacks,
        transportFactory: (cwd) =>
          new StdioCodexTransport(process.execPath, cwd, [fixture, "catalog", ++starts === 1 ? "low" : "high"]),
      });
      return {
        id: adapter.id,
        capabilities: adapter.capabilities,
        start: (request) => {
          const handle = adapter.start(request);
          return {
            cancel: () => handle.cancel(),
            completion: handle.completion.then((result) => {
              // This controlled text-only fixture has no tool effects; deliberately exercise the core's safe retry path.
              if (retry && request.execution.attempts === 1) throw new EngineFailure("fixture-only safe retry", true);
              return result;
            }),
          };
        },
        respondApproval: adapter.respondApproval.bind(adapter),
        respondUserInput: adapter.respondUserInput.bind(adapter),
      };
    },
  });
  closes.push(async () => {
    await service.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  service.createAgent({ id: "a", engine: "codex" });
  service.createConversation({ id: "c", agentId: "a", cwd: root });
  const profile = service.engineConfigurations.create({
    id: randomUUID(),
    name: "Default",
    model,
    baseUrl: "http://127.0.0.1:4567/v1",
    authentication: { kind: "none" },
  });
  service.setAgentConfiguration("a", profile.id);
  return { service, store, profile };
}
it("persists the engine's model default before any thread/turn and freezes it across a safe retry", async () => {
  const { service, store, profile } = await setup("catalog-model", true);
  const bind = vi.spyOn(store, "bindNativeThread").mockImplementation(() => {
    expect(store.execution("e")?.resolvedReasoningEffort).toBe("low");
  });
  service.submit({ id: "e", conversationId: "c", input: "hello" });
  await vi.waitFor(() => expect(store.execution("e")?.status).toBe("completed"));
  expect(store.execution("e")).toMatchObject({
    attempts: 2,
    configuration: { id: profile.id, revision: 1 },
    resolvedReasoningEffort: "low",
  });
  expect(JSON.parse(store.execution("e")!.output!)).toEqual({
    model: "catalog-model",
    effort: "low",
    catalogRequests: 0,
  });
  expect(bind).toHaveBeenCalledTimes(2);
});
it("requires manual reasoning selection for an uncatalogued model without creating a native thread or turn", async () => {
  const { service, store } = await setup("unknown-model");
  service.submit({ id: "unknown", conversationId: "c", input: "hello" });
  await vi.waitFor(() => expect(store.execution("unknown")?.status).toBe("configuration-blocked"));
  expect(store.execution("unknown")?.error).toContain("手动选择推理档位");
  expect(store.execution("unknown")?.resolvedReasoningEffort).toBeUndefined();
  expect(store.nativeThreadId("c")).toBeUndefined();
  expect(store.execution("unknown")?.attempts).toBe(0);
  service.executionPreferences.save({
    id: "explicit-effort",
    conversationId: "c",
    expectedRevision: 0,
    model: null,
    reasoningEffort: "low",
  });
  service.continueConfigurationConflict("unknown");
  await vi.waitFor(() => expect(store.execution("unknown")?.status).toBe("completed"));
  expect(store.execution("unknown")).toMatchObject({ attempts: 1, input: "hello", resolvedReasoningEffort: "low" });
});

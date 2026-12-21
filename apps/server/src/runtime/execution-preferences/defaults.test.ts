import { mkdtemp, readFile, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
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
  vi.restoreAllMocks();
  for (const close of closes.splice(0).reverse()) await close();
});
async function setup(
  options: { retry?: boolean; model?: string; effort?: string | null; profileEffort?: string } = {},
) {
  const root = await mkdtemp(join(tmpdir(), "cwb-effective-rpc-")),
    store = new RuntimeStorage(":memory:");
  let launches = 0,
    beforeRetry = () => {};
  const audit = (attempt: number) => join(root, `rpc-${attempt}.jsonl`);
  const service = new RuntimeService({
    store,
    agentDataDirectory: join(root, "agents"),
    executable: process.execPath,
    titleFactory: () => ({ completion: Promise.resolve({ cancelled: true }), cancel: async () => {} }),
    adapterFactory: (callbacks) => {
      const adapter = new LocalCodexAdapter({
        ...callbacks,
        transportFactory: (cwd) =>
          new StdioCodexTransport(process.execPath, cwd, [fixture, "catalog", ++launches === 1 ? "medium" : "xhigh"], {
            CWB_TITLE_AUDIT: audit(launches),
          }),
      });
      return {
        id: adapter.id,
        capabilities: adapter.capabilities,
        respondApproval: adapter.respondApproval.bind(adapter),
        respondUserInput: adapter.respondUserInput.bind(adapter),
        start: (request) => {
          const handle = adapter.start(request);
          return {
            cancel: () => handle.cancel(),
            completion: handle.completion.then((result) => {
              // The fixture has no tool effects; only this known-safe text response is deliberately retried.
              if (options.retry && request.execution.attempts === 1) {
                beforeRetry();
                throw new EngineFailure("controlled safe retry", true);
              }
              return result;
            }),
          };
        },
      };
    },
  });
  service.createAgent({ id: "a", engine: "codex" });
  service.createConversation({ id: "c", agentId: "a", cwd: root });
  const profile = service.engineConfigurations.create({
    id: randomUUID(),
    name: "Profile high",
    model: "catalog-model",
    reasoningEffort: options.profileEffort ?? "high",
    baseUrl: "http://127.0.0.1:4567/v1",
    authentication: { kind: "none" },
  });
  service.setAgentConfiguration("a", profile.id);
  service.executionPreferences.save({
    id: "initial-options",
    conversationId: "c",
    expectedRevision: 0,
    model: options.model ?? null,
    reasoningEffort: options.effort === undefined ? "engine-default" : options.effort,
  });
  closes.push(async () => {
    await service.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  const messages = (attempt: number) =>
    readFileSync(audit(attempt), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { method: string; params?: Record<string, unknown> });
  return {
    root,
    store,
    service,
    profile,
    messages,
    setBeforeRetry: (work: () => void) => {
      beforeRetry = work;
    },
    audit,
  };
}
it("resolves explicit engine-default over profile high before any thread/turn, persists once and retries without catalog lookup", async () => {
  const f = await setup({ retry: true });
  let resolvedWrites = 0;
  const save = f.store.saveExecution.bind(f.store);
  vi.spyOn(f.store, "saveExecution").mockImplementation((value, run) => {
    if (value.resolvedReasoningEffort && !f.store.execution(value.id)?.resolvedReasoningEffort) {
      resolvedWrites++;
      expect(f.messages(1).some((r) => ["thread/start", "thread/resume", "turn/start"].includes(r.method))).toBe(false);
    }
    return save(value, run);
  });
  f.setBeforeRetry(() => {
    f.service.executionPreferences.save({
      id: "new-menu",
      conversationId: "c",
      expectedRevision: 1,
      model: "future-only",
      reasoningEffort: "high",
    });
    f.service.engineConfigurations.update(f.profile.id, {
      expectedRevision: 1,
      name: "New profile",
      model: "future-profile",
      reasoningEffort: "xhigh",
    });
  });
  f.service.submit({ id: "e", conversationId: "c", input: "controlled" });
  await vi.waitFor(() => expect(f.store.execution("e")?.status).toBe("completed"));
  const first = f.messages(1),
    second = f.messages(2);
  expect(first.filter((r) => r.method === "model/list")).toHaveLength(1);
  expect(second.filter((r) => r.method === "model/list")).toHaveLength(0);
  expect(first.find((r) => r.method === "turn/start")?.params).toMatchObject({
    model: "catalog-model",
    effort: "medium",
  });
  expect(second.find((r) => r.method === "turn/start")?.params).toMatchObject({
    model: "catalog-model",
    effort: "medium",
  });
  expect(resolvedWrites).toBe(1);
  expect(f.store.execution("e")).toMatchObject({
    attempts: 2,
    configuration: { id: f.profile.id, revision: 1 },
    effectivePreferences: { model: "catalog-model", reasoningEffort: "engine-default", preferencesRevision: 1 },
    resolvedReasoningEffort: "medium",
  });
  expect(f.service.engineConfigurations.list().find((p) => p.id === f.profile.id)?.model).toBe("future-profile");
});
it("a failed resolved-effort durable write creates neither native thread nor turn and faults persistence", async () => {
  const f = await setup(),
    save = f.store.saveExecution.bind(f.store);
  vi.spyOn(f.store, "saveExecution").mockImplementation((value, run) => {
    if (value.resolvedReasoningEffort && !f.store.execution(value.id)?.resolvedReasoningEffort)
      throw Error("controlled persistence failure");
    return save(value, run);
  });
  f.service.submit({ id: "e", conversationId: "c", input: "must not submit a turn" });
  await vi.waitFor(() => expect(f.store.execution("e")?.status).toBe("failed"));
  expect(f.messages(1).some((r) => ["thread/start", "thread/resume", "turn/start"].includes(r.method))).toBe(false);
  expect(f.store.execution("e")?.resolvedReasoningEffort).toBeUndefined();
  expect(f.store.nativeThreadId("c")).toBeUndefined();
  expect(f.service.health().healthy).toBe(false);
});
it("an uncatalogued model with engine-default blocks before thread/turn and asks for manual effort", async () => {
  const f = await setup({ model: "custom/uncatalogued" });
  f.service.submit({ id: "e", conversationId: "c", input: "no guessing" });
  await vi.waitFor(() => expect(f.store.execution("e")?.status).toBe("configuration-blocked"));
  expect(f.store.execution("e")?.error).toContain("手动选择推理档位");
  expect(f.store.execution("e")).toMatchObject({ attempts: 0 });
  expect(f.store.execution("e")).not.toHaveProperty("configuration");
  expect(f.messages(1).some((r) => ["thread/start", "thread/resume", "turn/start"].includes(r.method))).toBe(false);
});
it("an explicit uncatalogued model and concrete effort reach the actual turn without a catalog whitelist", async () => {
  const f = await setup({ model: "custom/uncatalogued", effort: "minimal" });
  f.service.submit({ id: "e", conversationId: "c", input: "explicit" });
  await vi.waitFor(() => expect(f.store.execution("e")?.status).toBe("completed"));
  expect(f.messages(1).some((r) => r.method === "model/list")).toBe(false);
  expect(f.messages(1).find((r) => r.method === "turn/start")?.params).toMatchObject({
    model: "custom/uncatalogued",
    effort: "minimal",
  });
  expect(f.store.execution("e")?.resolvedReasoningEffort).toBe("minimal");
  expect(f.service.engineConfigurations.list().find((value) => value.id === f.profile.id)).toMatchObject({
    model: "catalog-model",
    reasoningEffort: "high",
    revision: 1,
  });
  expect(await readFile(join(f.root, "codex-homes/a/config.toml"), "utf8")).toContain("custom/uncatalogued");
});

it("null effort inherits profile low instead of consulting the model's medium default", async () => {
  const f = await setup({ effort: null, profileEffort: "low" });
  f.service.submit({ id: "e", conversationId: "c", input: "inherit" });
  await vi.waitFor(() => expect(f.store.execution("e")?.status).toBe("completed"));
  expect(f.messages(1).some((r) => r.method === "model/list")).toBe(false);
  expect(f.messages(1).find((r) => r.method === "turn/start")?.params).toMatchObject({ effort: "low" });
  expect(f.store.execution("e")?.effectivePreferences).toMatchObject({ reasoningEffort: "low" });
  expect(f.service.executionPreferences.read("c").reasoningEffort).toBeNull();
});

it("applies the Agent pair to existing and future sessions, preserves another Agent and frozen execution", async () => {
  const f = await setup({ model: "old-model", effort: "low" });
  f.service.submit({ id: "before", conversationId: "c", input: "before change" });
  await vi.waitFor(() => expect(f.store.execution("before")?.status).toBe("completed"));
  f.service.createAgent({ id: "other", engine: "codex" });
  f.service.setAgentConfiguration("other", f.profile.id);
  f.service.createConversation({ id: "other-chat", agentId: "other", cwd: f.root });
  const input = {
    id: "agent-options",
    agentId: "a",
    expectedRevision: 0,
    model: "new-model",
    reasoningEffort: "medium",
  };
  const receipt = f.service.executionPreferences.save(input);
  expect(f.service.executionPreferences.save(input)).toEqual(receipt);
  expect(f.service.executionPreferences.read("c")).toEqual({ revision: 2, model: null, reasoningEffort: null });
  expect(f.store.execution("before")?.effectivePreferences).toMatchObject({
    model: "old-model",
    reasoningEffort: "low",
  });
  f.service.createConversation({ id: "future", agentId: "a", cwd: f.root });
  f.service.submit({ id: "after", conversationId: "c", input: "after change" });
  f.service.submit({ id: "future-run", conversationId: "future", input: "future chat" });
  await vi.waitFor(() => expect(f.store.execution("future-run")?.status).toBe("completed"));
  expect(f.store.execution("after")?.effectivePreferences).toMatchObject({
    model: "new-model",
    reasoningEffort: "medium",
  });
  expect(f.store.execution("future-run")?.effectivePreferences).toMatchObject({
    model: "new-model",
    reasoningEffort: "medium",
  });
  expect(f.store.agents().find((a) => a.id === "other")?.executionPreferences).toBeUndefined();
  expect(f.service.engineConfigurations.list().find((value) => value.id === f.profile.id)?.model).toBe("catalog-model");
});

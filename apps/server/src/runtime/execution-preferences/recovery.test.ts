import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";
import { configureFixtureAgent } from "../engine-configuration/test-fixture.js";
const closes: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close();
});
it("restart preserves frozen preferences and paused/unknown fences without starting or replaying work", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-effective-recovery-")),
    path = join(root, "runtime.sqlite");
  let store = new RuntimeStorage(path);
  const starts = vi.fn(),
    options = {
      agentDataDirectory: join(root, "agents"),
      adapterFactory: () => ({
        id: "codex",
        capabilities: {
          changeDirectoryInSession: true,
          insertAtToolBoundary: false,
          releaseExecutionWhileWaiting: false,
        },
        start: starts,
        respondApproval: async () => {},
        respondUserInput: async () => {},
      }),
    };
  const bootstrap = new RuntimeService({ ...options, store });
  bootstrap.createAgent({ id: "a", engine: "codex" });
  configureFixtureAgent(bootstrap, "a");
  bootstrap.createConversation({ id: "c", agentId: "a", cwd: root });
  bootstrap.executionPreferences.save({
    id: "old-menu",
    conversationId: "c",
    expectedRevision: 0,
    model: "old-model",
    reasoningEffort: "low",
  });
  const configurationId = bootstrap.getAgentConfiguration("a").configurationId!;
  await bootstrap.stopOwnedExecutions();
  // Seed persisted interruption records only after normal bootstrap shutdown; no native execution ever starts here.
  store.createExecution({
    id: "queued",
    conversationId: "c",
    agentId: "a",
    input: "queued original text",
    status: "queued",
    attempts: 0,
  });
  store.createExecution({
    id: "running",
    conversationId: "c",
    agentId: "a",
    input: "running original text",
    status: "running",
    attempts: 1,
    configuration: { id: configurationId, revision: 1 },
    effectivePreferences: { model: "old-model", reasoningEffort: "low", preferencesRevision: 1 },
    resolvedReasoningEffort: "low",
  });
  store.createExecution({
    id: "retrying",
    conversationId: "c",
    agentId: "a",
    input: "retry original text",
    status: "retrying",
    attempts: 1,
    configuration: { id: configurationId, revision: 1 },
    effectivePreferences: { model: "old-model", reasoningEffort: "low", preferencesRevision: 1 },
  });
  store.close();
  store = new RuntimeStorage(path);
  const service = new RuntimeService({ ...options, store });
  closes.push(async () => {
    await service.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  service.executionPreferences.save({
    id: "new-menu",
    conversationId: "c",
    expectedRevision: 1,
    model: "new-model",
    reasoningEffort: "high",
  });
  await new Promise((resolve) => setTimeout(resolve, 25));
  expect(starts).not.toHaveBeenCalled();
  expect(store.execution("queued")).toMatchObject({ status: "paused", input: "queued original text" });
  expect(store.execution("queued")?.effectivePreferences).toBeUndefined();
  for (const id of ["running", "retrying"])
    expect(store.execution(id)).toMatchObject({
      status: "unknown",
      effectivePreferences: { model: "old-model", reasoningEffort: "low" },
    });
  expect(() => service.submit({ id: "must-not-replay", conversationId: "c", input: "new message" })).toThrow();
  expect(store.execution("must-not-replay")).toBeUndefined();
  expect(starts).not.toHaveBeenCalled();
});

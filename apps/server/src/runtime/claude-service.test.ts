import { mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { afterEach, it, expect, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "./service.js";
import { buildRuntimeApi } from "./api.js";
import type { NativeAdapter } from "@cwb/runtime-core";
import { LocalClaudeAdapter } from "@cwb/claude-runtime";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  vi.unstubAllEnvs();
});
async function setup(mode = "success") {
  vi.stubEnv("CWB_FIXTURE_MODE", mode);
  vi.stubEnv("CWB_EXPECT_CREDENTIAL_ISOLATION", "1");
  vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "parent-anthropic-token");
  vi.stubEnv("OPENAI_API_KEY", "parent-openai-key");
  vi.stubEnv("CWB_CODEX_API_KEY", "parent-codex-key");
  const root = await mkdtemp(join(tmpdir(), "cwb-claude-http-")),
    store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const codexStarted = vi.fn();
  const service = new RuntimeService({
    store,
    executable: process.execPath,
    claudeExecutable: fileURLToPath(
      new URL("../../../../packages/claude-runtime/test/fixtures/claude.mjs", import.meta.url),
    ),
    agentDataDirectory: join(root, "agents"),
    adapterFactory: (callbacks) =>
      ({
        id: "codex",
        capabilities: {
          changeDirectoryInSession: true,
          insertAtToolBoundary: false,
          releaseExecutionWhileWaiting: false,
        },
        start(request) {
          const launch = callbacks.prepareLaunch!(request);
          expect(launch.environment.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
          codexStarted();
          return { completion: Promise.resolve({ output: "codex fixture" }), cancel: async () => {} };
        },
        respondApproval: async () => {},
        respondUserInput: async () => {},
      }) satisfies NativeAdapter,
  });
  const token = "local-claude-runtime-http-fixture-token-at-least-thirty-two",
    headers = { authorization: `Bearer ${token}` },
    app = buildRuntimeApi({ service, token });
  cleanup.push(async () => {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers });
  const profileId = randomUUID();
  expect(
    (
      await post("/engine-configurations/claude", {
        id: profileId,
        name: "Claude",
        model: "claude-sonnet-4-6",
        baseUrl: "http://127.0.0.1:1",
        authentication: { kind: "api-key", key: "private-claude-service-fixture-key" },
      })
    ).statusCode,
  ).toBe(201);
  expect((await post("/agents", { id: "claude", engine: "claude" })).statusCode).toBe(201);
  expect((await post("/agents/claude/engine-configuration", { configurationId: profileId })).statusCode).toBe(200);
  expect((await post("/conversations", { id: "c", agentId: "claude", cwd: root })).statusCode).toBe(201);
  return { root, store, service, app, headers, post, profileId, codexStarted };
}
it("sends Claude its frozen prompt while omitting it from ordinary responses and retaining redacted trace material", async () => {
  const f = await setup();
  const marker = "SYNTHETIC_R24_CLAUDE";
  const prompt = marker + " private-claude-service-fixture-key";
  const saved = f.service.saveAgentDocument("claude", "prompt", f.service.agentDocuments("claude").prompt.hash, prompt);
  const start = vi.spyOn(LocalClaudeAdapter.prototype, "start");
  try {
    const first = await f.post("/conversation-starts", {
      id: "claude-first",
      conversationId: "claude-chat",
      executionId: "claude-turn",
      agentId: "claude",
      cwd: f.root,
      input: "hello",
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().conversation).not.toHaveProperty("promptSnapshot");
    f.service.saveAgentDocument("claude", "prompt", saved.hash, "new unfrozen prompt");
    await vi.waitFor(() => expect(f.store.execution("claude-turn")?.status).toBe("completed"));
    expect(start.mock.calls[0]![0].conversation.promptSnapshot?.text).toBe(prompt);
    expect((await f.app.inject({ url: "/snapshot", headers: f.headers })).body).not.toContain(marker);
    const context = await f.app.inject({
      url: "/conversations/claude-chat/traces?executionId=claude-turn&contextAttempt=1",
      headers: f.headers,
    });
    expect(context.statusCode).toBe(200);
    expect(context.json().context).toMatchObject({
      engine: "claude",
      applicationPrompt: true,
      prompt: { text: expect.stringContaining(marker) },
    });
    expect(context.body).not.toContain("private-claude-service-fixture-key");
  } finally {
    start.mockRestore();
  }
});

it("routes native approval by immutable Agent engine and exact target while retaining same-Agent FIFO and Codex independence", async () => {
  const state = await setup("approval"),
    { post, store, profileId } = state;
  await post("/executions", { id: "first", conversationId: "c", input: "first" });
  await vi.waitFor(() => expect(store.pending()).toHaveLength(1));
  const pending = store.pending()[0]!;
  expect(pending).toMatchObject({ engine: "claude", kind: "approval", method: "tool.approval", attempt: 1 });
  await post("/executions", { id: "second", conversationId: "c", input: "second" });
  expect(store.execution("second")?.status).toBe("queued");
  await post(`/engine-configurations/claude/${profileId}`, {
    expectedRevision: 1,
    name: "Updated",
    model: "claude-opus-4-6",
  });
  const codex = randomUUID();
  await post("/engine-configurations/codex", {
    id: codex,
    name: "Codex",
    model: "model",
    baseUrl: "http://127.0.0.1:1",
    reasoningEffort: "low",
    authentication: { kind: "none" },
  });
  await post("/agents", { id: "codex", engine: "codex" });
  await post("/agents/codex/engine-configuration", { configurationId: codex });
  await post("/conversations", { id: "codex-c", agentId: "codex", cwd: state.root });
  await post("/executions", { id: "codex-e", conversationId: "codex-c", input: "independent" });
  await vi.waitFor(() => expect(state.codexStarted).toHaveBeenCalledOnce());
  const response = {
    executionId: "first",
    requestId: pending.requestId,
    attempt: pending.attempt!,
    nativeTurnId: pending.nativeTurnId!,
    decision: "decline",
  };
  expect((await post("/requests/respond", { ...response, attempt: 2 })).statusCode).toBe(409);
  expect(store.pending()[0]?.state).toBe("pending");
  expect((await post("/requests/respond", response)).statusCode).toBe(200);
  await vi.waitFor(() => expect(store.execution("first")?.status).toBe("completed"));
  await vi.waitFor(() => expect(store.pending().some((value) => value.executionId === "second")).toBe(true));
  expect(store.execution("first")?.configuration).toEqual({ id: profileId, revision: 1 });
  expect(store.execution("second")?.configuration).toEqual({ id: profileId, revision: 2 });
  const next = store.pending().find((value) => value.executionId === "second")!;
  expect(
    (
      await post("/requests/respond", {
        ...response,
        executionId: "second",
        requestId: next.requestId,
        attempt: next.attempt,
        nativeTurnId: next.nativeTurnId,
        decision: "cancel",
      })
    ).statusCode,
  ).toBe(200);
  await vi.waitFor(() => expect(store.execution("second")?.status).toBe("cancelled"));
  expect(store.pending()).toHaveLength(0);
  expect((await post("/requests/respond", response)).statusCode).toBe(409);
  const snapshot = (await state.app.inject({ url: "/snapshot", headers: state.headers })).body;
  expect(snapshot).not.toContain("private-claude-service-fixture-key");
  expect(JSON.stringify(store.eventsAfter())).not.toContain("private-claude-service-fixture-key");
});
it("validates native question IDs and selection mode before durable response intent, then sends all native answers", async () => {
  const { post, store } = await setup("questions");
  await post("/executions", { id: "question", conversationId: "c", input: "ask" });
  await vi.waitFor(() => expect(store.pending()).toHaveLength(1));
  const pending = store.pending()[0]!;
  expect(pending.method).toBe("user.questions");
  expect((pending.params as { questions: Array<{ id: string }> }).questions.map((question) => question.id)).toEqual([
    "q0",
    "q1",
  ]);
  const response = {
    executionId: "question",
    requestId: pending.requestId,
    attempt: pending.attempt,
    nativeTurnId: pending.nativeTurnId,
  };
  expect(
    (await post("/requests/respond", { ...response, answers: { q0: ["Alpha", "Beta"], q1: ["Gamma"] } })).statusCode,
  ).toBe(400);
  expect(store.pending()[0]?.state).toBe("pending");
  expect(store.pending()[0]?.responseIntent).toBeUndefined();
  expect(
    (await post("/requests/respond", { ...response, answers: { q0: ["Alpha"], q1: ["Gamma", "Delta"] } })).statusCode,
  ).toBe(200);
  await vi.waitFor(() => expect(store.execution("question")?.status).toBe("completed"));
  expect(store.pending()).toHaveLength(0);
});
it("preserves Claude projections and unknown state when the executable is later unavailable", async () => {
  const { store, service, root } = await setup();
  const id = "unknown";
  await service.stopOwnedExecutions();
  store.createExecution({ id, conversationId: "c", agentId: "claude", input: "old", status: "queued", attempts: 0 });
  store.saveExecution({ ...store.execution(id)!, status: "unknown", attempts: 1, nativeTurnId: "native-turn" });
  const reopened = new RuntimeService({
    store,
    executable: process.execPath,
    agentDataDirectory: join(root, "agents"),
  });
  expect(reopened.engines().find((value) => value.id === "claude")?.available).toBe(false);
  expect(store.agents().some((value) => value.engine === "claude")).toBe(true);
  expect((await reopened.reconcile(id)).status).toBe("unknown");
  expect(() => reopened.submit({ id: "new", conversationId: "c", input: "no replay" })).toThrow("未安装");
  expect(store.execution("new")).toBeUndefined();
});

it("reports native engines unavailable on a platform without confirmed process-tree shutdown", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-unavailable-platform-")),
    store = new RuntimeStorage(join(root, "runtime.sqlite"));
  store.initializeOwnedEngineConfiguration();
  store.createAgent({ id: "stored", engine: "codex" });
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  let service!: RuntimeService;
  try {
    Object.defineProperty(process, "platform", { value: "win32" });
    service = new RuntimeService({
      store,
      executable: process.execPath,
      claudeExecutable: process.execPath,
      agentDataDirectory: join(root, "agents"),
    });
  } finally {
    Object.defineProperty(process, "platform", platform);
    cleanup.push(async () => {
      await service?.stopOwnedExecutions();
      store.close();
      await rm(root, { recursive: true, force: true });
    });
  }
  expect(service.engines().map(({ id, available }) => ({ id, available }))).toEqual([
    { id: "codex", available: false },
    { id: "claude", available: false },
  ]);
  expect(store.agents()).toEqual([{ id: "stored", engine: "codex" }]);
  expect(() => service.createAgent({ id: "new", engine: "claude" })).toThrow("Engine is not available");
});

it("uses the frozen conversation model through the existing Claude SDK CLI path without mutating its profile", async () => {
  const f = await setup(),
    audit = join(f.root, "model-cli-args.jsonl");
  vi.stubEnv("CWB_TITLE_ARGS_AUDIT", audit);
  const saved = await f.post("/conversation-execution-preferences", {
    id: "claude-model-menu",
    conversationId: "c",
    expectedRevision: 0,
    model: "claude-custom-explicit",
    reasoningEffort: null,
  });
  expect(saved.statusCode).toBe(200);
  expect(
    (await f.post("/executions", { id: "model-override", conversationId: "c", input: "existing Claude model path" }))
      .statusCode,
  ).toBe(202);
  await vi.waitFor(() =>
    expect(f.store.execution("model-override")?.status, f.store.execution("model-override")?.error).toBe("completed"),
  );
  const args = JSON.parse((await readFile(audit, "utf8")).trim().split("\n")[0]) as string[];
  expect(args).toContain("--model=claude-custom-explicit");
  expect(f.store.execution("model-override")).toMatchObject({
    configuration: { id: f.profileId, revision: 1 },
    effectivePreferences: { model: "claude-custom-explicit", reasoningEffort: null, preferencesRevision: 1 },
  });
  expect(f.service.engineConfigurations.list().find((p) => p.id === f.profileId)).toMatchObject({
    model: "claude-sonnet-4-6",
    revision: 1,
  });
  expect(f.store.execution("model-override")?.resolvedReasoningEffort).toBeUndefined();
  const originalAudit = await readFile(audit, "utf8");
  const invalid = await f.post("/conversation-execution-preferences", {
    id: "invalid-model-menu",
    conversationId: "c",
    expectedRevision: 1,
    model: "custom/invalid-claude-format",
    reasoningEffort: null,
  });
  expect(invalid.statusCode).toBe(422);
  expect(invalid.json().message).toContain("格式");
  expect(f.service.executionPreferences.read("c")).toMatchObject({ revision: 1, model: "claude-custom-explicit" });
  expect(await readFile(audit, "utf8")).toBe(originalAudit);
  expect(f.store.executions()).toHaveLength(1);
});

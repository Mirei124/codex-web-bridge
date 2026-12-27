import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { EngineFailure, EngineOutcomeUnknown, type EngineStartRequest } from "@cwb/runtime-core";
import type { CodexLaunchOptions } from "@cwb/codex-runtime";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";
import { EngineConfigurationService } from "./service.js";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  vi.unstubAllEnvs();
});
async function setup() {
  const directory = await mkdtemp(join(tmpdir(), "cwb-owned-runtime-")),
    store = new RuntimeStorage(join(directory, "runtime.sqlite"));
  const starts: Array<{
    request: EngineStartRequest;
    launch: CodexLaunchOptions;
    resolve: (value: { output?: string }) => void;
    reject: (error: unknown) => void;
  }> = [];
  let inspection: { status: string; output: string } | undefined;
  const service = new RuntimeService({
    store,
    executable: process.execPath,
    agentDataDirectory: join(directory, "agents"),
    adapterFactory: (callbacks) => ({
      id: "codex",
      capabilities: {
        changeDirectoryInSession: true,
        insertAtToolBoundary: false,
        releaseExecutionWhileWaiting: false,
      },
      start(request) {
        const launch = callbacks.prepareLaunch!(request);
        expect(store.execution(request.execution.id)?.configuration).toBeDefined();
        let resolve!: (value: { output?: string }) => void, reject!: (error: unknown) => void;
        const completion = new Promise<{ output?: string }>((ok, fail) => {
          resolve = ok;
          reject = fail;
        });
        starts.push({ request, launch, resolve, reject });
        return {
          completion,
          cancel: async () => {
            resolve({ output: "stopped" });
          },
        };
      },
      respondApproval: async () => {},
      respondUserInput: async () => {},
      inspectTurn: async (conversationId, _cwd, nativeTurnId) => {
        callbacks.prepareInspection!(conversationId, nativeTurnId);
        return inspection;
      },
    }),
  });
  const token = "local-runtime-owned-config-test-at-least-thirty-two",
    headers = { authorization: `Bearer ${token}` },
    app = buildRuntimeApi({ service, token });
  cleanup.push(async () => {
    for (const start of starts) start.resolve({});
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  const post = (url: string, payload?: object) => app.inject({ method: "POST", url, payload, headers });
  const createProfile = async (key: string) => {
    const id = randomUUID(),
      response = await post("/engine-configurations/codex", {
        id,
        name: "Owned",
        model: "model-one",
        baseUrl: "http://127.0.0.1:4567/v1",
        reasoningEffort: "high",
        authentication: { kind: "api-key", key },
      });
    expect(response.statusCode).toBe(201);
    expect(response.body).not.toContain(key);
    return id;
  };
  const createAgent = async (id: string, configurationId?: string) => {
    expect((await post("/agents", { id })).statusCode).toBe(201);
    if (configurationId)
      expect((await post(`/agents/${id}/engine-configuration`, { configurationId })).statusCode).toBe(200);
    expect((await post("/conversations", { id: `conversation-${id}`, agentId: id, cwd: directory })).statusCode).toBe(
      201,
    );
  };
  return {
    directory,
    service,
    store,
    starts,
    app,
    headers,
    post,
    createProfile,
    createAgent,
    setInspection: (value: typeof inspection) => {
      inspection = value;
    },
  };
}
it("rejects missing config before writing an execution; snapshots versions at start and keeps different Agents independent", async () => {
  const { post, createProfile, createAgent, store, starts, service } = await setup();
  await createAgent("empty");
  expect(
    (await post("/executions", { id: "not-started", conversationId: "conversation-empty", input: "hello" })).statusCode,
  ).toBe(409);
  expect(store.execution("not-started")).toBeUndefined();
  const first = await createProfile("owned-key-one"),
    second = await createProfile("owned-key-two");
  await createAgent("a", first);
  await createAgent("b", second);
  await post("/executions", { id: "first", conversationId: "conversation-a", input: "first" });
  await post("/executions", { id: "queued", conversationId: "conversation-a", input: "queued" });
  await post("/executions", { id: "parallel", conversationId: "conversation-b", input: "parallel" });
  await vi.waitFor(() => expect(starts).toHaveLength(2));
  const initial = starts.find((value) => value.request.execution.id === "first")!;
  const home = initial.launch.environment.CODEX_HOME!,
    before = await readFile(join(home, "config.toml"), "utf8");
  expect(
    (
      await post(`/engine-configurations/codex/${first}`, {
        expectedRevision: 1,
        name: "Changed",
        model: "model-two",
        baseUrl: "http://127.0.0.1:4568/v1",
        reasoningEffort: "low",
        authentication: { kind: "api-key", key: "new-owned-key" },
      })
    ).statusCode,
  ).toBe(200);
  expect(await readFile(join(home, "config.toml"), "utf8")).toBe(before);
  initial.resolve({ output: "done" });
  await vi.waitFor(() => expect(starts).toHaveLength(3));
  const queued = starts.find((value) => value.request.execution.id === "queued")!;
  expect(store.execution("first")?.configuration).toEqual({ id: first, revision: 1 });
  expect(store.execution("queued")?.configuration).toEqual({ id: first, revision: 2 });
  expect(queued.launch.model).toBe("model-two");
  expect(queued.launch.environment.CWB_CODEX_API_KEY).toBe("new-owned-key");
  expect(queued.launch.environment.CODEX_HOME).toBe(home);
  expect(starts.find((value) => value.request.execution.id === "parallel")!.launch.environment.CODEX_HOME).not.toBe(
    home,
  );
  expect(service.engineConfigurations.list().every((value) => !JSON.stringify(value).includes("owned-key"))).toBe(true);
});
it("keeps retry credentials fixed and redacts split output, errors and reconciliation; none drops inherited engine credentials", async () => {
  vi.stubEnv("OPENAI_API_KEY", "parent-key-sentinel");
  vi.stubEnv("CWB_CODEX_API_KEY", "old-key-sentinel");
  vi.stubEnv("SSH_AUTH_SOCK", "/tmp/fixture-ssh-sock");
  const { post, createProfile, createAgent, store, starts, app, headers, setInspection, service } = await setup();
  const key = "current-private-key",
    id = await createProfile(key);
  await createAgent("a", id);
  await post("/executions", { id: "e", conversationId: "conversation-a", input: "hello" });
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  starts[0]!.request.emitOutput("prefix current-");
  starts[0]!.request.emitOutput("private-key suffix");
  await post(`/engine-configurations/codex/${id}`, {
    expectedRevision: 1,
    name: "Changed",
    model: "model-two",
    baseUrl: "http://127.0.0.1:4567/v1",
    reasoningEffort: "low",
    authentication: { kind: "none" },
  });
  starts[0]!.reject(new EngineFailure(`temporary ${key}`, true));
  await vi.waitFor(() => expect(starts).toHaveLength(2));
  expect(starts[1]!.launch.environment.CWB_CODEX_API_KEY).toBe(key);
  starts[1]!.reject(new EngineOutcomeUnknown(`unknown ${key}`));
  await vi.waitFor(() => expect(store.execution("e")?.status).toBe("unknown"));
  expect(JSON.stringify((await app.inject({ url: "/snapshot", headers })).json())).not.toContain(key);
  expect(JSON.stringify((await app.inject({ url: "/events", headers })).json())).not.toContain(key);
  expect(service.engineConfigurations.store.resolve(id, 1).authentication).toEqual({ kind: "api-key", key });
  store.bindNativeTurn("e", "turn");
  setInspection({ status: "completed", output: `history ${key}` });
  expect((await post("/executions/e/reconcile", {})).statusCode).toBe(200);
  expect(store.execution("e")?.output).toBe("history [REDACTED]");
  await post("/executions", { id: "none", conversationId: "conversation-a", input: "none" });
  await vi.waitFor(() => expect(starts).toHaveLength(3));
  expect(starts[2]!.launch.environment).toMatchObject({ SSH_AUTH_SOCK: "/tmp/fixture-ssh-sock" });
  expect(starts[2]!.launch.environment.CWB_CODEX_API_KEY).toBeUndefined();
  expect(starts[2]!.launch.environment.OPENAI_API_KEY).toBeUndefined();
  expect(() => service.engineConfigurations.store.resolve(id, 1)).toThrow("配置版本不存在");
  expect(service.engineConfigurations.store.secretValues()).not.toContain(key);
});
it("guards referenced deletion, unknown fields and credential readback through the HTTP boundary", async () => {
  const { post, createProfile, createAgent, app, headers } = await setup();
  const id = await createProfile("private-key-not-public");
  await createAgent("a", id);
  expect((await app.inject({ method: "DELETE", url: `/engine-configurations/codex/${id}`, headers })).statusCode).toBe(
    409,
  );
  expect(
    (
      await post(`/engine-configurations/codex/${id}`, {
        expectedRevision: 1,
        name: "bad",
        model: "bad",
        baseUrl: "http://127.0.0.1/v1",
        hooks: { command: "never run" },
      })
    ).statusCode,
  ).toBe(400);
  expect((await app.inject({ url: "/engine-configurations", headers })).body).not.toContain("private-key-not-public");
  await post("/agents/a/engine-configuration", { configurationId: null });
  expect((await app.inject({ method: "DELETE", url: `/engine-configurations/codex/${id}`, headers })).statusCode).toBe(
    200,
  );
});

it("preserves the complete private endpoint and authentication when omitted from an HTTP edit", async () => {
  const { post, createAgent, starts } = await setup();
  const id = randomUUID(),
    baseUrl = "http://127.0.0.1:4567/provider/custom/v1",
    key = "fixture-key-preserved-on-edit";
  expect(
    (
      await post("/engine-configurations/codex", {
        id,
        name: "Original",
        model: "model-one",
        baseUrl,
        reasoningEffort: "high",
        authentication: { kind: "api-key", key },
      })
    ).statusCode,
  ).toBe(201);
  const response = await post(`/engine-configurations/codex/${id}`, {
    expectedRevision: 1,
    name: "Edited",
    model: "model-two",
    reasoningEffort: "low",
  });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({
    id,
    revision: 2,
    model: "model-two",
    endpointOrigin: "http://127.0.0.1:4567",
    authentication: "api-key",
  });
  expect(response.body).not.toContain(key);
  expect(response.body).not.toContain("/provider/custom/v1");
  await createAgent("a", id);
  expect(
    (await post("/executions", { id: "edited-profile", conversationId: "conversation-a", input: "hello" })).statusCode,
  ).toBe(202);
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  expect(starts[0]!.launch.model).toBe("model-two");
  expect(starts[0]!.launch.environment.CWB_CODEX_API_KEY).toBe(key);
  expect(await readFile(join(starts[0]!.launch.environment.CODEX_HOME!, "config.toml"), "utf8")).toContain(baseUrl);
});

it("rejects old application databases without falling back to a native home", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-old-runtime-")),
    store = new RuntimeStorage(":memory:");
  cleanup.push(async () => {
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  store.createAgent({ id: "old", engine: "codex" });
  expect(
    () => new RuntimeService({ store, executable: process.execPath, agentDataDirectory: join(directory, "agents") }),
  ).toThrow("旧版应用数据不兼容");
});

it("checks reviewed sharing and source binding, then copies private settings for only one Agent", async () => {
  const { post, createAgent, createProfile, service } = await setup();
  const secret = "fixture-shared-private-key",
    id = await createProfile(secret),
    copyId = randomUUID(),
    path = `/engine-configurations/codex/${id}`,
    shared = {
      expectedRevision: 1,
      name: "共享配置",
      model: "updated-model",
      scope: { kind: "shared", agentIds: ["a", "b"] },
    };
  await createAgent("a", id);
  await createAgent("b", id);
  await createAgent("c", id);
  expect((await post(path, { ...shared, scope: { kind: "shared", agentIds: ["a", "a"] } })).statusCode).toBe(400);
  expect((await post(path, shared)).statusCode).toBe(409);
  expect(service.engineConfigurations.list()[0]?.revision).toBe(1);
  await post("/agents/c/engine-configuration", { configurationId: null });
  expect((await post(path, shared)).json()).toMatchObject({
    revision: 2,
    model: "updated-model",
    boundAgents: [{ id: "a" }, { id: "b" }],
  });
  const copy = {
    expectedRevision: 2,
    name: "副本",
    model: "private-model",
    scope: { kind: "copy", id: copyId, agentId: "a" },
  };
  await post("/agents/a/engine-configuration", { configurationId: null });
  expect((await post(path, copy)).statusCode).toBe(409);
  expect(service.engineConfigurations.list()).toHaveLength(1);
  await post("/agents/a/engine-configuration", { configurationId: id });
  const accepted = await post(path, copy);
  expect(accepted.statusCode).toBe(200);
  expect(accepted.json()).toMatchObject({ id: copyId, revision: 1, boundAgents: [{ id: "a" }] });
  expect(accepted.body).not.toContain(secret);
  expect(service.engineConfigurations.store.resolve(copyId, 1)).toMatchObject({
    baseUrl: service.engineConfigurations.store.resolve(id, 2).baseUrl,
    authentication: { kind: "api-key", key: secret },
  });
  expect(service.getAgentConfiguration("a").configurationId).toBe(copyId);
  expect(service.getAgentConfiguration("b").configurationId).toBe(id);
  expect(service.engineConfigurations.store.resolve(id, 2).model).toBe("updated-model");
  expect((await post(path, copy)).statusCode).toBe(409);
  expect(service.engineConfigurations.list()).toHaveLength(2);
});

it("keeps a partial copy inspectable by its original ID if the binding write fails", async () => {
  const { app, headers, post, createAgent, createProfile, service, store } = await setup();
  const id = await createProfile("partial-copy-fixture-key"),
    copyId = randomUUID();
  await createAgent("a", id);
  vi.spyOn(store, "replaceAgentEngineConfiguration").mockImplementationOnce(() => {
    throw Error("fixture binding write failed");
  });
  const result = await post(`/engine-configurations/codex/${id}`, {
    expectedRevision: 1,
    name: "待核对副本",
    model: "model-copy",
    scope: { kind: "copy", id: copyId, agentId: "a" },
  });
  expect(result.statusCode).toBe(500);
  const list = await app.inject({ method: "GET", url: "/engine-configurations", headers });
  expect(list.json()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id, boundAgents: [{ id: "a" }] }),
      expect.objectContaining({ id: copyId, boundAgents: [] }),
    ]),
  );
  expect(list.body).not.toContain("partial-copy-fixture-key");
  expect(service.getAgentConfiguration("a").configurationId).toBe(id);
});

it("exposes safe ChatGPT auth import/update over HTTP and rejects expired auth before native/model launch", async () => {
  const f = await setup(),
    configPath = join(f.directory, "source.toml"),
    authPath = join(f.directory, "source-auth.json");
  const token = (exp: number) =>
    Buffer.from("{}").toString("base64url") +
    "." +
    Buffer.from(
      JSON.stringify({
        exp,
        "https://api.openai.com/auth": { chatgpt_account_id: "test-account", chatgpt_plan_type: "plus" },
      }),
    ).toString("base64url") +
    ".signature";
  const expiry = Math.floor(Date.now() / 1000) + 3600,
    firstToken = token(expiry);
  const source = (accessToken: string) =>
    JSON.stringify({
      auth_mode: "chatgpt",
      OPENAI_API_KEY: null,
      tokens: { access_token: accessToken, account_id: "test-account", refresh_token: "do-not-store-refresh" },
    });
  await writeFile(configPath, 'model="model-one"\nmodel_reasoning_effort="high"');
  await writeFile(authPath, source(firstToken));
  const preview = await f.post("/engine-configurations/codex/import-preview", { configPath, authPath });
  expect(preview.statusCode).toBe(200);
  expect(preview.json().authentication).toBe("chatgpt");
  const confirmed = await f.post("/engine-configurations/codex/import-confirm", { previewId: preview.json().id });
  expect(confirmed.statusCode).toBe(200);
  const id = confirmed.json().id;
  await f.createAgent("login", id);
  f.store.bindNativeThread("conversation-login", "unchanged-native-thread");
  const clock = vi.spyOn(Date, "now").mockReturnValue((expiry + 1) * 1000);
  try {
    await f.post("/executions", { id: "expired-auth", conversationId: "conversation-login", input: "must not launch" });
    await vi.waitFor(() => expect(f.store.execution("expired-auth")?.status).toBe("configuration-blocked"));
    expect(f.starts).toHaveLength(0);
    expect(f.store.execution("expired-auth")?.attempts).toBe(0);
    expect(f.store.nativeThreadId("conversation-login")).toBe("unchanged-native-thread");
    expect(f.store.execution("expired-auth")?.error).toContain("重新登录");
    expect(f.service.engineConfigurations.list()[0].needsReimport).toBe(true);
  } finally {
    clock.mockRestore();
  }
  f.service.engineConfigurations.store.invalidate(id, 1);
  await writeFile(authPath, source(token(expiry + 3600)));
  const updatedPreview = await f.post(`/engine-configurations/codex/${id}/auth-import-preview`, {
    authPath,
    expectedRevision: 1,
  });
  expect(updatedPreview.statusCode).toBe(200);
  const updated = await f.post(`/engine-configurations/codex/${id}/auth-import-confirm`, {
    previewId: updatedPreview.json().id,
  });
  expect(updated.statusCode).toBe(200);
  expect(updated.json()).toMatchObject({ id, revision: 2, needsReimport: false });
  expect(updated.body).not.toContain(firstToken);
  expect(f.store.nativeThreadId("conversation-login")).toBe("unchanged-native-thread");
  expect(
    (
      await f.post(`/engine-configurations/codex/${id}`, {
        expectedRevision: 2,
        name: "Keep login",
        model: "model-one",
        baseUrl: "https://third-party.invalid",
      })
    ).statusCode,
  ).toBe(400);
  expect((await f.post("/executions/expired-auth/continue-configuration")).statusCode).toBe(200);
  await vi.waitFor(() => expect(f.starts).toHaveLength(1));
  expect(f.starts[0].launch.chatgptAuth?.accountId).toBe("test-account");
  expect(f.store.execution("expired-auth")).toMatchObject({
    attempts: 1,
    configuration: { id, revision: 2 },
    input: "must not launch",
  });
  f.starts[0].resolve({ output: "logged in" });
  await vi.waitFor(() => expect(f.store.execution("expired-auth")?.status).toBe("completed"));
});
it("keeps same-Agent conversations serial with independent latest queued options and freezes started retry choices", async () => {
  const f = await setup(),
    id = await f.createProfile("profile-one-key");
  await f.createAgent("a", id);
  f.service.createConversation({ id: "second-conversation", agentId: "a", cwd: f.directory });
  f.service.executionPreferences.save({
    id: "menu-a",
    conversationId: "conversation-a",
    expectedRevision: 0,
    model: "custom/A",
    reasoningEffort: "low",
  });
  f.service.executionPreferences.save({
    id: "menu-b",
    conversationId: "second-conversation",
    expectedRevision: 0,
    model: null,
    reasoningEffort: null,
  });
  f.service.submit({ id: "a-running", conversationId: "conversation-a", input: "A text frozen" });
  f.service.submit({ id: "b-queued", conversationId: "second-conversation", input: "B text frozen" });
  await vi.waitFor(() => expect(f.starts).toHaveLength(1));
  expect(f.starts[0].launch).toMatchObject({ model: "custom/A", reasoningEffort: "low" });
  expect(f.store.execution("b-queued")).toMatchObject({ status: "queued", input: "B text frozen" });
  expect(f.store.execution("b-queued")?.effectivePreferences).toBeUndefined();
  f.service.engineConfigurations.update(id, {
    expectedRevision: 1,
    name: "Latest profile",
    model: "provider-model-two",
    reasoningEffort: "high",
    authentication: { kind: "api-key", key: "profile-two-key" },
  });
  f.service.executionPreferences.save({
    id: "menu-b-latest",
    conversationId: "second-conversation",
    expectedRevision: 1,
    model: "custom/B",
    reasoningEffort: "minimal",
  });
  f.service.executionPreferences.save({
    id: "menu-a-future",
    conversationId: "conversation-a",
    expectedRevision: 1,
    model: "future/A",
    reasoningEffort: "high",
  });
  expect(f.starts).toHaveLength(1);
  f.starts[0].resolve({ output: "A done" });
  await vi.waitFor(() => expect(f.starts).toHaveLength(2));
  expect(f.starts[1].launch).toMatchObject({ model: "custom/B", reasoningEffort: "minimal" });
  expect(f.starts[1].launch.environment.CWB_CODEX_API_KEY).toBe("profile-two-key");
  expect(f.store.execution("b-queued")).toMatchObject({
    configuration: { id, revision: 2 },
    effectivePreferences: { model: "custom/B", reasoningEffort: "minimal", preferencesRevision: 2 },
  });
  expect(f.store.execution("a-running")?.effectivePreferences).toMatchObject({
    model: "custom/A",
    reasoningEffort: "low",
  });
  f.service.engineConfigurations.update(id, {
    expectedRevision: 2,
    name: "Future profile",
    model: "future-provider-model",
    reasoningEffort: "xhigh",
    authentication: { kind: "none" },
  });
  f.service.executionPreferences.save({
    id: "menu-b-future",
    conversationId: "second-conversation",
    expectedRevision: 2,
    model: "future/B",
    reasoningEffort: "xhigh",
  });
  f.starts[1].reject(new EngineFailure("controlled text-only safe retry", true));
  await vi.waitFor(() => expect(f.starts).toHaveLength(3));
  expect(f.starts[2].launch).toMatchObject({ model: "custom/B", reasoningEffort: "minimal" });
  expect(f.starts[2].launch.environment.CWB_CODEX_API_KEY).toBe("profile-two-key");
  expect(f.store.execution("b-queued")?.configuration).toEqual({ id, revision: 2 });
  const home = f.starts[2].launch.environment.CODEX_HOME!;
  expect(await readFile(join(home, "config.toml"), "utf8")).toContain("custom/B");
  expect(f.service.engineConfigurations.list().find((p) => p.id === id)).toMatchObject({
    model: "future-provider-model",
    reasoningEffort: "xhigh",
    revision: 3,
  });
  f.starts[2].resolve({ output: "B done" });
  await vi.waitFor(() => expect(f.store.execution("b-queued")?.status).toBe("completed"));
  expect(() => f.service.changeDirectory("second-conversation", f.directory)).toThrow("会话工作目录已固定");
  const changed = f.store.conversations().find((value) => value.id === "second-conversation")!;
  expect(changed.executionPreferences).toMatchObject({ model: "future/B", reasoningEffort: "xhigh", revision: 3 });
});

it("prunes an upgraded store at startup but preserves exact unknown and unfinished title dependencies", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-config-upgrade-"));
  const configurationDirectory = join(directory, "engine-configuration");
  const legacy = new EngineConfigurationService(configurationDirectory);
  const id = randomUUID();
  const profile = {
    name: "Upgrade fixture",
    model: "fixture-model",
    baseUrl: "http://127.0.0.1:4567/v1",
  };
  const auth = (revision: number) => ({ kind: "api-key" as const, key: `fixture-credential-${revision}` });
  legacy.create({ id, ...profile, authentication: auth(1) });
  for (const previous of [1, 2, 3])
    legacy.update(id, { ...profile, expectedRevision: previous, authentication: auth(previous + 1) });
  const store = new RuntimeStorage(join(directory, "runtime.sqlite"));
  store.initializeOwnedEngineConfiguration();
  const conversation = { id: "c", agentId: "a", cwd: directory };
  const execution = { conversationId: "c", agentId: "a", input: "fixture", attempts: 1 };
  store.createAgent({ id: "a", engine: "codex" });
  store.createConversation(conversation);
  store.createExecution({ ...execution, id: "unknown", configuration: { id, revision: 2 }, status: "unknown" });
  store.createExecution({ ...execution, id: "title", configuration: { id, revision: 3 }, status: "completed" });
  const titleGeneration = {
    executionId: "title",
    state: "unknown" as const,
    startedAt: new Date().toISOString(),
    stopConfirmed: false,
  };
  store.updateConversation({ ...conversation, titleGeneration });
  const service = new RuntimeService({ store, agentDataDirectory: join(directory, "agents") });
  cleanup.push(async () => {
    await service.stopOwnedExecutions();
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  expect(service.engineConfigurations.store.versions()).toEqual(
    new Set([2, 3, 4].map((revision) => `${id}:${revision}`)),
  );
  expect(service.engineConfigurations.store.resolve(id, 2).authentication).toEqual(auth(2));
  expect(service.engineConfigurations.store.resolve(id, 3).authentication).toEqual(auth(3));
  expect(service.engineConfigurations.store.secretValues()).not.toContain(auth(1).key);

  store.saveExecution({ ...store.execution("unknown")!, status: "completed" });
  service.engineConfigurations.store.prune();
  expect(service.engineConfigurations.store.versions()).toEqual(new Set([`${id}:3`, `${id}:4`]));
  expect(() => service.engineConfigurations.remove(id)).toThrow("不能删除");
  store.updateConversation({ ...conversation, titleGeneration: { ...titleGeneration, stopConfirmed: true } });
  service.engineConfigurations.store.prune();
  expect(service.engineConfigurations.store.versions()).toEqual(new Set([`${id}:4`]));
});

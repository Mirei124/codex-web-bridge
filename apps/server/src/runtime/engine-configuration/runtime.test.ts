import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { EngineFailure, EngineOutcomeUnknown, type EngineStartRequest } from "@cwb/runtime-core";
import type { CodexLaunchOptions } from "@cwb/codex-runtime";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";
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
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers });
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
  store.bindNativeTurn("e", "turn");
  setInspection({ status: "completed", output: `history ${key}` });
  expect((await post("/executions/e/reconcile", {})).statusCode).toBe(200);
  expect(store.execution("e")?.output).toBe("history [REDACTED]");
  await post("/executions", { id: "none", conversationId: "conversation-a", input: "none" });
  await vi.waitFor(() => expect(starts).toHaveLength(3));
  expect(starts[2]!.launch.environment).toMatchObject({ SSH_AUTH_SOCK: "/tmp/fixture-ssh-sock" });
  expect(starts[2]!.launch.environment.CWB_CODEX_API_KEY).toBeUndefined();
  expect(starts[2]!.launch.environment.OPENAI_API_KEY).toBeUndefined();
  expect(service.engineConfigurations.store.resolve(id, 1).authentication).toEqual({ kind: "api-key", key });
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

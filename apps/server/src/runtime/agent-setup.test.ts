import { mkdtemp, mkdir, readFile, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "./service.js";
import { buildRuntimeApi } from "./api.js";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "cwb-agent-setup-")),
    store = new RuntimeStorage(join(root, "runtime.sqlite")),
    service = new RuntimeService({
      store,
      titleFactory: () => ({ completion: Promise.resolve({ cancelled: true }), cancel: async () => {} }),
      agentDataDirectory: join(root, "agents"),
      adapterFactory: () => ({
        id: "codex",
        capabilities: {
          changeDirectoryInSession: true,
          insertAtToolBoundary: false,
          releaseExecutionWhileWaiting: false,
        },
        respondApproval: async () => {},
        respondUserInput: async () => {},
        start: () => ({ completion: Promise.resolve({ output: "done" }), cancel: async () => {} }),
      }),
    });
  const profile = service.engineConfigurations.create({
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: "Managed",
    model: "fixture",
    baseUrl: "http://127.0.0.1:12345/v1",
    reasoningEffort: "low",
    authentication: { kind: "api-key", key: "private-setup-secret" },
  });
  const prefs = service.workbenchPreferences(),
    app = buildRuntimeApi({ service, token: "agent-setup-fixture-private-token-32" }),
    headers = { authorization: "Bearer agent-setup-fixture-private-token-32" };
  cleanup.push(async () => {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, store, service, profile, prefs, app, headers };
}
it("atomically creates configured default Agent with immutable pure receipt and no duplicate mutation", async () => {
  const f = await setup(),
    input = {
      id: "request",
      agentId: "agent",
      engine: "codex" as const,
      name: "默认助手",
      configurationId: f.profile.id,
      setDefault: true,
      expectedPreferencesRevision: 0,
    };
  const response = await f.app.inject({ method: "POST", url: "/agent-setups", headers: f.headers, payload: input });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({
    state: "accepted",
    intent: input,
    agent: { id: "agent", engine: "codex" },
    preferences: { revision: 1, defaultAgentId: "agent" },
  });
  expect(f.store.agentEngineConfiguration("agent").configurationId).toBe(f.profile.id);
  expect(f.service.workbenchPreferences().defaultAgentId).toBe("agent");
  f.service.saveWorkbenchPreferences({
    expectedRevision: 1,
    defaultAgentId: null,
    defaultCwd: f.root,
    onboardingHandled: true,
  });
  const sequence = f.store.eventsAfter(0, 1000).at(-1)?.sequence;
  for (let i = 0; i < 3; i++) {
    const receipt = await f.app.inject({ url: "/agent-setups/request", headers: f.headers });
    expect(receipt.json()).toMatchObject({ intent: input, preferences: { revision: 1, defaultAgentId: "agent" } });
    expect(receipt.body).not.toContain("private-setup-secret");
  }
  expect(f.store.eventsAfter(0, 1000).at(-1)?.sequence).toBe(sequence);
  expect(
    (
      await f.app.inject({
        method: "POST",
        url: "/agent-setups",
        headers: f.headers,
        payload: { ...input, name: "changed" },
      })
    ).statusCode,
  ).toBe(409);
  expect(f.store.agents()).toHaveLength(1);
});
it("ordinary Agent needs no provider or login; profile mismatch, stale CAS and extra fields never create a half Agent", async () => {
  const f = await setup(),
    input = {
      id: "plain",
      agentId: "plain",
      engine: "codex" as const,
      name: "普通助手",
      configurationId: null,
      setDefault: false,
    };
  expect(f.service.setupAgent(input)).toMatchObject({ state: "accepted", configurationId: null });
  expect(f.store.agentEngineConfiguration("plain").configurationId).toBeNull();
  for (const body of [
    { ...input, id: "bad", agentId: "bad", configurationId: "missing" },
    { ...input, id: "bad", agentId: "bad", setDefault: true, expectedPreferencesRevision: 10 },
  ])
    expect(
      (await f.app.inject({ method: "POST", url: "/agent-setups", headers: f.headers, payload: body })).statusCode,
    ).toBe(409);
  expect(
    (
      await f.app.inject({
        method: "POST",
        url: "/agent-setups",
        headers: f.headers,
        payload: { ...input, extra: true },
      })
    ).statusCode,
  ).toBe(400);
  expect((await f.app.inject({ url: "/agent-setups/plain?extra=true", headers: f.headers })).statusCode).toBe(400);
  expect(
    (await f.app.inject({ url: "/agent-setups/plain", headers: f.headers, payload: { extra: true } })).statusCode,
  ).toBe(400);
  expect(f.store.agents()).toHaveLength(1);
});
it("DB rollback and file failure leave no visible Agent, binding, receipt or changed defaults", async () => {
  const f = await setup(),
    input = {
      id: "failure",
      agentId: "failure",
      engine: "codex" as const,
      name: "失败助手",
      configurationId: f.profile.id,
      setDefault: true,
      expectedPreferencesRevision: 0,
    };
  vi.spyOn(f.store, "setAgentEngineConfiguration").mockImplementationOnce(() => {
    throw Error("binding persistence failed");
  });
  expect(() => f.service.setupAgent(input)).toThrow(/persistence/);
  expect(f.store.agentSetup(input.id)).toBeUndefined();
  expect(f.store.agents()).toHaveLength(0);
  expect(f.store.workbenchPreferences()).toEqual(f.prefs);
  const other = await setup();
  await mkdir(join(other.root, "agents"), { recursive: true });
  const outside = join(other.root, "outside");
  await mkdir(outside);
  await symlink(outside, join(other.root, "agents", "failure"));
  expect(() => other.service.setupAgent({ ...input, configurationId: other.profile.id })).toThrow();
  expect(other.store.agents()).toHaveLength(0);
  expect(other.store.agentSetup(input.id)).toBeUndefined();
});
it("saves initial documents and resources and defaults the first Agent inside the creation request", async () => {
  const f = await setup();
  const resource = f.service.resources.create({
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaabc",
    name: "Reference",
    transport: "http",
    url: "https://example.com/mcp",
  });
  const input = {
    id: "draft-request",
    agentId: "draft-agent",
    engine: "codex",
    name: "Draft",
    avatar: "🐱",
    configurationId: null,
    setDefault: false,
    initialPrompt: "Private prompt fixture",
    initialMemory: "Private memory fixture",
    resourceIds: [resource.id],
  };
  const submit = (payload: object) =>
    f.app.inject({ method: "POST", url: "/agent-setups", headers: f.headers, payload });
  expect((await submit({ ...input, resourceIds: ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaabd"] })).statusCode).toBe(404);
  expect(f.store.agents()).toHaveLength(0);
  const result = await submit(input);
  expect(result.statusCode).toBe(200);
  expect(result.json()).toMatchObject({
    state: "accepted",
    preferences: { defaultAgentId: input.agentId },
    intent: { avatar: input.avatar, resourceIds: [resource.id] },
    agent: { avatar: input.avatar },
  });
  expect(result.body).not.toContain("Private");
  const directory = join(f.root, "agents", input.agentId);
  expect(await readFile(join(directory, "prompt.md"), "utf8")).toBe(input.initialPrompt);
  expect(await readFile(join(directory, "memory.md"), "utf8")).toBe(input.initialMemory);
  expect(f.store.agents()[0]?.avatar).toBe(input.avatar);
  expect(f.store.agentResources(input.agentId).resourceIds).toEqual([resource.id]);
  expect((await submit(input)).statusCode).toBe(409);
  expect(f.store.agents()).toHaveLength(1);
  const subsequent = await submit({ ...input, id: "next-request", agentId: "next-agent" });
  expect(subsequent.statusCode).toBe(200);
  expect(f.service.workbenchPreferences().defaultAgentId).toBe(input.agentId);
});

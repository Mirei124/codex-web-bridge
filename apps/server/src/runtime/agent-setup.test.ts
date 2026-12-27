import { mkdtemp, mkdir, readFile, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "./service.js";
import { buildRuntimeApi } from "./api.js";
import { agentSetupReply } from "./remotes/agent-setup-reply.js";
import { exceedsSkillStageLimits } from "./resources/skill-stage.js";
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

it("defaults tools once on new Agent creation without changing the original request or explicit empty selection", async () => {
  const f = await setup();
  const previous = { id: "existing", engine: "codex", name: "Original" };
  f.service.createAgent(previous);
  const resource = f.service.resources.create({
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1",
    name: "Default MCP",
    transport: "http",
    url: "https://fixture.invalid/mcp",
  });
  const input = {
    id: "default-request",
    agentId: "new-agent",
    engine: "codex" as const,
    name: "New",
    configurationId: null,
    setDefault: false,
  };
  const result = f.service.setupAgent(input);
  expect(result).toMatchObject({ state: "accepted", intent: input });
  if (result.state !== "accepted") throw Error("expected acceptance");
  expect(result.intent).not.toHaveProperty("resourceIds");
  expect(f.store.agentResources(input.agentId)).toEqual({
    agentId: input.agentId,
    revision: 1,
    resourceIds: [resource.id],
  });
  expect(f.store.agentResources(previous.id).resourceIds).toEqual([]);
  f.service.setupAgent({ ...input, id: "explicit-empty", agentId: "empty", resourceIds: [] });
  expect(f.store.agentResources("empty").resourceIds).toEqual([]);
  f.service.createAgent({ id: "legacy-new", engine: "codex", name: "Legacy new" });
  expect(f.store.agentResources("legacy-new").resourceIds).toEqual([resource.id]);
  f.service.resources.select(input.agentId, 1, []);
  f.service.resources.create({
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab2",
    name: "Later MCP",
    transport: "http",
    url: "https://later.invalid/mcp",
  });
  expect(f.service.agentSetupReceipt(input.id)).toEqual(result);
  expect(() => f.service.setupAgent(input)).toThrow(/只读核对/);
  expect(f.store.agentResources(input.agentId).resourceIds).toEqual([]);
  expect(f.store.agentResources("legacy-new").resourceIds).toEqual([resource.id]);
});

it("enables exactly 100 defaults and keeps a larger valid catalog empty without disabling creation", async () => {
  const f = await setup();
  const ids: string[] = [];
  const add = () => {
    const id = randomUUID();
    f.service.resources.create({
      id,
      name: `Fixture MCP ${ids.length}`,
      transport: "http",
      url: "https://fixture.invalid/mcp",
    });
    ids.push(id);
  };
  for (let i = 0; i < 100; i++) add();
  const input = {
    id: "limit-100",
    agentId: "limit-100",
    engine: "codex" as const,
    name: "At limit",
    configurationId: null,
    setDefault: false,
  };
  expect(f.service.setupAgent(input)).not.toHaveProperty("resourceWarning");
  expect(f.store.agentResources(input.agentId).resourceIds).toEqual(ids);
  add();
  const next = { ...input, id: "limit-101", agentId: "limit-101" };
  expect(f.service.setupAgent(next)).toMatchObject({ state: "accepted", resourceWarning: { limit: "tool-count" } });
  expect(f.store.agentResources(next.agentId).resourceIds).toEqual([]);
  expect(f.store.agentResources(input.agentId).resourceIds).toHaveLength(100);
});

it("uses the execution Skill bundle limits and creates without defaults when the aggregate exceeds them", async () => {
  const f = await setup();
  const limit = 64 * 1024 * 1024;
  expect(exceedsSkillStageLimits(limit, 5000)).toBe(false);
  expect(exceedsSkillStageLimits(limit, 5001)).toBe(true);
  for (let index = 0; index < 5; index++) {
    const sourceRoot = join(f.root, "large-" + index);
    await mkdir(sourceRoot);
    await writeFile(
      join(sourceRoot, "SKILL.md"),
      `---
name: large-${index}
description: fixture
---
Use within limits.
`,
    );
    const payload = join(sourceRoot, "payload");
    for (let file = 0; file < 7; file++) {
      await writeFile(payload + file, "");
      await truncate(payload + file, 2 * 1024 * 1024);
    }
    f.service.resources.createSkill({ id: randomUUID(), name: `Large fixture ${index}`, sourceRoot });
  }
  const receipt = f.service.setupAgent({
    id: "budget",
    agentId: "budget",
    engine: "codex",
    name: "Over budget",
    configurationId: null,
    setDefault: false,
  });
  expect(receipt).toMatchObject({
    state: "accepted",
    resourceWarning: { skippedSkills: 0, skippedMcp: 0, duplicateSkills: 0, limit: "skill-budget" },
  });
  expect(f.store.agentResources("budget").resourceIds).toEqual([]);
});

it("validates Worker resource warning fields and never forwards unrelated values", () => {
  const agent = { id: "a", name: "Worker", engine: "codex" };
  const receipt = {
    state: "accepted",
    agent,
    configurationId: null,
    intent: {
      id: "r",
      agentId: agent.id,
      name: agent.name,
      engine: agent.engine,
      configurationId: null,
      setDefault: false,
    },
    resourceWarning: {
      skippedSkills: 2,
      duplicateSkills: 3,
      skippedMcp: 4,
      limit: "tool-count",
      secret: "never forward",
    },
  };
  expect(agentSetupReply(receipt, "r")).toMatchObject({
    resourceWarning: { skippedSkills: 2, duplicateSkills: 3, skippedMcp: 4, limit: "tool-count" },
  });
  expect(JSON.stringify(agentSetupReply(receipt, "r"))).not.toContain("never forward");
  expect(() =>
    agentSetupReply({ ...receipt, resourceWarning: { ...receipt.resourceWarning, skippedMcp: -2 } }, "r"),
  ).toThrow();
  expect(() =>
    agentSetupReply({ ...receipt, resourceWarning: { ...receipt.resourceWarning, limit: "unspecified" } }, "r"),
  ).toThrow();
  const { resourceWarning: _, ...legacy } = receipt;
  expect(agentSetupReply(legacy, "r")).toEqual(legacy);
});

it.each(["setup", "legacy"])(
  "rolls back new %s Agent and receipt if its initial resource selection cannot persist",
  async (mode) => {
    const f = await setup();
    const resource = f.service.resources.create({
      id: randomUUID(),
      name: "Default MCP",
      transport: "http",
      url: "https://fixture.invalid/mcp",
    });
    const save = vi.spyOn(f.store, "saveAgentResources").mockReturnValue(false);
    const input = {
      id: "failed-selection",
      agentId: "failed-selection",
      engine: "codex" as const,
      name: "New",
      configurationId: null,
      setDefault: false,
    };
    const create = () =>
      mode === "setup"
        ? f.service.setupAgent(input)
        : f.service.createAgent({ id: input.agentId, engine: input.engine });
    expect(create).toThrow(/Initial Agent resources/);
    expect(save).toHaveBeenCalledExactlyOnceWith(input.agentId, 0, [resource.id]);
    expect(f.store.agents()).toEqual([]);
    expect(f.service.agentSetupReceipt(input.id)).toEqual({ state: "not_found" });
    expect(f.store.agentResources(input.agentId).resourceIds).toEqual([]);
    expect(f.store.eventsAfter(0, 1000).some((event) => event.event.type === "agent.created")).toBe(false);
  },
);

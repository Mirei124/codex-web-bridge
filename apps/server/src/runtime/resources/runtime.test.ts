import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { EngineFailure, type EngineStartRequest } from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import type { CodexLaunchOptions } from "@cwb/codex-runtime";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";
import { configureFixtureAgent } from "../engine-configuration/test-fixture.js";
import { mcpSecretValues } from "./mcp-definition.js";
import { SecretOutput } from "../engine-configuration/launch.js";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "cwb-resources-http-")),
    store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const starts: Array<{
    request: EngineStartRequest;
    launch: CodexLaunchOptions;
    resolve: (value: { output?: string }) => void;
    reject: (error: unknown) => void;
  }> = [];
  const service = new RuntimeService({
    store,
    executable: process.execPath,
    agentDataDirectory: join(root, "agents"),
    adapterFactory: (callbacks) => ({
      id: "codex",
      capabilities: {
        changeDirectoryInSession: true,
        insertAtToolBoundary: false,
        releaseExecutionWhileWaiting: false,
      },
      start(request) {
        const launch = callbacks.prepareLaunch!(request);
        let resolve!: (value: { output?: string }) => void, reject!: (error: unknown) => void;
        const completion = new Promise<{ output?: string }>((ok, fail) => {
          resolve = ok;
          reject = fail;
        });
        starts.push({ request, launch, resolve, reject });
        return { completion, cancel: async () => resolve({}) };
      },
      respondApproval: async () => {},
      respondUserInput: async () => {},
    }),
  });
  service.createAgent({ id: "a", engine: "codex" });
  service.createConversation({ id: "c", agentId: "a", cwd: root });
  configureFixtureAgent(service, "a");
  const token = "local-resource-fixture-token-at-least-thirty-two",
    app = buildRuntimeApi({ service, token }),
    headers = { authorization: "Bearer " + token };
  cleanup.push(async () => {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers });
  const remove = (id: string) => app.inject({ method: "DELETE", url: "/resources/mcp/" + id, headers });
  return { root, store, service, starts, app, post, remove, headers };
}
it("freezes resources before starting, picks edits for the next execution and protects active refs after deselection", async () => {
  const { service, store, starts, post, remove, app, headers } = await setup(),
    id = randomUUID(),
    name = "r_" + id.replaceAll("-", "");
  const body = {
    id,
    name: "Fixture MCP",
    transport: "stdio",
    command: process.execPath,
    args: ["--private-argument"],
    env: { FIXTURE_TOKEN: "first-private-mcp-key", FLAG: "1" },
  };
  expect((await post("/resources/mcp", body)).statusCode).toBe(200);
  expect((await post("/resources/mcp", body)).statusCode).toBe(200);
  expect(starts).toHaveLength(0);
  expect((await post("/agents/a/resources", { expectedRevision: 0, resourceIds: [id] })).json()).toMatchObject({
    revision: 1,
    resourceIds: [id],
  });
  expect((await post("/agents/a/resources", { expectedRevision: 0, resourceIds: [] })).statusCode).toBe(409);
  service.submit({ id: "first", conversationId: "c", input: "first" });
  service.submit({ id: "second", conversationId: "c", input: "second" });
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  expect(store.execution("first")?.resources).toEqual([{ id, revision: 1 }]);
  expect(
    (
      await post("/resources/mcp/" + id + "/edit", {
        expectedRevision: 1,
        name: "Edited MCP",
        env: { FIXTURE_TOKEN: "second-private-mcp-key", FLAG: null },
      })
    ).statusCode,
  ).toBe(200);
  expect((await remove(id)).statusCode).toBe(409);
  starts[0]!.request.emitOutput("first-private-");
  starts[0]!.request.emitOutput("mcp-key 1 true");
  starts[0]!.resolve({ output: "first-private-mcp-key 1 true" });
  await vi.waitFor(() => expect(starts).toHaveLength(2));
  expect(store.execution("second")?.resources).toEqual([{ id, revision: 2 }]);
  expect(starts[1]!.launch.mcpServers?.[name]).toMatchObject({ env: { FIXTURE_TOKEN: "second-private-mcp-key" } });
  expect(starts[1]!.launch.mcpServers?.[name]).not.toHaveProperty("env.FLAG");
  service.submit({ id: "third", conversationId: "c", input: "third" });
  expect((await post("/agents/a/resources", { expectedRevision: 1, resourceIds: [] })).statusCode).toBe(200);
  expect((await remove(id)).statusCode).toBe(409);
  starts[1]!.resolve({ output: "second-private-mcp-key" });
  await vi.waitFor(() => expect(starts).toHaveLength(3));
  expect(store.execution("third")?.resources).toEqual([]);
  expect((await remove(id)).statusCode).toBe(200);
  expect((await remove(id)).statusCode).toBe(200);
  starts[2]!.resolve({});
  await vi.waitFor(() => expect(store.execution("third")?.status).toBe("completed"));
  expect(store.execution("first")?.output).toBe("[REDACTED] 1 true");
  expect(store.execution("second")?.output).toBe("[REDACTED]");
  const snapshot = (await app.inject({ url: "/snapshot", headers })).body,
    events = JSON.stringify(store.eventsAfter(0, 1000));
  for (const secret of ["first-private-mcp-key", "second-private-mcp-key", "--private-argument"]) {
    expect(snapshot).not.toContain(secret);
    expect(events).not.toContain(secret);
  }
});
it("retains omitted HTTP private fields, merges/null-deletes header updates and rejects unknown native options before schema stripping", async () => {
  const { post, service } = await setup(),
    id = randomUUID();
  expect(
    (
      await post("/resources/mcp", {
        id,
        name: "HTTP",
        transport: "http",
        url: "http://127.0.0.1:4567/private/mcp",
        headers: { Authorization: "Bearer private-http-token", "x-remove": "old" },
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (
      await post("/resources/mcp/" + id + "/edit", {
        expectedRevision: 1,
        name: "HTTP new",
        headers: { "x-remove": null, "x-new": "new" },
      })
    ).statusCode,
  ).toBe(200);
  expect(service.resources.store.resolve(id, 2)).toMatchObject({
    url: "http://127.0.0.1:4567/private/mcp",
    headers: { Authorization: "Bearer private-http-token", "x-new": "new" },
  });
  expect(service.resources.store.resolve(id, 2)).not.toHaveProperty("headers.x-remove");
  expect((await post("/resources/mcp/" + id + "/edit", { expectedRevision: 1, name: "Stale" })).statusCode).toBe(409);
  expect(
    (
      await post("/resources/mcp", {
        id: randomUUID(),
        name: "Unsafe",
        transport: "stdio",
        command: "node",
        cwd: "/tmp",
      })
    ).statusCode,
  ).toBe(400);
  const query = await post("/resources/mcp", {
    id: randomUUID(),
    name: "Query",
    transport: "http",
    url: "https://example.test/mcp?token=fixture-sensitive",
  });
  expect(query.statusCode).toBe(400);
  expect(query.body).toContain("暂不支持查询参数");
  expect(query.body).not.toContain("fixture-sensitive");
});
it("pins resource versions across explicitly safe native retries", async () => {
  const { service, starts, store, post } = await setup(),
    id = randomUUID();
  await post("/resources/mcp", {
    id,
    name: "Retry",
    transport: "stdio",
    command: process.execPath,
    env: { TOKEN: "old-private-mcp-key" },
  });
  await post("/agents/a/resources", { expectedRevision: 0, resourceIds: [id] });
  service.submit({ id: "retry", conversationId: "c", input: "retry" });
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  await post("/resources/mcp/" + id + "/edit", {
    expectedRevision: 1,
    name: "Updated",
    env: { TOKEN: "new-private-mcp-key" },
  });
  starts[0]!.reject(new EngineFailure("Controlled safe preflight failure", true));
  await vi.waitFor(() => expect(starts).toHaveLength(2));
  expect(store.execution("retry")?.resources).toEqual([{ id, revision: 1 }]);
  expect(Object.values(starts[1]!.launch.mcpServers!)[0]).toMatchObject({ env: { TOKEN: "old-private-mcp-key" } });
  starts[1]!.resolve({});
  await vi.waitFor(() => expect(store.execution("retry")?.status).toBe("completed"));
});
it("fails before invoking an adapter when the durable resource snapshot cannot be written", async () => {
  const { service, store, starts } = await setup();
  const save = vi.spyOn(store, "saveExecution").mockImplementation(() => {
    throw new Error("Controlled SQLite write failure");
  });
  try {
    service.submit({ id: "no-start", conversationId: "c", input: "no start" });
    await vi.waitFor(() => expect(service.health().healthy).toBe(false));
    expect(starts).toHaveLength(0);
  } finally {
    save.mockRestore();
  }
});
it("protects all header values and opaque env values without masking ordinary env switches, including split/overlapping keys", () => {
  const base = { id: randomUUID(), revision: 1, name: "Fixture", kind: "mcp" as const };
  expect(
    mcpSecretValues({
      ...base,
      transport: "stdio",
      command: "node",
      args: [],
      env: { FLAG: "1", ENABLED: "true", TOKEN: "1", CUSTOM: "opaque-private" },
    }),
  ).toEqual(["1", "opaque-private"]);
  const secrets = mcpSecretValues({
    ...base,
    transport: "http",
    url: "http://127.0.0.1/private",
    headers: { "x-flag": "true", Authorization: "Bearer opaque-private" },
  });
  expect(secrets).toEqual(
    expect.arrayContaining(["true", "Bearer opaque-private", "opaque-private", "http://127.0.0.1/private"]),
  );
  const output = new SecretOutput(["opaque", "opaque-private", "header-private"]);
  expect(output.push("safe opa")).toBe("safe ");
  expect(output.push("que-pri")).toBe("");
  expect(output.push("vate hea")).toBe("[REDACTED] ");
  expect(output.push("der-private end", true)).toBe("[REDACTED] end");
});
it("pins active Skill content while a queued execution refreshes the authoritative source at the same runtime path", async () => {
  const { root, service, store, post, starts } = await setup(),
    sourceRoot = join(root, "source"),
    id = randomUUID();
  await mkdir(sourceRoot);
  const original = "---\nname: fixture-skill\ndescription: Fixture\n---\nOriginal body\n";
  await writeFile(join(sourceRoot, "SKILL.md"), original);
  await post("/resources/skills", { id, name: "Skill", sourceRoot });
  await post("/agents/a/resources", { expectedRevision: 0, resourceIds: [id] });
  service.submit({ id: "first", conversationId: "c", input: "first" });
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  const first = store.execution("first")!.resources![0]!,
    path = starts[0]!.launch.skills![0]!.path;
  expect(first.contentHash).toMatch(/^[a-f0-9]{64}$/);
  await writeFile(join(sourceRoot, "SKILL.md"), original.replace("Original body", "Updated body"));
  service.submit({ id: "cancelled-queued", conversationId: "c", input: "cancel" });
  await service.cancel("cancelled-queued");
  service.submit({ id: "second", conversationId: "c", input: "second" });
  expect(await readFile(path, "utf8")).toContain("Original body");
  starts[0]!.resolve({});
  await vi.waitFor(() => expect(starts).toHaveLength(2));
  expect(starts[1]!.launch.skills![0]!.path).toBe(path);
  expect(await readFile(path, "utf8")).toContain("Updated body");
  expect(store.execution("second")!.resources![0]!.contentHash).not.toBe(first.contentHash);
  starts[1]!.resolve({});
  await vi.waitFor(() => expect(store.execution("second")?.status).toBe("completed"));
  await rm(sourceRoot, { recursive: true });
  service.submit({ id: "missing-source", conversationId: "c", input: "no fallback" });
  await vi.waitFor(() => expect(store.execution("missing-source")?.status).toBe("failed"));
  expect(starts).toHaveLength(2);
  expect(store.execution("missing-source")?.error).toMatch(/Skill.*来源|Skill 来源/);
});
it("keeps a safe retry on its original Skill hash even after source deletion, and rejects duplicate native names before selection", async () => {
  const { root, service, store, post, starts } = await setup(),
    sourceRoot = join(root, "source"),
    id = randomUUID(),
    duplicate = randomUUID();
  await mkdir(sourceRoot);
  await writeFile(join(sourceRoot, "SKILL.md"), "---\nname: fixture-skill\ndescription: Fixture\n---\nPinned body\n");
  await post("/resources/skills", { id, name: "Skill", sourceRoot });
  await post("/resources/skills", { id: duplicate, name: "Duplicate", sourceRoot });
  expect((await post("/agents/a/resources", { expectedRevision: 0, resourceIds: [id, duplicate] })).statusCode).toBe(
    409,
  );
  await post("/agents/a/resources", { expectedRevision: 0, resourceIds: [id] });
  service.submit({ id: "skill-retry", conversationId: "c", input: "retry" });
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  const original = store.execution("skill-retry")!.resources;
  await rm(sourceRoot, { recursive: true });
  starts[0]!.reject(new EngineFailure("Controlled safe preflight retry", true));
  await vi.waitFor(() => expect(starts).toHaveLength(2));
  expect(store.execution("skill-retry")?.resources).toEqual(original);
  expect(await readFile(starts[1]!.launch.skills![0]!.path, "utf8")).toContain("Pinned body");
  starts[1]!.resolve({});
  await vi.waitFor(() => expect(store.execution("skill-retry")?.status).toBe("completed"));
});

it("selects usable defaults at creation and passes only the surviving Skill and MCP to the engine", async () => {
  const { service, store, starts, root, post } = await setup();
  const skill = async (folder: string, name: string) => {
    const id = randomUUID();
    const sourceRoot = join(root, folder);
    await mkdir(sourceRoot);
    await writeFile(join(sourceRoot, "SKILL.md"), `---\nname: ${name}\ndescription: fixture\n---\nVerified skill\n`);
    expect((await post("/resources/skills", { id, name: folder, sourceRoot })).statusCode).toBe(200);
    return { id, sourceRoot };
  };
  const good = await skill("usable", "good-skill");
  const expired = await skill("removed-source", "missing-skill");
  await rm(expired.sourceRoot, { recursive: true });
  await skill("dup-a", "shared-name");
  await skill("dup-b", "shared-name");
  const working = randomUUID();
  service.resources.create({
    id: working,
    name: "Local MCP",
    transport: "stdio",
    command: process.execPath,
    args: ["--not-started"],
  });
  service.resources.create({
    id: randomUUID(),
    name: "Unavailable MCP",
    transport: "stdio",
    command: join(root, "missing-command"),
  });

  const receipt = service.setupAgent({
    id: "new-tools-request",
    agentId: "new-tools",
    name: "New tools",
    engine: "codex",
    configurationId: null,
    setDefault: false,
  });
  expect(receipt).toMatchObject({
    state: "accepted",
    resourceWarning: { skippedSkills: 1, duplicateSkills: 2, skippedMcp: 1 },
  });
  expect(JSON.stringify(receipt)).not.toMatch(/missing-command|removed-source|shared-name/);
  expect(store.agentResources("a").resourceIds).toEqual([]);
  expect(store.agentResources("new-tools").resourceIds).toEqual([good.id, working]);
  expect(starts).toHaveLength(0);
  configureFixtureAgent(service, "new-tools");
  service.createConversation({ id: "tools-conversation", agentId: "new-tools", cwd: root });
  service.submit({ id: "default-tools-execution", conversationId: "tools-conversation", input: "inspect launch" });
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  expect(store.execution("default-tools-execution")?.resources?.map((item) => item.id)).toEqual([good.id, working]);
  expect(starts[0]!.launch.skills?.map((item) => item.name)).toEqual(["good-skill"]);
  expect(starts[0]!.launch.mcpServers?.["r_" + working.replaceAll("-", "")]).toMatchObject({
    transport: "stdio",
    args: ["--not-started"],
  });
  expect(await readFile(starts[0]!.launch.skills![0]!.path, "utf8")).toContain("Verified skill");
  starts[0]!.resolve({});
});

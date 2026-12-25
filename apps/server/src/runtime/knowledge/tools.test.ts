import { appendFile, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { sharedKnowledgeChoice, sharedKnowledgeMethod, type NativeMcpServer } from "@cwb/runtime-core";
import { LocalCodexAdapter, StdioCodexTransport } from "@cwb/codex-runtime";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService, type RuntimeServiceOptions } from "../service.js";
import { configureFixtureAgent } from "../engine-configuration/test-fixture.js";
import { buildRuntimeApi } from "../api.js";
import { knowledgeMcpName } from "./tools.js";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  vi.unstubAllEnvs();
});

const codexFixture = fileURLToPath(
  new URL("../../../../../packages/codex-runtime/test/fixtures/app-server.mjs", import.meta.url),
);
const claudeFixture = fileURLToPath(
  new URL("../../../../../packages/claude-runtime/test/fixtures/claude.mjs", import.meta.url),
);

async function fixture(options: Partial<RuntimeServiceOptions> = {}) {
  const root = await mkdtemp(join(tmpdir(), "cwb-knowledge-agent-"));
  const files = join(root, "knowledge");
  await mkdir(files);
  const store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const service = new RuntimeService({
    ...options,
    store,
    agentDataDirectory: join(root, "agents"),
    knowledgeDirectory: files,
  });
  cleanup.push(async () => {
    await service.stopOwnedExecutions();
    store.close();
    await rm(root, { force: true, recursive: true });
  });
  await service.knowledgeTools.start();
  return { service, store, root, files };
}

async function prepare(f: Awaited<ReturnType<typeof fixture>>, engine: "codex" | "claude" = "codex") {
  f.service.createAgent({ id: "a", engine });
  if (engine === "codex") configureFixtureAgent(f.service, "a");
  else {
    const profile = f.service.engineConfigurations.create(
      {
        id: randomUUID(),
        name: "Fixture",
        model: "claude-sonnet-4-6",
        baseUrl: "http://127.0.0.1:1",
        authentication: { kind: "api-key", key: "fixture-key" },
      },
      "claude",
    );
    f.service.setAgentConfiguration("a", profile.id);
  }
  await f.service.projects.create({ id: "p", requestId: "create-p", name: "Fixture project", cwd: f.root });
  f.service.createConversation({ id: "c", agentId: "a", projectId: "p", cwd: f.root, title: "Fixture" });
  await writeFile(join(f.files, "pinned.md"), "# Heading\nProtocol Token\nAGENTx agent 狗狗 狗\nliteral .* marker\n");
  await writeFile(join(f.files, "unpinned.md"), "# Private marker\nProtocol Token\n");
  f.service.knowledge.pin({ id: "pinned", expectedRevision: 0, agentIds: ["a"], projectIds: ["p"], global: true });
}

it("authenticates per attempt and searches and reads the latest scoped document over actual MCP HTTP", async () => {
  let server: Extract<NativeMcpServer, { transport: "http" }> | undefined;
  let finish!: () => void;
  const completion = new Promise<{ output: string }>((resolve) => {
    finish = () => resolve({ output: "fixture" });
  });
  const f = await fixture({
    adapterFactory: (callbacks) => ({
      id: "codex",
      capabilities: {
        changeDirectoryInSession: false,
        insertAtToolBoundary: false,
        releaseExecutionWhileWaiting: false,
      },
      start(request) {
        const config = callbacks.prepareLaunch!(request).mcpServers?.[knowledgeMcpName];
        if (config?.transport === "http") server = config;
        return {
          completion,
          cancel: async () => {
            finish();
          },
        };
      },
      respondApproval: async () => {},
      respondUserInput: async () => {},
    }),
  });
  await prepare(f);
  const worker = await fixture({ groupCoordinator: false });
  expect(worker.service.connectionRole).toBe("worker");
  await writeFile(join(worker.files, "worker-only.md"), "Protocol Token");
  await mkdir(join(f.files, "guides"));
  await writeFile(join(f.files, "guides", "project.md"), "project-only needle");
  f.service.knowledge.pin({
    id: "guides/project",
    expectedRevision: 0,
    agentIds: [],
    projectIds: ["p"],
    global: false,
  });
  await symlink(join(f.files, "unpinned.md"), join(f.files, "not-readable.md"));
  f.service.submit({ id: "e", conversationId: "c", input: "use knowledge" });
  await vi.waitFor(() => expect(server).toBeDefined());
  let id = 0;
  const rpc = (method: string, params: unknown, headers: Record<string, string> = {}) =>
    fetch(server!.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...server!.headers, ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
  await rpc(
    "initialize",
    { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "bad" } },
    { origin: "http://other.invalid" },
  ).then((r) => expect(r.status).toBe(403));
  expect(
    (
      await rpc("initialize", {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      })
    ).status,
  ).toBe(200);
  const { result } = await (await rpc("tools/list", {})).json();
  const descriptors = result.tools as {
    name: string;
    description: string;
    inputSchema: { properties: { scope?: { default: string; description: string; enum: string[] } } };
  }[];
  for (const name of ["search", "read", "history"]) {
    const scope = descriptors.find((tool) => tool.name === name)?.inputSchema.properties.scope;
    expect(scope).toMatchObject({ default: "pinned", enum: ["pinned", "all"] });
    expect(scope?.description).toMatch(/without asking for separate confirmation/);
  }
  expect(descriptors.find((tool) => tool.name === "search")?.description).toMatch(/RE2 alternation/);
  expect(descriptors.find((tool) => tool.name === "read")?.description).toMatch(/keep scope=all/);
  const call = async (name: string, args: unknown) => {
    const response = await rpc("tools/call", { name, arguments: args });
    expect(response.status).toBe(200);
    const body = (await response.json()).result;
    return { error: body.isError === true, value: JSON.parse(body.content[0].text) };
  };
  expect((await call("search", { pattern: "Protocol (Token)" })).value.matches).toEqual([
    { path: "pinned.md", line: 2, text: "Protocol Token", truncated: false },
  ]);
  expect(
    (await call("search", { pattern: "token", ignoreCase: true, scope: "all" })).value.matches
      .map(({ path }: { path: string }) => path)
      .sort(),
  ).toEqual(["pinned.md", "unpinned.md"]);
  expect((await call("search", { pattern: "Protocol|needle" })).value.matches).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ path: "pinned.md" }),
      expect.objectContaining({ path: "guides/project.md" }),
    ]),
  );
  const unpinned = await call("read", { path: "unpinned.md", scope: "all" });
  expect(unpinned.error).toBe(false);
  expect((await call("history", { action: "versions", path: "unpinned.md", scope: "all" })).error).toBe(false);
  expect((await call("search", { pattern: "狗", wholeWord: true, glob: "*pinned.md" })).value.matches[0].line).toBe(3);
  expect((await call("search", { pattern: ".*", literal: true, glob: "pinned.md" })).value.matches[0].line).toBe(4);
  expect((await call("search", { pattern: "[", agentId: "wrong" })).error).toBe(true);
  expect((await call("search", { pattern: "(" })).error).toBe(true);
  expect((await call("search", { pattern: "needle", glob: "guides/**/*.md" })).value.matches).toEqual([
    { path: "guides/project.md", line: 1, text: "project-only needle", truncated: false },
  ]);
  f.service.moveConversationProject({ conversationId: "c", expectedRevision: 0, projectId: null });
  expect((await call("search", { pattern: "needle" })).value.matches).toEqual([]);
  expect((await call("read", { path: "guides/project.md", scope: "all" })).error).toBe(false);
  expect((await call("read", { path: "unpinned.md" })).error).toBe(true);
  expect((await call("read", { path: "../outside.md", scope: "all" })).error).toBe(true);
  expect((await call("read", { path: "not-readable.md", scope: "all" })).error).toBe(true);
  await writeFile(join(f.files, "pinned.md"), "# Updated\nchanged\n" + "changed\n".repeat(220));
  expect((await call("read", { path: "pinned.md", startLine: 2, endLine: 2 })).value.lines[0].text).toBe("changed");
  expect((await call("read", { path: "pinned.md" })).value).toMatchObject({ truncated: true, nextLine: 201 });
  expect((await call("search", { pattern: "changed" })).value).toMatchObject({
    truncated: true,
    matches: expect.arrayContaining([expect.anything()]),
  });
  f.store.saveAgentMemorySettings("a", '{"memory":true,"recent":false}');
  expect((await call("remember", { key: "style", conclusion: "测试结论", source: "proactive" })).error).toBe(true);
  f.store.saveAgentMemorySettings("a", '{"memory":true,"recent":false,"proactive":true}');
  const proactiveList = (await (await rpc("tools/list", {})).json()).result.tools;
  expect(proactiveList).toContainEqual(
    expect.objectContaining({
      name: "remember",
      inputSchema: expect.objectContaining({ required: ["key", "conclusion", "source"] }),
    }),
  );
  for (const conclusion of ["测试结论", "更正结果"])
    expect((await call("remember", { key: "style", conclusion, source: "proactive" })).error).toBe(false);
  const app = buildRuntimeApi({ service: f.service, token: "isolated-memory-undo-fixture-token" });
  cleanup.push(() => app.close());
  const headers = { authorization: "Bearer isolated-memory-undo-fixture-token" };
  const docs = (await app.inject({ url: "/agents/a/documents", headers })).json();
  expect(docs.memoryUndo).toEqual([
    { id: expect.any(String), key: "style", previous: expect.stringContaining("测试结论") },
  ]);
  const undo = () =>
    app.inject({
      method: "POST",
      url: "/agents/a/memory/undo",
      headers,
      payload: { key: "style", id: docs.memoryUndo[0].id },
    });
  expect((await undo()).json()).toEqual({ state: "applied", key: "style", id: docs.memoryUndo[0].id });
  expect((await undo()).statusCode).toBe(409);
  expect((await app.inject({ url: "/agents/a/documents", headers })).json().memory.text).toContain("测试结论");
  expect((await app.inject({ url: "/snapshot", headers })).body).not.toContain("测试结论");
  finish();
  await vi.waitFor(() => expect(f.store.execution("e")?.status).toBe("completed"));
  expect((await rpc("tools/list", {})).status).toBe(401);
});

it.each([
  ["codex", "primary"],
  ["claude", "primary"],
  ["codex", "worker"],
  ["claude", "worker"],
] as const)("uses memory, shared knowledge and reminders over native MCP (%s on %s)", async (engine, role) => {
  vi.stubEnv("CWB_FIXTURE_MODE", "knowledge-tools");
  const f = await fixture({
    groupCoordinator: role === "primary",
    ...(engine === "codex"
      ? {
          executable: process.execPath,
          adapterFactory: (callbacks) =>
            new LocalCodexAdapter({
              ...callbacks,
              transportFactory: (cwd) =>
                new StdioCodexTransport(process.execPath, cwd, [codexFixture, "knowledge-tools"]),
            }),
        }
      : { claudeExecutable: claudeFixture }),
  });
  expect(f.service.connectionRole).toBe(role);
  await prepare(f, engine);
  const token = "isolated-agent-memory-test-only-token";
  const app = buildRuntimeApi({ service: f.service, token });
  cleanup.push(() => app.close());
  const headers = { authorization: `Bearer ${token}` };
  const documents = (await app.inject({ method: "GET", url: "/agents/a/documents", headers })).json();
  const settings = documents["memory-settings"];
  expect(JSON.parse(settings.text)).toEqual({ memory: false, recent: false });
  const change = (expectedHash: string, text: string) =>
    app.inject({
      method: "POST",
      url: "/agents/a/documents/memory-settings",
      payload: { expectedHash, text },
      headers,
    });
  expect((await change(settings.hash, '{"memory":true,"recent":false}')).statusCode).toBe(200);
  expect((await change(settings.hash, '{"memory":false,"recent":true}')).statusCode).toBe(409);
  f.service.submit({ id: "e", conversationId: "c", input: "请记住 fixture，并创建指定文档，读取旧笔记。" });
  await vi.waitFor(
    () => {
      const execution = f.store.execution("e");
      expect(execution?.status, execution?.error).toBe("completed");
    },
    { timeout: 6000 },
  );
  const traces = f.service.tracePage("c", { executionId: "e" }).items.map(({ item }) => item);
  expect(traces.map(({ name }) => name?.split("__").at(-1)).sort()).toEqual(["read", "remember", "search", "write"]);
  expect(f.service.agentDocuments("a").memory.text).toContain("<!-- 会话 c；执行 e -->");
  const memoryPath = f.service.agentDocuments("a").paths.memory;
  await appendFile(memoryPath, "\nfixture-external-edit\n");
  const followup = "读取保存的测试结论";
  f.service.submit({ id: "following", conversationId: "c", input: followup });
  await vi.waitFor(() => expect(f.store.execution("following")?.status).toBe("completed"), { timeout: 6000 });
  expect(f.store.execution("following")?.input).toBe(followup);
  const snapshot = await app.inject({ method: "GET", url: "/snapshot", headers });
  expect(snapshot.body).not.toContain("fixture-durable-conclusion");
  expect(snapshot.body).not.toContain("fixture-external-edit");
  expect(f.service.knowledge.read("fixture-new").pins?.agentIds).toEqual(["a"]);
  expect(traces.every(({ toolKind, state }) => toolKind === "mcp" && state === "completed")).toBe(true);

  const original = "# 部署步骤\n运行原合成检查。";
  await writeFile(join(f.files, "部署步骤.md"), original);
  f.service.knowledge.pin({ id: "部署步骤", expectedRevision: 0, agentIds: [], projectIds: ["p"], global: true });
  f.service.submit({ id: "deploy", conversationId: "c", input: "把本项目的部署步骤更新为运行合成检查。" });
  await vi.waitFor(
    () => {
      const result = f.store.execution("deploy");
      expect(result?.status, result?.error).toBe("completed");
    },
    { timeout: 6000 },
  );
  expect(f.service.knowledge.read("部署步骤").text).toBe(original);
  const pending = f.store
    .pending()
    .find((item) => item.executionId === "deploy" && item.method === sharedKnowledgeMethod);
  expect(pending).toMatchObject({ conversationId: "c", state: "pending" });
  const decision = {
    requestId: pending!.requestId,
    attempt: pending!.attempt,
    nativeTurnId: pending!.nativeTurnId,
    executionId: "deploy",
    answers: { choice: [sharedKnowledgeChoice.copy] },
  };
  const chooseCopy = () => app.inject({ method: "POST", url: "/requests/respond", headers, payload: decision });
  expect((await chooseCopy()).statusCode).toBeLessThan(300);
  expect((await chooseCopy()).statusCode).toBeLessThan(300);
  expect(f.service.knowledge.read("部署步骤").text).toBe(original);
  expect(f.service.knowledge.read("部署步骤-项目副本")).toMatchObject({
    text: "# 部署步骤\n运行合成检查。",
    pins: { projectIds: ["p"], agentIds: [], global: false },
  });
  f.service.submit({ id: "daily", conversationId: "c", input: "每天早上 9 点在这个会话提醒我检查部署状态。" });
  await vi.waitFor(
    () => {
      const result = f.store.execution("daily");
      expect(result?.status, result?.error).toBe("completed");
    },
    { timeout: 6000 },
  );
  expect(f.store.cronPlans()).toMatchObject([
    {
      id: "fixture-daily",
      name: "检查部署状态",
      revision: 2,
      expression: "0 9 * * *",
      action: { type: "agent.message", payload: { conversationId: "c", input: "请检查部署状态" } },
    },
  ]);
});

it.each(["primary", "worker"] as const)(
  "binds shared writes to real source responses and keeps Agent attribution (%s)",
  async (role) => {
    let server: Extract<NativeMcpServer, { transport: "http" }> | undefined;
    let finish!: () => void;
    const completion = new Promise<{ output: string }>((resolve) => {
      finish = () => resolve({ output: "pending proposal was reported" });
    });
    const f = await fixture({
      groupCoordinator: role === "primary",
      adapterFactory: (callbacks) => ({
        id: "codex",
        capabilities: {
          changeDirectoryInSession: false,
          insertAtToolBoundary: false,
          releaseExecutionWhileWaiting: false,
        },
        start(request) {
          const config = callbacks.prepareLaunch!(request).mcpServers?.[knowledgeMcpName];
          if (config?.transport === "http") server = config;
          void callbacks.onTurnStarted?.(request.execution.id, "thread", "turn-fixture");
          return { completion, cancel: async () => finish() };
        },
        respondApproval: async () => {
          throw Error("Cannot dispatch proposal to native adapter");
        },
        respondUserInput: async () => {
          throw Error("Cannot dispatch proposal to native adapter");
        },
      }),
    });
    await prepare(f);
    f.service.submit({ id: "e", conversationId: "c", input: "请为这个项目整理共享笔记，保留其他项目的内容。" });
    await vi.waitFor(() => expect(server).toBeDefined());
    const initialized = await fetch(server!.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...server!.headers },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 0,
        method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } },
      }),
    });
    expect(initialized.status).toBe(200);
    let rpcId = 0;
    const call = async (name: string, args: unknown) => {
      const response = await fetch(server!.url, {
        method: "POST",
        headers: { "content-type": "application/json", ...server!.headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }),
      });
      expect(response.status).toBe(200);
      const rpc = await response.json();
      expect(rpc.error).toBeUndefined();
      const body = rpc.result;
      return { error: body.isError === true, value: JSON.parse(body.content[0].text) };
    };
    const write = (args: object) => call("write", args);
    const created = (
      await write({
        action: "create",
        path: "Agent 笔记.md",
        text: "# Created",
        intent: "explicit",
      })
    ).value.document;
    expect(created.pins).toMatchObject({ agentIds: ["a"], global: false, projectIds: [] });
    const appliedPin = (
      await write({
        action: "pin",
        path: created.path,
        expectedVersion: created.version,
        projectIds: ["p"],
        agentIds: [],
        global: false,
        intent: "explicit_shared",
      })
    ).value.document;
    expect(appliedPin.pins).toMatchObject({ agentIds: [], projectIds: ["p"] });
    const edited = (
      await write({
        action: "update",
        path: created.path,
        expectedVersion: appliedPin.version,
        text: "# Edited",
        intent: "project",
      })
    ).value.document;
    expect(edited.version).not.toBe(appliedPin.version);
    expect(
      (
        await write({
          action: "update",
          path: created.path,
          expectedVersion: appliedPin.version,
          text: "# stale",
          intent: "explicit",
        })
      ).value.message,
    ).toMatch(/重新读取/);
    const moved = (
      await write({
        action: "move",
        path: created.path,
        expectedVersion: edited.version,
        destination: "项目/移动.md",
        intent: "project",
      })
    ).value.document;
    expect(moved.key).toBe(created.key);
    const movedHistory = await call("history", { action: "versions", path: moved.path });
    expect(movedHistory.error).toBe(false);
    expect(await call("history", { action: "versions", key: moved.key })).toEqual(movedHistory);
    expect(await call("history", { action: "versions", key: moved.key, path: moved.path })).toEqual(movedHistory);
    const movedVersion = await call("history", { action: "version", path: moved.path, version: created.version });
    expect(movedVersion.value.version.text).toBe("# Created");
    expect(await call("history", { action: "version", key: moved.key, version: created.version })).toEqual(
      movedVersion,
    );
    expect(
      (await call("history", { action: "version", key: moved.key, version: created.version, path: created.path }))
        .error,
    ).toBe(true);
    expect((await call("history", { action: "version", key: moved.key, version: randomUUID() })).error).toBe(true);
    expect((await call("history", { action: "versions", key: randomUUID() })).error).toBe(true);
    expect((await call("history", { action: "versions", key: moved.key, hostId: "another-device" })).error).toBe(true);
    const unrelated = f.service.knowledge.read("unpinned");
    expect((await call("history", { action: "versions", key: unrelated.historyKey })).error).toBe(true);
    expect((await call("history", { action: "versions", path: "unpinned.md" })).error).toBe(true);
    expect((await call("history", { action: "versions", key: unrelated.historyKey, scope: "all" })).error).toBe(false);
    expect(
      (await call("history", { action: "versions", key: unrelated.historyKey, path: moved.path, scope: "all" })).error,
    ).toBe(true);
    f.service.createAgent({ id: "foreign", engine: "codex" });
    const pins = {
      id: unrelated.id,
      agentIds: ["foreign"],
      projectIds: [],
      global: false,
    };
    const foreignPins = f.service.knowledge.pin({ ...pins, expectedRevision: 0 });
    expect((await call("history", { action: "versions", key: unrelated.historyKey })).error).toBe(true);
    const globalPins = f.service.knowledge.pin({
      ...pins,
      global: true,
      expectedRevision: foreignPins.revision,
    });
    expect((await call("history", { action: "versions", key: unrelated.historyKey })).error).toBe(false);
    f.service.knowledge.pin({ ...pins, expectedRevision: globalPins.revision });
    expect((await call("history", { action: "versions", key: unrelated.historyKey })).error).toBe(true);
    expect(
      (await write({ action: "delete", path: moved.path, expectedVersion: moved.version, intent: "project" })).value
        .state,
    ).toBe("applied");
    expect((await call("history", { action: "trash" })).value.trash).toMatchObject([
      { key: moved.key, deletedBy: "agent", deletedByAgentId: "a" },
    ]);
    expect((await call("history", { action: "versions", path: moved.path })).error).toBe(true);
    expect(
      (await call("history", { action: "version", key: moved.key, version: created.version })).value.version.text,
    ).toBe("# Created");
    expect(
      (await write({ action: "purge", key: moved.key, expectedVersion: moved.version, intent: "explicit" })).error,
    ).toBe(true);
    const restored = (
      await write({
        action: "restore",
        key: moved.key,
        expectedVersion: moved.version,
        version: created.version,
        intent: "project",
      })
    ).value.document;
    expect(restored).toMatchObject({ key: moved.key, path: moved.path });
    expect(f.service.knowledge.read("项目/移动").text).toBe("# Created");
    expect((await call("history", { action: "versions", path: moved.path })).value.versions).toEqual(
      expect.arrayContaining([expect.objectContaining({ actor: "agent", agentId: "a", version: restored.version })]),
    );
    const beforeReuse = (
      await write({ action: "create", path: "同名.md", text: "# Original identity", intent: "explicit" })
    ).value.document;
    await rm(join(f.files, beforeReuse.path));
    expect(
      (await call("history", { action: "version", key: beforeReuse.key, version: beforeReuse.version })).value.version
        .text,
    ).toBe("# Original identity");
    expect((await call("history", { action: "trash" })).value.trash).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: beforeReuse.key, deletedBy: "external" })]),
    );
    await writeFile(join(f.files, beforeReuse.path), "# Replacement identity");
    const replacement = f.service.knowledge.read("同名");
    expect(replacement.historyKey).not.toBe(beforeReuse.key);
    expect((await call("history", { action: "versions", key: beforeReuse.key, path: beforeReuse.path })).error).toBe(
      true,
    );
    expect((await call("history", { action: "versions", path: beforeReuse.path })).error).toBe(true);
    expect((await call("history", { action: "versions", key: replacement.historyKey })).error).toBe(true);
    expect(
      (await call("history", { action: "version", key: beforeReuse.key, version: beforeReuse.version })).value.version
        .text,
    ).toBe("# Original identity");
    expect(
      (
        await call("history", {
          action: "version",
          key: replacement.historyKey,
          path: beforeReuse.path,
          version: replacement.version,
          scope: "all",
        })
      ).value.version.text,
    ).toBe("# Replacement identity");

    const shared = f.service.knowledge.read("pinned");
    const requestId = randomUUID();
    const proposal = {
      action: "update",
      path: "pinned.md",
      expectedVersion: shared.version,
      intent: "project",
      text: "# Project copy",
      copyPath: "项目专用.md",
      requestId,
    };
    for (const [patch, field] of [
      [{ expectedVersion: null }, "expectedVersion"],
      [{ text: null }, "text"],
      [{ requestId: null }, "requestId"],
      [{ copyPath: undefined }, "copyPath"],
      [{ copyPath: "../private-marker.md" }, "copyPath"],
    ] as const) {
      const result = await write({ ...proposal, ...patch });
      expect(result).toMatchObject({ error: true, value: { message: expect.stringContaining(field) } });
      expect(result.value.message).not.toContain("private-marker");
    }
    expect(await call("history", { action: "version", key: shared.historyKey })).toMatchObject({
      error: true,
      value: { message: expect.stringContaining("version") },
    });
    const missingPath = "private-path-marker.md";
    for (const [tool, args] of [
      ["history", { action: "versions", path: missingPath }],
      ["write", { action: "delete", intent: "explicit", path: missingPath, expectedVersion: shared.version }],
    ] as const) {
      const result = await call(tool, args);
      expect(result).toMatchObject({ error: true, value: { message: "知识库文档或目录不存在。" } });
      expect(result.value.message).not.toContain(missingPath);
    }
    const extra = await write({ action: "delete", intent: "explicit", path: "pinned.md", destination: "ignored.md" });
    expect(extra).toMatchObject({ error: true, value: { message: expect.stringContaining("expectedVersion") } });
    expect(extra.value.message.match(/intent/g)).toHaveLength(1);
    expect((await write({ ...proposal, confirmed: true })).error).toBe(true);
    expect((await write(proposal)).value).toMatchObject({ state: "pending", requestId });
    expect((await write(proposal)).value.state).toBe("pending");
    expect(f.service.knowledge.read("pinned").text).toBe(shared.text);
    expect((await call("write_status", { requestId })).value.state).toBe("pending");
    const approval = f.store.pending().find((pending) => pending.method === sharedKnowledgeMethod)!;
    expect(approval).toMatchObject({ conversationId: "c", requestId: `knowledge-proposal-${requestId}` });

    const token = "knowledge-write-test-token-at-least-thirty-two-chars";
    const app = buildRuntimeApi({ service: f.service, token });
    cleanup.push(() => app.close());
    const respond = (choice: string, nativeTurnId = "turn-fixture") =>
      app.inject({
        method: "POST",
        url: "/requests/respond",
        headers: { authorization: `Bearer ${token}` },
        payload: {
          executionId: "e",
          requestId: approval.requestId,
          attempt: 1,
          nativeTurnId,
          answers: { choice: [choice] },
        },
      });
    expect((await respond("伪造答复")).statusCode).toBe(400);
    expect((await respond(sharedKnowledgeChoice.copy, "stale")).statusCode).toBe(409);
    expect((await respond(sharedKnowledgeChoice.copy)).statusCode).toBeLessThan(300);
    expect((await respond(sharedKnowledgeChoice.copy)).statusCode).toBeLessThan(300);
    expect((await respond(sharedKnowledgeChoice.shared)).statusCode).toBe(409);
    expect((await call("write_status", { requestId })).value).toMatchObject({ state: "applied", path: "项目专用.md" });
    expect(f.service.knowledge.read("pinned").text).toBe(shared.text);
    expect(f.service.knowledge.read("项目专用").pins).toMatchObject({ projectIds: ["p"], agentIds: [], global: false });

    const declined = { ...proposal, text: "# Declined", requestId: randomUUID() };
    expect((await write(declined)).value.state).toBe("pending");
    const decline = f.store
      .pending()
      .find((pending) => pending.requestId === `knowledge-proposal-${declined.requestId}`)!;
    await f.service.respond("e", decline.requestId, {
      attempt: 1,
      nativeTurnId: "turn-fixture",
      answers: { choice: [sharedKnowledgeChoice.reject] },
    });
    expect((await call("write_status", { requestId: declined.requestId })).value.state).toBe("declined");

    const outdated = { ...proposal, text: "# Outdated", requestId: randomUUID() };
    expect((await write(outdated)).value.state).toBe("pending");
    expect(
      (
        await write({
          action: "update",
          path: "pinned.md",
          expectedVersion: shared.version,
          intent: "explicit_shared",
          text: "# Explicit shared",
        })
      ).value.state,
    ).toBe("applied");
    const stale = f.store
      .pending()
      .find((pending) => pending.requestId === `knowledge-proposal-${outdated.requestId}`)!;
    await expect(
      f.service.respond("e", stale.requestId, {
        attempt: 1,
        nativeTurnId: "turn-fixture",
        answers: { choice: [sharedKnowledgeChoice.shared] },
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(f.service.knowledge.read("pinned").text).toBe("# Explicit shared");

    const explicit = f.service.knowledge.read("pinned");
    const deferred = {
      ...proposal,
      expectedVersion: explicit.version,
      text: "# Confirmed shared",
      requestId: randomUUID(),
    };
    expect((await write(deferred)).value.state).toBe("pending");
    const remaining = f.store
      .pending()
      .find((pending) => pending.requestId === `knowledge-proposal-${deferred.requestId}`)!;
    finish();
    await vi.waitFor(() => expect(f.store.execution("e")?.status).toBe("completed"));
    f.store.recover();
    expect(f.store.pending().find((pending) => pending.requestId === remaining.requestId)?.state).toBe("pending");
    await f.service.respond("e", remaining.requestId, {
      attempt: 1,
      nativeTurnId: "turn-fixture",
      answers: { choice: [sharedKnowledgeChoice.shared] },
    });
    expect(f.service.knowledge.read("pinned").text).toBe("# Confirmed shared");
  },
);

it("keeps a Cron-triggered execution read-only even if an old stored run is marked as a human message", async () => {
  let config: Extract<NativeMcpServer, { transport: "http" }> | undefined;
  let finish!: () => void;
  const f = await fixture({
    adapterFactory: (callbacks) => ({
      id: "codex",
      capabilities: {
        changeDirectoryInSession: false,
        insertAtToolBoundary: false,
        releaseExecutionWhileWaiting: false,
      },
      start(request) {
        const server = callbacks.prepareLaunch!(request).mcpServers?.[knowledgeMcpName];
        if (server?.transport === "http") config = server;
        return {
          completion: new Promise<{ output: string }>((resolve) => {
            finish = () => resolve({ output: "done" });
          }),
          cancel: async () => finish(),
        };
      },
      respondApproval: async () => {},
      respondUserInput: async () => {},
    }),
  });
  await prepare(f);
  const token = "cron-knowledge-test-token-at-least-thirty-two-chars";
  const app = buildRuntimeApi({ service: f.service, token });
  cleanup.push(() => app.close());
  const post = (url: string, payload: object) =>
    app.inject({ method: "POST", url, payload, headers: { authorization: `Bearer ${token}` } });
  const agent = f.service.agentDocuments("a");
  f.service.saveAgentDocument("a", "memory-settings", agent["memory-settings"].hash, '{"memory":true,"recent":true}');
  f.service.saveAgentDocument("a", "memory", agent.memory.hash, "private-long-term-memory");
  const task = {
    id: "plan",
    name: "Cron knowledge",
    expression: "0 9 * * *",
    action: { type: "agent.message", payload: { conversationId: "c", input: "请写入知识库。" } },
  };
  expect((await post("/cron/plans", task)).statusCode).toBe(201);
  f.service.cron.start();
  const triggered = await post("/cron/plans/plan/run", { requestId: "start-cron-knowledge" });
  expect(triggered.statusCode).toBeLessThan(300);
  const { executionId, id } = triggered.json();
  await vi.waitFor(() => expect(config).toBeDefined());
  expect(f.store.execution(executionId)?.humanMessage).toBeUndefined();
  const duplicate = await post("/cron/plans/plan/run", { requestId: "start-cron-knowledge" });
  expect(duplicate.json()).toMatchObject({ id, executionId });

  let rpcId = 0;
  const rpc = async (method: string, params: unknown) => {
    const response = await fetch(config!.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...config!.headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.error).toBeUndefined();
    return body.result;
  };
  await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  const read = await rpc("tools/call", { name: "read", arguments: { path: "pinned.md", startLine: 2, endLine: 2 } });
  expect(JSON.parse(read.content[0].text).lines[0].text).toBe("Protocol Token");
  const attemptWrite = () =>
    rpc("tools/call", {
      name: "write",
      arguments: { action: "create", path: "denied.md", text: "# Must not create", intent: "explicit" },
    });
  expect(await attemptWrite()).toMatchObject({ isError: true });
  expect((await rpc("tools/list", {})).tools).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ name: "remember" })]),
  );
  const attemptRemember = () =>
    rpc("tools/call", { name: "remember", arguments: { key: "cron", conclusion: "不应写入" } });
  expect(await attemptRemember()).toMatchObject({ isError: true });
  f.store.saveExecution({ ...f.store.execution(executionId)!, humanMessage: true });
  expect(await attemptRemember()).toMatchObject({ isError: true });
  expect(f.service.agentDocuments("a").memory.text).toBe("private-long-term-memory");
  expect(await attemptWrite()).toMatchObject({ isError: true });
  expect(() => f.service.knowledge.read("denied")).toThrow();
  finish();
});

it.each([true, false])(
  "routes Agent Cron tools by actual attempt on primary=%s and requires a human Bash receipt",
  async (groupCoordinator) => {
    let endpoint: Extract<NativeMcpServer, { transport: "http" }> | undefined;
    let finish!: () => void;
    const completion = new Promise<{ output: string }>((resolve) => {
      finish = () => resolve({ output: "done" });
    });
    const f = await fixture({
      groupCoordinator,
      adapterFactory: (callbacks) => ({
        id: "codex",
        capabilities: {
          changeDirectoryInSession: false,
          insertAtToolBoundary: false,
          releaseExecutionWhileWaiting: false,
        },
        start(request) {
          const config = callbacks.prepareLaunch!(request).mcpServers?.[knowledgeMcpName];
          if (config?.transport === "http") endpoint = config;
          void callbacks.onTurnStarted?.(request.execution.id, "cron-thread", "cron-turn");
          return { completion, cancel: async () => finish() };
        },
        respondApproval: async () => {
          throw Error("Unexpected native approval");
        },
        respondUserInput: async () => {
          throw Error("Unexpected native input");
        },
      }),
    });
    await prepare(f);
    f.service.createAgent({ id: "other", engine: "codex" });
    f.service.createConversation({ id: "other-chat", agentId: "other", cwd: f.root });
    f.service.createConversation({ id: "own-chat", agentId: "a", cwd: f.root });
    f.service.submit({ id: "cron-e", conversationId: "c", input: "请每天 9 点发送提醒，另提议运行 Bash。" });
    await vi.waitFor(() => expect(endpoint).toBeDefined());
    let index = 0;
    const rpc = async (method: string, params: unknown) => {
      const response = await fetch(endpoint!.url, {
        method: "POST",
        headers: { "content-type": "application/json", ...endpoint!.headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++index, method, params }),
      });
      expect(response.status).toBe(200);
      return (await response.json()).result;
    };
    await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect((await rpc("tools/list", {})).tools.map(({ name }: { name: string }) => name)).toEqual(
      expect.arrayContaining(["cron_create", "cron_edit", "cron_save"]),
    );
    const call = async (name: string, args: unknown) => {
      const result = await rpc("tools/call", { name, arguments: args });
      return { error: result.isError === true, value: JSON.parse(result.content[0].text) };
    };
    const save = (args: object) => call("cron_save", args);
    const reminder = { name: "提醒", input: "请检查", expression: "0 9 * * *" };
    const firstReminder = await save({ ...reminder, id: "msg" });
    expect(firstReminder.value).toMatchObject({
      expression: "0 9 * * *",
      revision: 1,
      action: { type: "agent.message", payload: { conversationId: "c", input: reminder.input } },
    });
    expect(await save({ ...reminder, id: "msg" })).toEqual(firstReminder);
    expect((await save({ ...reminder, id: "msg", input: "不同提醒" })).error).toBe(true);
    expect(f.store.cronPlans().find((plan) => plan.id === "msg")?.revision).toBe(1);
    expect((await save({ ...reminder, id: "other-msg", conversationId: "other-chat", scope: "all" })).error).toBe(true);
    const explicit = { ...reminder, id: "own-msg", conversationId: "own-chat" };
    const otherOwnChat = await save(explicit);
    expect(otherOwnChat.error).toBe(false);
    expect(await save(explicit)).toEqual(otherOwnChat);
    expect((await save({ ...reminder, id: "own-msg", scope: "all" })).error).toBe(true);
    expect((await call("cron_list", {})).value.plans.map(({ id }: { id: string }) => id)).toEqual(["msg"]);
    expect((await call("cron_list", { scope: "all" })).value.plans.map(({ id }: { id: string }) => id)).toEqual([
      "msg",
      "own-msg",
    ]);
    const create = (args: object) => call("cron_create", args);
    const edit = (args: object) => call("cron_edit", args);
    const original = { ...reminder, id: "split-message" };
    const created = await create(original);
    expect(created.error).toBe(false);
    expect(await create(original)).toEqual(created);
    expect((await create({ ...original, name: "changed" })).error).toBe(true);
    expect((await create({ ...original, expectedRevision: 1 })).error).toBe(true);
    expect((await create({ ...original, id: "both-time", localAt: "2099-01-01T10:00" })).error).toBe(true);
    expect((await create({ ...original, id: "both-action", bash: { command: "printf fixture" } })).error).toBe(true);
    expect((await create({ id: "missing", name: "Missing" })).error).toBe(true);
    expect((await create({ ...original, id: "wrong-target", conversationId: "other-chat", scope: "all" })).error).toBe(
      true,
    );
    expect((await edit({ ...original, id: "missing", expectedRevision: 1 })).error).toBe(true);
    expect((await edit({ id: original.id, name: "No revision" })).error).toBe(true);
    expect((await edit({ id: original.id, expectedRevision: 1 })).error).toBe(true);
    expect((await edit({ id: original.id, expectedRevision: 1, name: original.name })).error).toBe(true);
    for (const patch of [
      { name: null, input: "Changed" },
      { input: null, name: "Changed" },
      { name: "Changed", proposalId: null },
    ])
      expect((await edit({ id: original.id, expectedRevision: 1, ...patch })).error).toBe(true);
    expect(await edit({ id: original.id, expectedRevision: 1, name: "Changed" })).toMatchObject({
      error: false,
      value: { revision: 2, name: "Changed", expression: original.expression },
    });
    expect((await edit({ id: original.id, expectedRevision: 1, name: "Stale" })).error).toBe(true);
    expect((await create(original)).error).toBe(true);
    expect((await call("cron_set_state", { id: original.id, state: "delete" })).error).toBe(false);
    expect((await edit({ id: original.id, expectedRevision: 2, name: "Deleted" })).error).toBe(true);
    expect((await create(original)).error).toBe(true);
    const propose = { id: "shell", name: "Shell", expression: "0 9 * * *", bash: { command: "printf visible" } };
    expect((await save({ ...propose, proposalId: "declined", approved: true })).error).toBe(true);
    expect((await save({ ...propose, proposalId: "declined" })).value.state).toBe("pending");
    expect(f.store.cronPlans().find((plan) => plan.id === "shell")).toBeUndefined();
    expect(() => f.service.cron.runNow("shell", "illegal", 1)).toThrow("不存在");
    const token = "cron-management-isolated-test-token-012345";
    const app = buildRuntimeApi({ service: f.service, token });
    cleanup.push(() => app.close());
    const respond = (id: string, choice: string, reason?: string) =>
      app.inject({
        method: "POST",
        url: "/requests/respond",
        headers: { authorization: `Bearer ${token}` },
        payload: {
          executionId: "cron-e",
          requestId: "cron-bash-proposal-" + id,
          attempt: 1,
          nativeTurnId: "cron-turn",
          answers: { choice: [choice], ...(reason ? { reason: [reason] } : {}) },
        },
      });
    const splitBash = { ...propose, id: "split-shell", proposalId: "split-create" };
    expect((await create({ ...splitBash, proposalId: undefined })).value).toMatchObject({
      message: expect.stringContaining("proposalId"),
    });
    const pending = await create(splitBash);
    expect(pending.value.state).toBe("pending");
    expect(await create(splitBash)).toEqual(pending);
    expect((await create({ ...splitBash, bash: { command: "printf changed" } })).error).toBe(true);
    expect(f.store.cronPlans().find((plan) => plan.id === splitBash.id)).toBeUndefined();
    expect((await respond("split-create", "approve")).statusCode).toBeLessThan(300);
    expect((await create(splitBash)).value.state).toBe("approved");
    const bashEdit = { id: splitBash.id, expectedRevision: 1, bash: { command: "printf changed" } };
    expect((await edit(bashEdit)).value).toMatchObject({ message: expect.stringContaining("proposalId") });
    expect((await edit({ ...bashEdit, proposalId: "split-edit" })).value.state).toBe("pending");
    expect(f.store.cronPlans().find((plan) => plan.id === splitBash.id)?.action.payload.command).toBe("printf visible");
    expect((await respond("split-edit", "approve")).statusCode).toBeLessThan(300);
    expect(f.store.cronPlans().find((plan) => plan.id === splitBash.id)).toMatchObject({
      revision: 2,
      action: { payload: { command: "printf changed" } },
    });
    expect((await respond("declined", "approve", "wrong")).statusCode).toBe(400);
    expect((await respond("declined", "decline", "try again")).statusCode).toBeLessThan(300);
    expect((await call("cron_proposal_status", { id: "declined" })).value).toMatchObject({
      state: "declined",
      reason: "try again",
    });
    expect((await save({ ...propose, proposalId: "approved" })).value.state).toBe("pending");
    expect((await respond("approved", "approve")).statusCode).toBeLessThan(300);
    expect((await respond("approved", "approve")).statusCode).toBeLessThan(300);
    expect(f.store.cronPlans().find((plan) => plan.id === "shell")).toMatchObject({ enabled: true, revision: 1 });
    expect(
      (await save({ id: "shell", proposalId: "change", expectedRevision: 1, bash: { command: "printf changed" } }))
        .value.state,
    ).toBe("pending");
    expect(f.store.cronPlans().find((plan) => plan.id === "shell")?.action.payload.command).toBe("printf visible");
    expect((await call("cron_set_state", { id: "shell", state: "pause" })).error).toBe(false);
    expect((await respond("change", "approve")).statusCode).toBe(409);
    expect((await call("cron_proposal_status", { id: "change" })).value.state).toBe("invalid");
    expect((await save({ id: "shell", expectedRevision: 1, bash: { timeoutSeconds: 60 } })).value.revision).toBe(2);
    const oldRun = f.service.cron.runNow("shell", "old-frozen", 2);
    expect(
      (
        await save({
          id: "shell",
          proposalId: "fresh",
          expectedRevision: 2,
          expression: "0 10 * * *",
          bash: { command: "printf changed" },
        })
      ).value.state,
    ).toBe("pending");
    expect((await respond("fresh", "approve")).statusCode).toBeLessThan(300);
    expect(f.store.cronPlans().find((plan) => plan.id === "shell")).toMatchObject({
      revision: 3,
      enabled: false,
      expression: "0 10 * * *",
    });
    f.service.cron.start();
    await vi.waitFor(() =>
      expect(f.store.cronRun(oldRun.id)).toMatchObject({
        state: "completed",
        planRevision: 2,
        bash: { attempts: [{ output: "visible" }] },
      }),
    );
    finish();
  },
);

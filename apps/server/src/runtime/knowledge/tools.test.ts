import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import type { NativeMcpServer } from "@cwb/runtime-core";
import { LocalCodexAdapter, StdioCodexTransport } from "@cwb/codex-runtime";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService, type RuntimeServiceOptions } from "../service.js";
import { configureFixtureAgent } from "../engine-configuration/test-fixture.js";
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
  finish();
  await vi.waitFor(() => expect(f.store.execution("e")?.status).toBe("completed"));
  expect((await rpc("tools/list", {})).status).toBe(401);
});

it.each([
  ["codex", "primary"],
  ["claude", "primary"],
  ["codex", "worker"],
  ["claude", "worker"],
] as const)("registers read-only tools and persists both native MCP traces (%s on %s)", async (engine, role) => {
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
  f.service.submit({ id: "e", conversationId: "c", input: "fixture protocol" });
  await vi.waitFor(
    () => {
      const execution = f.store.execution("e");
      expect(execution?.status, execution?.error).toBe("completed");
    },
    { timeout: 6000 },
  );
  const traces = f.service.tracePage("c", { executionId: "e" }).items.map(({ item }) => item);
  expect(traces.map(({ name }) => name?.split("__").at(-1)).sort()).toEqual(["read", "search"]);
  expect(traces.every(({ toolKind, state }) => toolKind === "mcp" && state === "completed")).toBe(true);
});

import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import type { BrowserHostPort, BrowserHumanRequest, BrowserHumanReceipt, EngineStartRequest } from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";
import { configureFixtureAgent } from "../engine-configuration/test-fixture.js";
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "cwb-ready-"));
  let store = new RuntimeStorage(join(dir, "runtime.sqlite"));
  const starts: { request: EngineStartRequest; finish(value: { output?: string; cancelled?: boolean }): void }[] = [];
  const human = vi.fn(async (request: BrowserHumanRequest): Promise<BrowserHumanReceipt> => ({
    ...request,
    state: "applied",
  }));
  const control = vi.fn(async (request) => ({ ...request, state: "applied" as const }));
  const host: BrowserHostPort = {
    instanceId: "host",
    human,
    grant: control,
    fence: control,
    finish: control,
    inspect: control,
    close: async () => {},
  };
  const make = () =>
    new RuntimeService({
      store,
      agentDataDirectory: join(dir, "agents"),
      executable: process.execPath,
      browserHost: host,
      adapterFactory: () => ({
        id: "codex",
        capabilities: {
          changeDirectoryInSession: true,
          insertAtToolBoundary: false,
          releaseExecutionWhileWaiting: false,
        },
        start(request) {
          let finish!: (typeof starts)[number]["finish"];
          const completion = new Promise<{ output?: string; cancelled?: boolean }>((resolve) => {
            finish = resolve;
          });
          starts.push({ request, finish });
          return { completion, cancel: async () => finish({ cancelled: true }) };
        },
        async respondApproval() {},
        async respondUserInput() {},
        async inspectTurn() {
          return undefined;
        },
      }),
    });
  let service = make();
  for (const id of ["a", "b"]) {
    service.createAgent({ id, engine: "codex" });
    configureFixtureAgent(service, id);
  }
  for (const id of ["c", "recent"]) service.createConversation({ id, agentId: "a", cwd: dir });
  service.createConversation({ id: "other-agent", agentId: "b", cwd: dir });
  cleanup.push(async () => {
    for (const start of starts) start.finish({});
    await service.stopOwnedExecutions();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const open = () => service.browsers.openHumanSession("a", { sessionId: "manual", expectedRevision: 0 });
  const close = (options?: import("@cwb/runtime-core").BrowserHumanReturnInput) =>
    service.browsers.closeHumanSession("a", {
      sessionId: "manual",
      requestId: "handoff",
      expectedRevision: 2,
      handoff: true,
      ...options,
    });
  return {
    get store() {
      return store;
    },
    get service() {
      return service;
    },
    starts,
    human,
    open,
    close,
    async restart() {
      for (const start of starts) start.finish({});
      await service.stopOwnedExecutions();
      store.close();
      store = new RuntimeStorage(join(dir, "runtime.sqlite"));
      service = make();
      service.startBrowserContinuations();
    },
  };
}
it("freezes the currently running conversation at click time and admits once behind existing FIFO", async () => {
  const f = await fixture();
  await f.open();
  f.service.submit({ id: "active", conversationId: "c", input: "hold" });
  await vi.waitFor(() => expect(f.starts).toHaveLength(1));
  f.service.submit({ id: "queued", conversationId: "recent", input: "first" });
  const result = await f.close();
  expect(result.handoff?.conversationId).toBe("c");
  expect(f.store.execution(result.handoff!.executionId)).toMatchObject({ status: "queued", conversationId: "c" });
  expect(f.starts).toHaveLength(1);
  await f.close();
  f.service.startBrowserContinuations();
  expect(f.store.executions().filter((e) => e.id === result.handoff!.executionId)).toHaveLength(1);
  expect(f.human).toHaveBeenCalledTimes(2);
  f.starts[0]!.finish({});
  await vi.waitFor(() => expect(f.starts).toHaveLength(2));
  expect(f.starts[1]!.request.execution.id).toBe("queued");
  f.starts[1]!.finish({});
  await vi.waitFor(() => expect(f.starts).toHaveLength(3));
  expect(f.starts[2]!.request.execution.id).toBe(result.handoff!.executionId);
});
it("retains a frozen target through uncertain release and admits only after inspect confirms", async () => {
  const f = await fixture();
  await f.open();
  f.human.mockRejectedValueOnce(Error("lost ACK"));
  const result = await f.close();
  expect(result.phase).toBe("unknown");
  expect(result.handoff?.conversationId).toBe("recent");
  expect(f.store.execution(result.handoff!.executionId)).toBeUndefined();
  f.service.submit({ id: "later", conversationId: "c", input: "new active" });
  await vi.waitFor(() => expect(f.starts).toHaveLength(1));
  await f.close();
  expect(f.human).toHaveBeenCalledTimes(2);
  await f.service.browsers.inspectHumanSession("a", "manual");
  expect(f.store.execution(result.handoff!.executionId)?.conversationId).toBe("recent");
  expect(f.human).toHaveBeenCalledTimes(3);
});
it("recovers a confirmed release before admission across SQLite reopen without duplicate delivery", async () => {
  const f = await fixture();
  await f.open();
  f.service.setAgentConfiguration("a", null);
  const result = await f.close();
  expect(result.phase).toBe("closed");
  expect(f.store.execution(result.handoff!.executionId)).toBeUndefined();
  await f.restart();
  configureFixtureAgent(f.service, "a");
  f.service.startBrowserContinuations();
  await vi.waitFor(() => expect(f.store.execution(result.handoff!.executionId)).toBeDefined());
  await f.restart();
  f.service.startBrowserContinuations();
  expect(f.store.executions().filter((e) => e.id === result.handoff!.executionId)).toHaveLength(1);
});
it("records no-target for an Agent without conversation records and never selects another Agent", async () => {
  const f = await fixture();
  f.service.createAgent({ id: "empty", engine: "codex" });
  await f.service.browsers.openHumanSession("empty", { sessionId: "empty-manual", expectedRevision: 0 });
  const result = await f.service.browsers.closeHumanSession("empty", {
    sessionId: "empty-manual",
    requestId: "empty-close",
    expectedRevision: 2,
    handoff: true,
    details: { note: "没有会话，不应保存", position: "https://example.test/" },
  });
  expect(result.handoff?.details).toBeUndefined();
  expect(result.handoff?.conversationId).toBeUndefined();
  expect(f.service.browsers.snapshot("empty").humanHandoff?.state).toBe("no-target");
  expect(f.store.executions()).toHaveLength(0);
});
it("notifies only the group member privately, preserves the human epoch, and posts its reply to the group", async () => {
  const f = await fixture();
  await f.service.groupTools.start();
  f.service.groups.create({
    id: "g",
    name: "group",
    members: [
      { id: "m", agentId: "a", conversationId: "gc", cwd: tmpdir() },
      { id: "peer", agentId: "b", conversationId: "gb", cwd: tmpdir() },
    ],
  });
  f.service.groups.post("g", { id: "human", text: "task", mentions: ["m"] });
  f.service.groups.tick();
  await vi.waitFor(() => expect(f.starts).toHaveLength(1));
  const epoch = f.store.groups.group("g")!.rounds!.epochId;
  const sourceExecution = f.starts[0].request.execution;
  const privateAnswer = "structured-answer-kept-in-source-session";
  const privateToolId = "tool-trace-kept-in-source-session";
  f.store.savePending({
    executionId: sourceExecution.id,
    conversationId: "gc",
    requestId: "private-structured-input",
    attempt: 1,
    nativeTurnId: "private-native-turn",
    method: "item/tool/requestUserInput",
    kind: "input",
    params: { privateAnswer },
  });
  f.store.resolvePending(sourceExecution.id, "private-structured-input");
  f.store.saveToolCompletion({
    type: "tool.completed",
    toolId: privateToolId,
    toolKind: "tool",
    outcome: "completed",
    executionId: sourceExecution.id,
    conversationId: "gc",
    attempt: 1,
    nativeTurnId: "private-native-turn",
    nativeThreadId: "private-native-thread",
  });
  const publicBefore = f.store.groups.messages("g");
  await f.open();
  const details = { note: "页面已打开", position: "https://example.test/orders" };
  const result = await f.close({ details });
  expect(result.handoff?.conversationId).toBe("gc");
  expect(f.store.groups.messages("g")).toEqual(publicBefore);
  f.starts[0]!.finish({ output: "first" });
  await vi.waitFor(() => expect(f.store.execution(f.starts[0]!.request.execution.id)?.status).toBe("completed"));
  f.service.setAgentConfiguration("a", null);
  f.service.groups.tick();
  f.service.groups.tick();
  expect(f.store.execution(result.handoff!.executionId)).toBeUndefined();
  expect(f.store.groups.delivery(result.handoff!.groupDeliveryId!)?.state).toBe("pending");
  configureFixtureAgent(f.service, "a");
  f.service.groups.tick();
  await vi.waitFor(() => expect(f.starts).toHaveLength(2));
  const notice = f.starts[1]!.request.execution;
  expect(notice.conversationId).toBe("gc");
  expect(JSON.parse(notice.input)).toMatchObject({
    type: "browser-ready",
    page: details,
    notice: expect.stringContaining("浏览器已可用"),
  });
  const groupRpc = async (start: (typeof f.starts)[number]) => {
    const server = f.service.groupTools.compose(start.request, {}, []).mcpServers.cwb_internal_group;
    if (server.transport !== "http") throw new Error("Expected HTTP");
    const rpc = async (method: string, params: object = {}) => {
      const response = await fetch(server.url, {
        method: "POST",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      expect(response.status).toBe(200);
      return (await response.json()).result;
    };
    await rpc("initialize", { protocolVersion: "2025-11-25" });
    return rpc;
  };
  const privateTools = await groupRpc(f.starts[1]!);
  expect((await privateTools("tools/list")).tools.map((tool: { name: string }) => tool.name)).not.toContain("history");
  expect(f.store.groups.group("g")!.rounds!.epochId).toBe(epoch);
  f.starts[1]!.finish({ output: "browser ready reply" });
  await vi.waitFor(() => expect(f.store.execution(notice.id)?.status).toBe("completed"));
  f.service.groups.tick();
  expect(
    f.store.groups
      .messages("g")
      .filter((m) => m.author !== "system")
      .map((m) => m.text),
  ).toEqual(["task", "first", "browser ready reply"]);
  expect(f.store.groups.deliveries("g").filter((d) => d.memberId === "peer")).toHaveLength(0);
  f.service.groups.post("g", { id: "peer-turn", text: "check history", mentions: ["peer"] });
  f.service.groups.tick();
  await vi.waitFor(() => expect(f.starts).toHaveLength(3));
  const peerTools = await groupRpc(f.starts[2]!);
  for (const keyword of [details.note, details.position, privateAnswer, privateToolId]) {
    const result = await peerTools("tools/call", { name: "history", arguments: { keyword } });
    expect(JSON.parse(result.content[0].text)).toEqual({ messages: [] });
  }
});

it("requires confirmation when the displayed target changes and rejects another Agent even as the old target", async () => {
  const f = await fixture();
  await f.open();
  expect(f.service.browsers.snapshot("a").humanReturnTarget?.conversationId).toBe("recent");
  f.service.submit({ id: "new-active", conversationId: "c", input: "working" });
  await vi.waitFor(() => expect(f.starts).toHaveLength(1));
  expect(f.service.browsers.snapshot("a").humanReturnTarget?.conversationId).toBe("c");
  const details = { note: "检查后的备注", position: "https://example.test/path" };
  expect(() => f.close({ targetConversationId: "recent", details })).toThrow(/目标已变化/);
  expect(() => f.close({ targetConversationId: "other-agent", previousTarget: true, details })).toThrow(/不可用/);
  const closed = await f.close({ targetConversationId: "recent", previousTarget: true, details });
  expect(closed.handoff).toMatchObject({ conversationId: "recent", details });
  expect((await f.close({ targetConversationId: "recent", previousTarget: true, details })).handoff).toEqual(
    closed.handoff,
  );
  expect(() =>
    f.close({ targetConversationId: "recent", previousTarget: true, details: { note: "changed" } }),
  ).toThrow();
});

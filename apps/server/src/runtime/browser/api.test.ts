import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import type {
  BrowserHostPort,
  BrowserControlRequest,
  EngineStartRequest,
  BrowserCommandRequest,
  BrowserCommandReceipt,
} from "@cwb/runtime-core";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";
import { BrowserToolCommands, type BrowserToolScope } from "./tool-commands.js";
import { configureFixtureAgent } from "../engine-configuration/test-fixture.js";
const token = "browser-local-test-token-at-least-thirty-two";
const headers = { authorization: `Bearer ${token}` };
const localBrowserControlCapability = "b".repeat(43);
const ownedHeaders = { ...headers, "x-cwb-local-browser-control": localBrowserControlCapability };
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function setup(withHost = true, withCommands = false) {
  const directory = await mkdtemp(join(tmpdir(), "cwb-browser-api-"));
  const store = new RuntimeStorage(join(directory, "runtime.sqlite"));
  const starts: { request: EngineStartRequest; resolve(value: { output?: string; cancelled?: boolean }): void }[] = [];
  const receipt = (request: BrowserControlRequest) => ({
    ...request,
    state: "applied" as const,
    generation: request.generation ?? "gen",
  });
  const runCommand = vi.fn(async (request: BrowserCommandRequest): Promise<BrowserCommandReceipt> => ({
    id: request.id,
    generation: request.generation,
    state: "applied",
    result:
      request.command.kind === "fill"
        ? { kind: "json", data: { filled: request.command.ref } }
        : { kind: "json", data: { refs: {} }, snapshotId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" },
  }));
  const inspectCommand = vi.fn(async (request: BrowserCommandRequest): Promise<BrowserCommandReceipt> => ({
    id: request.id,
    generation: request.generation,
    state: "unknown",
  }));
  const host = {
    instanceId: "desktop-host",
    ...(withCommands ? { runCommand, inspectCommand } : {}),
    grant: vi.fn(async (request) => receipt(request)),
    fence: vi.fn(async (request) => receipt(request)),
    finish: vi.fn(async (request) => receipt(request)),
    inspect: vi.fn(async (request) => receipt(request)),
    human: vi.fn(async (request: import("@cwb/runtime-core").BrowserHumanRequest) => ({
      ...request,
      state: "applied" as const,
    })),
    close: vi.fn(async () => undefined),
  } satisfies BrowserHostPort;
  const service = new RuntimeService({
    store,
    agentDataDirectory: join(directory, "agents"),
    browserHost: withHost ? host : undefined,
    executable: process.execPath,
    adapterFactory: () => ({
      id: "codex",
      capabilities: {
        changeDirectoryInSession: true,
        insertAtToolBoundary: false,
        releaseExecutionWhileWaiting: false,
      },
      start(request) {
        let resolve!: (value: { output?: string; cancelled?: boolean }) => void;
        const completion = new Promise<{ output?: string; cancelled?: boolean }>((ok) => {
          resolve = ok;
        });
        starts.push({ request, resolve });
        return { completion, cancel: async () => resolve({ cancelled: true }) };
      },
      async respondApproval() {},
      async respondUserInput() {},
    }),
  });
  service.createAgent({ id: "a", engine: "codex" });
  configureFixtureAgent(service, "a");
  service.createConversation({ id: "c1", agentId: "a", cwd: directory });
  service.createConversation({ id: "c2", agentId: "a", cwd: directory });
  const app = buildRuntimeApi({
    service,
    token,
    localBrowserControlCapability: withHost ? localBrowserControlCapability : undefined,
  });
  cleanup.push(async () => {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  return { service, app, host, starts, store, runCommand };
}
describe("fixed browser control HTTP boundary", () => {
  it("times out an unconfirmed cancelled wrapper without closing the database or claiming stop success", async () => {
    const { service, starts, store, host } = await setup();
    service.submit({ id: "e1", conversationId: "c1", input: "task" });
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    let release!: () => void;
    const end = vi.spyOn(service.browsers, "executionEnded").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    await service.cancel("e1");
    await vi.waitFor(() => expect(end).toHaveBeenCalled());
    vi.useFakeTimers();
    try {
      const stopping = service.stopOwnedExecutions();
      const rejected = expect(stopping).rejects.toThrow("Could not confirm shutdown");
      await vi.waitFor(() => expect(host.close).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(10001);
      await rejected;
      expect(store.execution("e1")?.status).toBe("cancelled");
      expect(service.health().closing).toBe(false);
    } finally {
      vi.useRealTimers();
      release();
      end.mockRestore();
    }
  });
  it.each(["completed", "cancelled"] as const)(
    "waits for browser wrapper cleanup after core %s before strict shutdown completes",
    async (status) => {
      const { service, starts, store, host } = await setup();
      service.submit({ id: "e1", conversationId: "c1", input: "task" });
      await vi.waitFor(() => expect(starts).toHaveLength(1));
      let release!: () => void;
      const cleanupComplete = new Promise<void>((resolve) => {
        release = resolve;
      });
      const end = vi.spyOn(service.browsers, "executionEnded").mockImplementation(() => cleanupComplete);
      if (status === "completed") starts[0]!.resolve({ output: "done" });
      else await service.cancel("e1");
      await vi.waitFor(() => expect(store.execution("e1")?.status).toBe(status));
      let stopped = false;
      const stopping = service.stopOwnedExecutions().then(() => {
        stopped = true;
      });
      await vi.waitFor(() => expect(host.close).toHaveBeenCalledTimes(1));
      expect(stopped).toBe(false);
      release();
      await stopping;
      expect(stopped).toBe(true);
      expect(store.execution("e1")?.status).toBe(status);
      end.mockRestore();
    },
  );
  it("rejects authority fields before AJV strips them and rejects unscoped claim/finish routes", async () => {
    const { app, store } = await setup();
    const result = await app.inject({
      method: "POST",
      url: "/browsers/agents/a/takeovers",
      headers,
      payload: { id: "t", expectedRevision: 1, expectedLeaseId: "lease", conversationId: "c2", cdp: "ws://evil" },
    });
    expect(result.statusCode).toBe(400);
    expect(store.browsers.states()).toEqual([]);
    expect((await app.inject({ method: "POST", url: "/browsers/agents/a/claim", headers })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/browsers/agents/a/finish", headers })).statusCode).toBe(404);
  });
  it("keeps read routes side-effect free and rejects mutations when no desktop host exists", async () => {
    const { app, store } = await setup(false);
    const read = await app.inject({ method: "GET", url: "/browsers/agents/a", headers });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({ available: false, state: { phase: "idle", revision: 0 } });
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/browsers/agents/a/takeovers",
          headers,
          payload: { id: "t", expectedRevision: 1, expectedLeaseId: "lease" },
        })
      ).statusCode,
    ).toBe(403);
    expect(store.browsers.states()).toEqual([]);
  });
  it("keeps unknown review across completion and resolves late records only after explicit lease review", async () => {
    const { service, starts, store } = await setup();
    service.submit({ id: "e-review", conversationId: "c1", input: "task" });
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    await service.browsers.claim("a", {
      leaseId: "lease-review",
      executionId: "e-review",
      conversationId: "c1",
      attempt: 1,
    });
    const state = service.browsers.snapshot("a").state;
    const intent = {
      requestId: "unknown-click",
      agentId: "a",
      executionId: "e-review",
      conversationId: "c1",
      attempt: 1,
      leaseId: "lease-review",
      generation: state.generation!,
      hostInstanceId: state.hostInstanceId!,
      runtimeInstanceId: state.runtimeInstanceId!,
      kind: "click" as const,
      hash: "a".repeat(64),
      state: "unknown" as const,
      reviewRequired: true,
      reviewResolved: false,
      createdAt: new Date().toISOString(),
    };
    store.browsers.saveCommandIntent(intent);
    starts[0].resolve({ output: "model finished" });
    await vi.waitFor(() => expect(store.execution("e-review")?.status).toBe("completed"));
    await vi.waitFor(() => expect(service.browsers.snapshot("a").state.phase).toBe("fenced"));
    expect(service.browsers.snapshot("a").review?.records).toHaveLength(1);
    expect(service.browsers.snapshot("a").state.owner?.executionId).toBe("e-review");
    expect(service.browsers.snapshot("a").review?.canAcknowledge).toBe(false);
    const parked = service.browsers.snapshot("a").state;
    await service.browsers.takeOver("a", {
      id: "review-human",
      expectedRevision: parked.revision,
      expectedLeaseId: "lease-review",
    });
    const human = service.browsers.snapshot("a").state;
    await service.browsers.completeTakeover("a", "review-human", {
      requestId: "review-finish",
      expectedRevision: human.revision,
    });
    expect(store.browsers.unresolvedCommands("a")).toHaveLength(0);
    store.browsers.saveCommandIntent({ ...intent, requestId: "late-result" });
    expect(store.browsers.commandIntent("e-review", 1, "late-result")?.reviewResolved).toBe(true);
    expect(store.browsers.commandIntent("e-review", 1, "unknown-click")?.state).toBe("unknown");
    expect(store.execution("e-review")?.status).toBe("completed");
  });
  it("does not release native pending approval or the Agent FIFO during human takeover", async () => {
    const { service, app, host, starts, store } = await setup();
    service.submit({ id: "e1", conversationId: "c1", input: "first" });
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    store.savePending({
      executionId: "e1",
      conversationId: "c1",
      requestId: "approval",
      method: "item/commandExecution/requestApproval",
      params: {},
      attempt: 1,
      kind: "approval",
    });
    await service.browsers.claim("a", { leaseId: "lease", executionId: "e1", conversationId: "c1", attempt: 1 });
    service.submit({ id: "e2", conversationId: "c2", input: "second" });
    const revision = service.browsers.snapshot("a").state.revision;
    const take = await app.inject({
      method: "POST",
      url: "/browsers/agents/a/takeovers",
      headers: ownedHeaders,
      payload: { id: "take", expectedRevision: revision, expectedLeaseId: "lease" },
    });
    expect(take.statusCode).toBe(200);
    expect(take.json().state.phase).toBe("human");
    expect(starts).toHaveLength(1);
    expect(store.execution("e2")?.status).toBe("queued");
    expect(store.pending().find((value) => value.requestId === "approval")?.state).toBe("pending");
    starts[0]!.resolve({ output: "first finished" });
    await vi.waitFor(() => expect(starts).toHaveLength(2));
    expect(service.browsers.snapshot("a").state).toMatchObject({ phase: "human", owner: { executionId: "e1" } });
    expect(() =>
      service.browsers.claim("a", { leaseId: "other", executionId: "e2", conversationId: "c2", attempt: 1 }),
    ).toThrow();
    expect(host.fence).toHaveBeenCalledTimes(1);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/browsers/agents/a/operations/take/reconcile",
          headers,
          payload: { generation: "forged" },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ method: "POST", url: "/browsers/agents/a/operations/take/reconcile", headers: ownedHeaders }))
        .statusCode,
    ).toBe(200);
    expect(host.inspect).toHaveBeenCalledTimes(1);
    expect(host.fence).toHaveBeenCalledTimes(1);
    expect(service.health().healthy).toBe(true);
  });
});

it("writes metadata before send, preserves unknown review against new IDs, and aborts late inspect writes on seal", async () => {
  const { service, store, host, starts } = await setup();
  service.submit({ id: "e-tools", conversationId: "c1", input: "task" });
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  const runCommand = vi.fn(async (request: BrowserCommandRequest): Promise<BrowserCommandReceipt> => {
    expect(store.browsers.commandIntent("e-tools", 1, request.id)?.state).toBe("sent");
    return request.command.kind === "snapshot"
      ? {
          id: request.id,
          generation: request.generation,
          state: "applied",
          result: {
            kind: "json",
            data: { refs: { "@e1": { role: "textbox", name: "Value" } } },
            snapshotId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
          },
        }
      : { id: request.id, generation: request.generation, state: "unknown" };
  });
  let inspectResolve!: (value: BrowserCommandReceipt) => void;
  const inspectCommand = vi.fn(
    () =>
      new Promise<BrowserCommandReceipt>((resolve) => {
        inspectResolve = resolve;
      }),
  );
  const commands = new BrowserToolCommands({
    store,
    browsers: service.browsers,
    host: { ...host, runCommand, inspectCommand },
    check() {},
    write: (operation) => operation(),
  });
  const scope: BrowserToolScope = {
    agentId: "a",
    executionId: "e-tools",
    conversationId: "c1",
    attempt: 1,
    leaseId: "tools-lease",
  };
  expect(JSON.stringify(commands.status(scope))).toContain("needsSnapshot");
  expect(host.grant).not.toHaveBeenCalled();
  await commands.command(scope, "read", { kind: "snapshot" }, 1);
  commands.finished(scope, 1);
  await commands.command(
    scope,
    "fill",
    { kind: "fill", ref: "@e1", snapshotId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", text: "DO_NOT_STORE_THIS_BODY" },
    2,
  );
  commands.finished(scope, 2);
  const blocked = await commands.command(scope, "different-id", { kind: "navigate", url: "https://example.com/" }, 3);
  expect(JSON.stringify(blocked)).toContain("not-sent");
  expect(runCommand).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(store.browsers.commandIntents())).not.toContain("DO_NOT_STORE_THIS_BODY");
  expect(service.browsers.snapshot("a").review?.records).toHaveLength(1);
  const receipt = commands.receipt(scope, "fill");
  await vi.waitFor(() => expect(inspectCommand).toHaveBeenCalledOnce());
  const write = vi.spyOn(store.browsers, "saveCommandIntent");
  commands.seal();
  await commands.drain();
  await receipt;
  write.mockClear();
  inspectResolve({
    id: "fill",
    generation: scope.generation!,
    state: "applied",
    result: { kind: "json", data: { ok: true } },
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(write).not.toHaveBeenCalled();
});

it("rejects public bearer human controls on routed/encoded forms and permits only the live owned IPC capability", async () => {
  const { app, service, host } = await setup();
  const take = vi.spyOn(service.browsers, "takeOver").mockImplementation(async () => service.browsers.snapshot("a"));
  const finish = vi.spyOn(service.browsers, "completeTakeover");
  const review = vi.spyOn(service.browsers, "confirmReview");
  const reconcile = vi.spyOn(service.browsers, "reconcile");
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  const calls: [string, unknown][] = [
    ["/browsers/agents/a/takeovers", { id: "take", expectedRevision: 1, expectedLeaseId: "lease" }],
    ["/browsers/agents/%61/takeovers", { id: "take", expectedRevision: 1, expectedLeaseId: "lease" }],
    ["/browsers/agents/a/takeovers/take/finish", { requestId: "finish", expectedRevision: 1 }],
    ["/browsers/agents/a/review-confirmations", { requestId: "review", fingerprint: "a".repeat(64) }],
    ["/browsers/agents/a/operations/take/reconcile", undefined],
  ];
  for (const [path, payload] of calls) {
    const response = await fetch(address + path, {
      method: "POST",
      headers: { ...headers, ...(payload === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    expect(response.status).toBe(403);
  }
  expect(take).not.toHaveBeenCalled();
  expect(finish).not.toHaveBeenCalled();
  expect(review).not.toHaveBeenCalled();
  expect(reconcile).not.toHaveBeenCalled();
  const payload = { id: "take", expectedRevision: 1, expectedLeaseId: "lease" };
  expect(
    (
      await app.inject({
        method: "POST",
        url: "/browsers/agents/a/takeovers?unexpected=yes",
        headers: ownedHeaders,
        payload,
      })
    ).statusCode,
  ).toBe(400);
  expect(
    (
      await app.inject({
        method: "POST",
        url: "/browsers/agents/%61/takeovers",
        headers: ownedHeaders,
        payload: { ...payload, unexpected: true },
      })
    ).statusCode,
  ).toBe(400);
  expect(take).not.toHaveBeenCalled();
  const allowed = await fetch(address + "/browsers/agents/a/takeovers", {
    method: "POST",
    headers: { ...ownedHeaders, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  expect(allowed.status).toBe(200);
  expect(take).toHaveBeenCalledOnce();
  expect(await allowed.text()).not.toContain(localBrowserControlCapability);
  service.browsers.hostDisconnected(host.instanceId);
  expect(
    (await app.inject({ method: "POST", url: "/browsers/agents/a/takeovers", headers: ownedHeaders, payload }))
      .statusCode,
  ).toBe(403);
  expect(take).toHaveBeenCalledOnce();
});

it("never renews an owned HTTP manual capability through provider replacement or a late first provider", async () => {
  for (const initial of [true, false]) {
    const f = await setup(initial);
    const app = buildRuntimeApi({ service: f.service, token, localBrowserControlCapability });
    cleanup.push(() => app.close());
    if (initial) await f.service.detachBrowserProvider(f.host.instanceId);
    f.service.attachBrowserProvider({ ...f.host, instanceId: "replacement-host" });
    const operation = vi.spyOn(f.service.browsers, "takeOver");
    const result = await app.inject({
      method: "POST",
      url: "/browsers/agents/a/takeovers",
      headers: ownedHeaders,
      payload: { id: "take", expectedRevision: 1, expectedLeaseId: "lease" },
    });
    expect(result.statusCode).toBe(403);
    expect(operation).not.toHaveBeenCalled();
  }
});

it("issues browser MCP only for later attempts, retires old provider authority and preserves its redaction secrets", async () => {
  const f = await setup(false);
  await f.service.browserTools.start();
  f.service.submit({ id: "ordinary", conversationId: "c1", input: "ordinary task" });
  await vi.waitFor(() => expect(f.starts).toHaveLength(1));
  expect(f.service.browserTools.compose(f.starts[0].request, {}, []).mcpServers).toEqual({});
  const provider = {
    ...f.host,
    instanceId: "dynamic-provider",
    runCommand: vi.fn(async (request: BrowserCommandRequest): Promise<BrowserCommandReceipt> => ({
      id: request.id,
      generation: request.generation,
      state: "applied",
      result: { kind: "json", data: { refs: {} }, snapshotId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" },
    })),
    inspectCommand: vi.fn(async (request: BrowserCommandRequest): Promise<BrowserCommandReceipt> => ({
      id: request.id,
      generation: request.generation,
      state: "unknown",
    })),
  };
  f.service.attachBrowserProvider(provider);
  expect(f.service.browserTools.compose(f.starts[0].request, {}, []).mcpServers).toEqual({});
  f.service.createAgent({ id: "b", engine: "codex" });
  configureFixtureAgent(f.service, "b");
  f.service.createConversation({ id: "c-b", agentId: "b", cwd: "/tmp" });
  f.service.submit({ id: "browser-attempt", conversationId: "c-b", input: "browser task" });
  await vi.waitFor(() => expect(f.starts).toHaveLength(2));
  const mcp = f.service.browserTools.compose(f.starts[1].request, {}, []).mcpServers.cwb_internal_browser;
  if (!mcp || mcp.transport !== "http") throw Error("Browser MCP missing");
  const secret = mcp.headers!.Authorization!.slice(7);
  const initialized = await fetch(mcp.url, {
    method: "POST",
    headers: { ...mcp.headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fixture", version: "1" } },
    }),
  });
  expect(initialized.status).toBe(200);
  const call = (id: number) =>
    fetch(mcp.url, {
      method: "POST",
      headers: { ...mcp.headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name: "snapshot", arguments: { requestId: "read" } },
      }),
    });
  const snapshot = await call(1);
  expect(snapshot.status).toBe(200);
  expect((await snapshot.json()).result.isError).not.toBe(true);
  expect(provider.runCommand).toHaveBeenCalledOnce();
  await f.service.detachBrowserProvider(provider.instanceId);
  f.service.attachBrowserProvider({ ...provider, instanceId: "new-provider" });
  expect((await call(2)).status).toBe(401);
  expect(f.service.browserTools.secrets("browser-attempt")).toContain(secret);
  expect(f.store.execution("ordinary")?.status).toBe("running");
  expect(f.store.execution("browser-attempt")?.status).toBe("running");
  for (const work of f.starts) work.resolve({ output: "completed normally" });
  await vi.waitFor(() => expect(f.store.execution("ordinary")?.status).toBe("completed"));
  await vi.waitFor(() => expect(f.store.execution("browser-attempt")?.status).toBe("completed"));
});

it("authorizes independent manual controls and rejects unknown fields before coercion", async () => {
  const f = await setup(),
    url = "/browsers/agents/a/human-sessions/control";
  const input = { action: "open", sessionId: "manual", expectedRevision: 0 };
  expect((await f.app.inject({ method: "POST", url, headers, payload: input })).statusCode).toBe(403);
  for (const extra of [{ owner: {} }, { action: "eval" }, { expectedRevision: -1 }])
    expect(
      (await f.app.inject({ method: "POST", url, headers: ownedHeaders, payload: { ...input, ...extra } })).statusCode,
    ).toBe(400);
  expect(f.host.human).not.toHaveBeenCalled();
  const opened = await f.app.inject({ method: "POST", url, headers: ownedHeaders, payload: input });
  expect(opened.statusCode).toBe(200);
  expect(opened.json()).toMatchObject({ id: "manual", phase: "human", revision: 2 });
  for (const handoff of ["true", 1, {}])
    expect(
      (
        await f.app.inject({
          method: "POST",
          url,
          headers: ownedHeaders,
          payload: { action: "close", sessionId: "manual", requestId: "close", expectedRevision: 2, handoff },
        })
      ).statusCode,
    ).toBe(400);
  const closed = await f.app.inject({
    method: "POST",
    url,
    headers: ownedHeaders,
    payload: { action: "close", sessionId: "manual", requestId: "close", expectedRevision: 2, handoff: true },
  });
  expect(closed.statusCode).toBe(200);
  expect(closed.json()).toMatchObject({ phase: "closed", handoff: { executionId: expect.any(String) } });
  expect(f.service.browsers.snapshot("a").humanSession).toBeUndefined();
  expect(f.host.grant).not.toHaveBeenCalled();
});

async function openBrowserTools({ service, starts }: Awaited<ReturnType<typeof setup>>) {
  await service.browserTools.start();
  service.submit({ id: "original", conversationId: "c1", input: "request" });
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  const mcp = service.browserTools.compose(starts[0]!.request, {}, []).mcpServers.cwb_internal_browser;
  if (!mcp || mcp.transport !== "http") throw Error("Browser MCP missing");
  const rpc = async (id: number, method: string, params: object) => {
    const response = await fetch(mcp.url, {
      method: "POST",
      headers: { ...mcp.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    expect(response.status).toBe(200);
    return response.json();
  };
  const call = (id: number, name: string, args: object) => rpc(id, "tools/call", { name, arguments: args });
  await rpc(0, "initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "fixture", version: "1" },
  });
  return call;
}

it("dispatches a literal flag-shaped fill through MCP and keeps its text out of replies", async () => {
  const fixture = await setup(true, true);
  const { runCommand } = fixture;
  const call = await openBrowserTools(fixture);
  expect((await call(1, "snapshot", { requestId: "read" })).result.isError).not.toBe(true);
  const fillArgs = {
    requestId: "literal-fill",
    ref: "@e1",
    snapshotId: "a".repeat(36),
    text: "--literal-private-marker",
  };
  const fill = await call(13, "fill", fillArgs);
  expect(fill.result.isError).not.toBe(true);
  expect(runCommand).toHaveBeenLastCalledWith(
    expect.objectContaining({
      command: { kind: "fill", ref: fillArgs.ref, snapshotId: fillArgs.snapshotId, text: fillArgs.text },
    }),
  );
  expect(fill.result.content[0].text).not.toContain(fillArgs.text);
  const fillReceipt = await call(14, "receipt", { requestId: fillArgs.requestId });
  expect(fillReceipt.result.content[0].text).not.toContain(fillArgs.text);
  expect(runCommand).toHaveBeenCalledTimes(2);
});

it("registers and reads a real tool request, requires trusted control, and withdraws the original completed execution demand", async () => {
  const fixture = await setup(true, true);
  const { service, app, host, starts, store, runCommand } = fixture;
  const call = await openBrowserTools(fixture);
  expect((await call(1, "snapshot", { requestId: "read" })).result.isError).not.toBe(true);
  for (const [name, arguments_, field] of [
    ["request_takeover", { requestId: "private marker!", reason: "reason" }, "requestId"],
    ["request_takeover", { requestId: "bad-reason", reason: " " }, "reason"],
    ["navigate", { requestId: "bad-url", url: "https://user:private-marker@example.invalid" }, "url"],
    ["click", { ref: "@e1" }, "requestId"],
    ["click", { requestId: "no-snapshot", ref: "@e1" }, "snapshotId"],
    ["fill", { requestId: "long-fill", ref: "@e1", snapshotId: "a".repeat(36), text: "x".repeat(32769) }, "text"],
    ["fill", { requestId: "nul-fill", ref: "@e1", snapshotId: "a".repeat(36), text: "private-marker\0" }, "text"],
  ] as const) {
    const { result } = await call(10, name, arguments_);
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      state: "not-sent",
      message: expect.stringContaining(field),
    });
    expect(result.content[0].text).not.toMatch(/private[- ]marker/);
  }
  expect(runCommand).toHaveBeenCalledOnce();
  const reused = await call(11, "request_takeover", { requestId: "read", reason: "请核实当前网页" });
  expect(reused.result.isError).toBe(true);
  expect(JSON.parse(reused.result.content[0].text)).toMatchObject({
    state: "not-sent",
    message: expect.stringContaining("requestId"),
  });
  const values = { requestId: "human-request", reason: "请核实当前网页" };
  expect((await call(2, "request_takeover", values)).result.content[0].text).toBe(
    JSON.stringify({ requestId: values.requestId, state: "pending" }),
  );
  expect((await call(3, "receipt", { requestId: values.requestId })).result.content[0].text).toBe(
    JSON.stringify({ requestId: values.requestId, state: "pending" }),
  );
  expect((await call(4, "request_takeover", values)).result.content[0].text).toBe(
    JSON.stringify({ requestId: values.requestId, state: "pending" }),
  );
  for (const conflicting of [
    { ...values, requestId: "other-id" },
    { ...values, reason: "private-marker" },
  ]) {
    const { result } = await call(12, "request_takeover", conflicting);
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      state: "not-sent",
      message: expect.stringContaining("requestId"),
    });
    expect(result.content[0].text).not.toContain("private-marker");
  }
  expect((await call(5, "snapshot", { requestId: "new-read" })).result.isError).toBe(true);
  await call(6, "snapshot", { requestId: "read" });
  expect(runCommand).toHaveBeenCalledOnce();
  starts[0]!.resolve({ output: "waiting for the human" });
  await vi.waitFor(() => expect(store.execution("original")?.status).toBe("completed"));
  const read = await app.inject({ url: "/snapshot", headers });
  expect(read.json().browserTakeoverRequests).toEqual([
    expect.objectContaining({
      id: values.requestId,
      reason: values.reason,
      state: "pending",
      owner: expect.objectContaining({ executionId: "original", conversationId: "c1", attempt: 1 }),
    }),
  ]);
  const state = service.browsers.snapshot("a").state;
  const payload = {
    id: "cancel-human",
    cancelRequestId: values.requestId,
    expectedRevision: state.revision,
    expectedLeaseId: state.owner!.leaseId,
  };
  const action = (auth: typeof headers) =>
    app.inject({ method: "POST", url: "/browsers/agents/a/takeovers", headers: auth, payload });
  expect((await action(headers)).statusCode).toBe(403);
  expect(host.fence).not.toHaveBeenCalled();
  expect((await action(ownedHeaders)).statusCode).toBe(200);
  expect((await action(ownedHeaders)).statusCode).toBe(200);
  expect(service.browsers.snapshot("a").state.phase).toBe("idle");
  expect(host.fence).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "release" }));
  expect(store.browsers.pendingTakeoverRequests()).toEqual([]);
  expect(store.browsers.cancelled("original", 1)).toBe(true);
  expect(starts).toHaveLength(1);
});

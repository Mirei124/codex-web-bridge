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
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function setup(withHost = true) {
  const directory = await mkdtemp(join(tmpdir(), "cwb-browser-api-"));
  const store = new RuntimeStorage(join(directory, "runtime.sqlite"));
  const starts: { request: EngineStartRequest; resolve(value: { output?: string; cancelled?: boolean }): void }[] = [];
  const receipt = (request: BrowserControlRequest) => ({
    ...request,
    state: "applied" as const,
    generation: request.generation ?? "gen",
  });
  const host = {
    instanceId: "desktop-host",
    grant: vi.fn(async (request) => receipt(request)),
    fence: vi.fn(async (request) => receipt(request)),
    finish: vi.fn(async (request) => receipt(request)),
    inspect: vi.fn(async (request) => receipt(request)),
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
  const app = buildRuntimeApi({ service, token });
  cleanup.push(async () => {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  return { service, app, host, starts, store };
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
    ).toBe(503);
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
      headers,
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
      (await app.inject({ method: "POST", url: "/browsers/agents/a/operations/take/reconcile", headers })).statusCode,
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

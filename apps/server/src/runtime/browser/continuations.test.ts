import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  BrowserControlRequest,
  BrowserHostPort,
  EngineStartRequest,
  BrowserContinuation,
} from "@cwb/runtime-core";
import { EngineFailure, EngineOutcomeUnknown } from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";
import { configureFixtureAgent } from "../engine-configuration/test-fixture.js";
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  vi.restoreAllMocks();
});
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "cwb-browser-cont-"));
  let store = new RuntimeStorage(join(directory, "runtime.sqlite"));
  let starts: {
    request: EngineStartRequest;
    result: ReturnType<typeof deferred<{ output?: string; cancelled?: boolean }>>;
  }[] = [];
  let cancellation: (() => Promise<void>) | undefined;
  let inspection: { status: string; output?: string } | undefined;
  let hostEnabled = true;
  const receipt = (request: BrowserControlRequest) => ({
    ...request,
    state: "applied" as const,
    generation: request.generation ?? `generation-${request.id}`,
  });
  const host = {
    instanceId: "host",
    grant: vi.fn(async (request) => receipt(request)),
    fence: vi.fn(async (request) => receipt(request)),
    finish: vi.fn(async (request) => receipt(request)),
    inspect: vi.fn(async (request) => receipt(request)),
    close: vi.fn(async () => undefined),
  } satisfies BrowserHostPort;
  const makeService = () =>
    new RuntimeService({
      store,
      agentDataDirectory: join(directory, "agents"),
      browserHost: hostEnabled ? host : undefined,
      executable: process.execPath,
      adapterFactory: () => ({
        id: "codex",
        capabilities: {
          changeDirectoryInSession: true,
          insertAtToolBoundary: false,
          releaseExecutionWhileWaiting: false,
        },
        start(request) {
          const result = deferred<{ output?: string; cancelled?: boolean }>();
          starts.push({ request, result });
          return {
            completion: result.promise,
            cancel: async () => {
              if (cancellation) await cancellation();
              else result.resolve({ cancelled: true });
            },
          };
        },
        async respondApproval() {},
        async respondUserInput() {},
        async inspectTurn() {
          return inspection;
        },
      }),
    });
  let service = makeService();
  service.createAgent({ id: "a", engine: "codex" });
  configureFixtureAgent(service, "a");
  for (const id of ["c", "other"]) service.createConversation({ id, agentId: "a", cwd: directory });
  const token = "browser-continuation-test-token-at-least-32";
  const localBrowserControlCapability = "b".repeat(43);
  let app = buildRuntimeApi({ service, token, localBrowserControlCapability });
  const headers = { authorization: `Bearer ${token}` };
  cleanup.push(async () => {
    cancellation = undefined;
    for (const start of starts) start.result.resolve({});
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  const begin = async () => {
    service.submit({ id: "source", conversationId: "c", input: "original task" });
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    store.bindNativeThread("c", "same-native-history");
    await service.browsers.claim("a", { leaseId: "lease", executionId: "source", conversationId: "c", attempt: 1 });
    await service.browsers.takeOver("a", {
      id: "take",
      expectedRevision: service.browsers.snapshot("a").state.revision,
      expectedLeaseId: "lease",
    });
  };
  // These tests exercise trusted continuation recovery, including stopped-host proofs.
  // Public HTTP authorization is covered separately and must not bypass its local capability gate.
  const finish = async (requestId = "finish", expectedRevision = service.browsers.snapshot("a").state.revision) => {
    const result = await service.browsers.completeTakeover("a", "take", { requestId, expectedRevision });
    expect(result.continuation).toBeDefined();
    return result as { continuation: BrowserContinuation };
  };
  return {
    begin,
    finish,
    host,
    headers,
    ownedHeaders: { ...headers, "x-cwb-local-browser-control": localBrowserControlCapability },
    get service() {
      return service;
    },
    get store() {
      return store;
    },
    get app() {
      return app;
    },
    get starts() {
      return starts;
    },
    cancelWith(fn?: () => Promise<void>) {
      cancellation = fn;
    },
    inspectAs(value: typeof inspection) {
      inspection = value;
    },
    async restart(enabled = true) {
      await service.stopOwnedExecutions();
      await app.close();
      store.close();
      store = new RuntimeStorage(join(directory, "runtime.sqlite"));
      starts = [];
      hostEnabled = enabled;
      host.instanceId = "new-host";
      service = makeService();
      app = buildRuntimeApi({ service, token, localBrowserControlCapability });
      service.startBrowserContinuations();
    },
  };
}
describe("persistent private browser continuation", () => {
  it("persists cancellation at a safe retry boundary without resetting attempts/native identity or retrying again", async () => {
    const f = await fixture();
    await f.begin();
    f.starts[0]!.result.resolve({ output: "waiting" });
    await vi.waitFor(() => expect(f.store.execution("source")?.status).toBe("completed"));
    const { continuation } = await f.finish();
    await vi.waitFor(() => expect(f.starts).toHaveLength(2));
    f.store.bindNativeTurn(continuation.executionId, "prior-turn");
    const unsubscribe = f.service.subscribe((event) => {
      if (
        event.event.type === "execution.stored" &&
        event.event.execution.id === continuation.executionId &&
        event.event.execution.status === "retrying"
      )
        f.store.browsers.cancel("source", 1);
    });
    f.service.submit({ id: "next", conversationId: "other", input: "next" });
    f.starts[1]!.result.reject(new EngineFailure("known safe retry", true));
    await vi.waitFor(() => expect(f.starts).toHaveLength(3));
    unsubscribe();
    expect(f.starts[2]!.request.execution.id).toBe("next");
    expect(f.store.execution(continuation.executionId)).toMatchObject({
      status: "cancelled",
      attempts: 1,
      nativeTurnId: "prior-turn",
    });
    expect(f.store.browsers.continuation(continuation.id)?.state).toBe("suppressed-cancelled");
  });
  it("suppresses the handover task when cancellation belongs to a later retry attempt", async () => {
    const f = await fixture();
    await f.begin();
    f.store.browsers.cancel("source", 2);
    const { continuation } = await f.finish();
    expect(continuation.state).toBe("suppressed-cancelled");
    expect(f.starts).toHaveLength(1);
  });
  it("retains ready work without a host and admits it only after a new trusted host exists", async () => {
    const f = await fixture();
    await f.begin();
    f.starts[0]!.result.resolve({ output: "waiting" });
    await vi.waitFor(() => expect(f.store.execution("source")?.status).toBe("completed"));
    f.host.finish.mockRejectedValueOnce(Error("lost"));
    const revision = f.service.browsers.snapshot("a").state.revision;
    const first = await f.finish("same", revision);
    await f.restart(false);
    const ended = await f.finish("same", revision);
    expect(ended.continuation.proof?.kind).toBe("host-stopped");
    expect(ended.continuation.state).toBe("await-review");
    expect(f.store.execution(first.continuation.executionId)).toBeUndefined();
    expect(f.starts).toHaveLength(0);
    await f.restart(true);
    await vi.waitFor(() => expect(f.starts).toHaveLength(1));
    expect(f.starts[0]!.request.execution.id).toBe(first.continuation.executionId);
  });
  it("retains the original continuation when startup configuration blocks it and resumes explicitly", async () => {
    const f = await fixture();
    await f.begin();
    f.starts[0]!.result.resolve({ output: "waiting" });
    await vi.waitFor(() => expect(f.store.execution("source")?.status).toBe("completed"));
    f.service.submit({ id: "busy", conversationId: "other", input: "busy" });
    await vi.waitFor(() => expect(f.starts).toHaveLength(2));
    const { continuation } = await f.finish();
    f.service.setAgentConfiguration("a", null);
    f.service.startBrowserContinuations();
    f.starts[1]!.result.resolve({ output: "done" });
    await vi.waitFor(() =>
      expect(f.store.execution(continuation.executionId)).toMatchObject({
        status: "configuration-blocked",
        attempts: 0,
      }),
    );
    expect(f.starts).toHaveLength(2);
    configureFixtureAgent(f.service, "a");
    expect(f.starts).toHaveLength(2);
    f.service.continueConfigurationConflict(continuation.executionId);
    await vi.waitFor(() => expect(f.starts).toHaveLength(3));
    expect(f.starts[2]?.request.execution.id).toBe(continuation.executionId);
    f.starts[2]!.result.resolve({ output: "continued" });
    await vi.waitFor(() => expect(f.store.browsers.continuation(continuation.id)?.state).toBe("completed"));
  });
  it("keeps a post-host-ACK enqueue failure durable and restores the same identity without repeating finish", async () => {
    const f = await fixture();
    await f.begin();
    f.starts[0]!.result.resolve({ output: "waiting" });
    await vi.waitFor(() => expect(f.store.execution("source")?.status).toBe("completed"));
    const fail = vi.spyOn(f.store, "createExecution").mockImplementationOnce(() => {
      throw Error("disk write failed");
    });
    const response = await f.app.inject({
      method: "POST",
      url: "/browsers/agents/a/takeovers/take/finish",
      headers: f.ownedHeaders,
      payload: { requestId: "finish", expectedRevision: f.service.browsers.snapshot("a").state.revision },
    });
    expect(response.statusCode).toBe(500);
    fail.mockRestore();
    const intent = f.store.browsers.forTakeover("take")!;
    expect(intent.state).toBe("pending");
    expect(f.store.execution(intent.executionId)).toBeUndefined();
    expect(f.starts).toHaveLength(1);
    await f.restart();
    await vi.waitFor(() => expect(f.starts).toHaveLength(1));
    expect(f.starts[0]!.request.execution.id).toBe(intent.executionId);
    expect(f.host.finish).toHaveBeenCalledTimes(1);
  });
  it("holds unknown source outcomes until native read-only reconciliation and never replays an attempted continuation", async () => {
    const f = await fixture();
    await f.begin();
    f.store.bindNativeTurn("source", "source-turn");
    f.starts[0]!.result.reject(new EngineOutcomeUnknown("lost source result"));
    await vi.waitFor(() => expect(f.store.execution("source")?.status).toBe("unknown"));
    const { continuation } = await f.finish();
    expect(f.store.browsers.continuation(continuation.id)?.state).toBe("await-review");
    expect(f.store.execution(continuation.executionId)).toBeUndefined();
    expect(() =>
      f.service.submit({ id: continuation.executionId, conversationId: "c", input: "identity collision" }),
    ).toThrow("保留");
    f.inspectAs({ status: "completed", output: "native source completed" });
    await f.service.reconcile("source");
    f.service.startBrowserContinuations();
    await vi.waitFor(() => expect(f.starts).toHaveLength(2));
    f.store.bindNativeTurn(continuation.executionId, "continuation-turn");
    f.starts[1]!.result.reject(new EngineOutcomeUnknown("lost continuation result"));
    await vi.waitFor(() => expect(f.store.execution(continuation.executionId)?.status).toBe("unknown"));
    await f.finish("another-finish");
    await new Promise((resolve) => setTimeout(resolve, 220));
    expect(f.starts).toHaveLength(2);
    expect(f.store.browsers.continuations()).toHaveLength(1);
    expect(f.store.browsers.continuation(continuation.id)?.state).toBe("unknown");
  });
  it("completes the original lost-ACK finish using stop proof after restart without changing request identity", async () => {
    const f = await fixture();
    await f.begin();
    f.starts[0]!.result.resolve({ output: "waiting" });
    await vi.waitFor(() => expect(f.store.execution("source")?.status).toBe("completed"));
    f.host.finish.mockRejectedValueOnce(Error("lost finish receipt"));
    const revision = f.service.browsers.snapshot("a").state.revision;
    const first = await f.finish("same-finish", revision);
    await f.restart();
    const recovered = await f.finish("same-finish", revision);
    expect(recovered.continuation.id).toBe(first.continuation.id);
    expect(recovered.continuation.proof?.kind).toBe("host-stopped");
    expect(f.host.finish).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(f.starts).toHaveLength(1));
  });
  it("queues exactly once behind native approval without steering and preserves original conversation history and origin", async () => {
    const f = await fixture();
    await f.begin();
    f.store.savePending({
      executionId: "source",
      conversationId: "c",
      requestId: "approval",
      method: "item/commandExecution/requestApproval",
      params: {},
      attempt: 1,
      kind: "approval",
    });
    const revision = f.service.browsers.snapshot("a").state.revision;
    const first = await f.finish("finish", revision);
    await f.finish("finish", revision);
    const again = await f.finish("different-id", revision);
    expect(again.continuation.id).toBe(first.continuation.id);
    expect(f.host.finish).toHaveBeenCalledTimes(1);
    expect(f.starts).toHaveLength(1);
    expect(f.store.execution(first.continuation.executionId)).toMatchObject({
      status: "queued",
      attempts: 0,
      conversationId: "c",
      origin: { kind: "browser-continuation", intentId: first.continuation.id },
    });
    expect(f.store.pending()[0]?.state).toBe("pending");
    f.starts[0]!.result.resolve({ output: "waiting ended" });
    await vi.waitFor(() => expect(f.starts).toHaveLength(2));
    expect(f.starts[1]!.request.execution.conversationId).toBe("c");
    expect(f.store.nativeThreadId("c")).toBe("same-native-history");
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: "/executions",
          headers: f.headers,
          payload: { id: "forged", conversationId: "c", input: "fake", origin: { kind: "browser-continuation" } },
        })
      ).statusCode,
    ).toBe(400);
  });
  it("suppresses even when a cancellation started before finish cannot yet confirm native stop", async () => {
    const f = await fixture();
    await f.begin();
    const stopping = deferred<void>();
    f.cancelWith(() => stopping.promise);
    const cancelling = f.service.cancel("source");
    const rejected = expect(cancelling).rejects.toThrow("停止尚未确认");
    const finished = await f.finish();
    expect(finished.continuation.state).toBe("suppressed-cancelled");
    expect(f.store.execution("source")?.status).toBe("running");
    expect(f.store.execution(finished.continuation.executionId)).toBeUndefined();
    stopping.reject(Error("stop failed"));
    await rejected;
    expect(() =>
      f.service.browsers.claim("a", { leaseId: "new", executionId: "source", conversationId: "c", attempt: 1 }),
    ).toThrow();
    const replay = await f.finish("new-id");
    expect(replay.continuation.state).toBe("suppressed-cancelled");
    expect(f.starts).toHaveLength(1);
    f.cancelWith();
  });
  it("cancels a previously queued continuation before start and advances the next queue item without an adapter call", async () => {
    const f = await fixture();
    await f.begin();
    f.starts[0]!.result.resolve({ output: "waiting for human" });
    await vi.waitFor(() => expect(f.store.execution("source")?.status).toBe("completed"));
    f.service.submit({ id: "busy", conversationId: "other", input: "busy" });
    await vi.waitFor(() => expect(f.starts).toHaveLength(2));
    const { continuation } = await f.finish();
    f.store.browsers.cancel("source", 1); // durable marker recovered before the core authorizer, without a worker wake
    f.service.submit({ id: "next", conversationId: "other", input: "next" });
    f.starts[1]!.result.resolve({ output: "done" });
    await vi.waitFor(() => expect(f.starts).toHaveLength(3));
    expect(f.starts[2]!.request.execution.id).toBe("next");
    expect(f.store.execution(continuation.executionId)).toMatchObject({ status: "cancelled", attempts: 0 });
    expect(f.store.browsers.continuation(continuation.id)?.state).toBe("suppressed-cancelled");
  });
  it("uses a previous host stop proof after restart and does not recreate its old lease", async () => {
    const f = await fixture();
    await f.begin();
    f.starts[0]!.result.resolve({ output: "human needed" });
    await vi.waitFor(() => expect(f.store.execution("source")?.status).toBe("completed"));
    await f.restart();
    const { continuation } = await f.finish();
    expect(continuation.proof?.kind).toBe("host-stopped");
    expect(f.host.finish).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(f.starts).toHaveLength(1));
    expect(f.starts[0]!.request.execution.id).toBe(continuation.executionId);
    expect(f.service.browsers.snapshot("a").state.phase).toBe("idle");
  });
  it("restores the unique deferred attempt-zero continuation after exit while a different conversation owned the Agent", async () => {
    const f = await fixture();
    await f.begin();
    f.starts[0]!.result.resolve({ output: "human needed" });
    await vi.waitFor(() => expect(f.store.execution("source")?.status).toBe("completed"));
    f.service.submit({ id: "busy", conversationId: "other", input: "busy" });
    await vi.waitFor(() => expect(f.starts).toHaveLength(2));
    const { continuation } = await f.finish();
    await f.restart();
    await vi.waitFor(() => expect(f.starts).toHaveLength(1));
    expect(f.starts[0]!.request.execution.id).toBe(continuation.executionId);
    expect(f.store.browsers.continuations()).toHaveLength(1);
    expect(f.store.nativeThreadId("c")).toBe("same-native-history");
  });
  it("reconciles a lost finish receipt without a second host request or second execution", async () => {
    const f = await fixture();
    await f.begin();
    f.host.finish.mockRejectedValueOnce(Error("lost ACK"));
    const first = await f.finish();
    expect(first.continuation.state).toBe("await-host");
    await f.finish("other-id");
    expect(f.host.finish).toHaveBeenCalledTimes(1);
    await f.service.browsers.reconcile("a", first.continuation.hostActionId!);
    expect(f.store.browsers.continuation(first.continuation.id)?.state).toBe("queued");
    expect(f.store.browsers.continuations()).toHaveLength(1);
    expect(f.host.finish).toHaveBeenCalledTimes(1);
  });
});

it.each([false, true])(
  "retains the last active location and note while respecting source cancellation %s",
  async (cancelled) => {
    const f = await fixture();
    await f.begin();
    f.starts[0]!.result.resolve({ output: "original done" });
    await vi.waitFor(() => expect(f.store.execution("source")?.status).toBe("completed"));
    if (cancelled) f.store.browsers.cancel("source", 1);
    const input = {
      requestId: "with-note",
      expectedRevision: f.service.browsers.snapshot("a").state.revision,
      details: { note: "人工核对结果仍未知", position: "https://example.test/orders" },
    };
    const result = await f.service.browsers.completeTakeover("a", "take", input);
    expect(result.continuation).toMatchObject({
      details: input.details,
      owner: { executionId: "source", conversationId: "c" },
    });
    expect((await f.service.browsers.completeTakeover("a", "take", input)).continuation?.id).toBe(
      result.continuation?.id,
    );
    expect(() =>
      f.service.browsers.completeTakeover("a", "take", { ...input, details: { note: "different" } }),
    ).toThrow();
    expect(f.host.finish).toHaveBeenCalledTimes(1);
    if (cancelled) {
      expect(result.continuation?.state).toBe("suppressed-cancelled");
      expect(f.starts).toHaveLength(1);
    } else {
      await vi.waitFor(() => expect(f.starts).toHaveLength(2));
      expect(f.starts[1]!.request.execution.conversationId).toBe("c");
      expect(JSON.parse(f.starts[1]!.request.execution.input)).toMatchObject({
        page: input.details,
        notice: expect.stringContaining("不要重放原操作"),
      });
    }
  },
);

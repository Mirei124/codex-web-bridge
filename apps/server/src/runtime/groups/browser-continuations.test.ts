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
import { EngineOutcomeUnknown } from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";
import { checkToolContext } from "./context.js";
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
  await service.groupTools.start();
  service.groups.create({
    id: "g",
    name: "group",
    members: [{ id: "m", agentId: "a", conversationId: "gc", cwd: directory }],
  });
  const begin = async () => {
    service.groups.post("g", { id: "human", text: "original task", mentions: ["m"] });
    service.groups.tick();
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    store.bindNativeThread("gc", "same-native-history");
    await service.browsers.claim("a", {
      leaseId: "lease",
      executionId: starts[0]!.request.execution.id,
      conversationId: "gc",
      attempt: 1,
    });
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
      await service.groupTools.start();
      app = buildRuntimeApi({ service, token, localBrowserControlCapability });
      service.startBrowserContinuations();
    },
  };
}

describe("group browser continuation coordination", () => {
  it("accepts manual browser handback while the Agent is paused and holds the continuation", async () => {
    const f = await fixture();
    await f.begin();
    const source = f.starts[0]!.request.execution.id;
    const agentId = f.starts[0]!.request.execution.agentId;
    f.service.setAgentPaused(agentId, true);
    f.starts[0]!.result.resolve({ output: "waiting for human" });
    await vi.waitFor(() => expect(f.store.execution(source)?.status).toBe("completed"));
    f.service.groups.tick();
    const { continuation } = await f.finish();
    f.service.groups.tick();
    await vi.waitFor(() =>
      expect(f.store.execution(continuation.executionId)).toMatchObject({ status: "queued", attempts: 0 }),
    );
    expect(f.starts).toHaveLength(1);
    f.service.setAgentPaused(agentId, false);
    await vi.waitFor(() => expect(f.starts[1]?.request.execution.id).toBe(continuation.executionId));
  });
  it("refunds only the strictly unstarted continuation once, preserving manual pause", async () => {
    const f = await fixture();
    await f.begin();
    const source = f.starts[0]!.request.execution.id;
    f.starts[0]!.result.resolve({ output: "waiting for human" });
    await vi.waitFor(() => expect(f.store.execution(source)?.status).toBe("completed"));
    f.service.groups.tick();
    f.service.submit({ id: "busy", conversationId: "other", input: "hold FIFO" });
    await vi.waitFor(() => expect(f.starts).toHaveLength(2));
    const { continuation } = await f.finish();
    f.service.groups.tick();
    await vi.waitFor(() => expect(f.store.execution(continuation.executionId)?.status).toBe("queued"));
    const delivery = f.store.groups.deliveries("g").find((d) => d.executionId === continuation.executionId)!;
    expect(f.store.groups.roundSlot(delivery.id)?.state).toBe("committed");
    expect(f.store.groups.group("g")?.rounds?.used).toBe(1);
    await f.service.groups.pause("g", f.store.groups.group("g")!.revision, true);
    await f.service.cancel(source);
    expect(f.store.execution(source)?.status).toBe("completed");
    expect(f.store.execution(continuation.executionId)).toMatchObject({ status: "cancelled", attempts: 0 });
    expect(f.store.browsers.continuation(continuation.id)?.state).toBe("suppressed-cancelled");
    expect(f.store.groups.roundSlot(delivery.id)?.state).toBe("released");
    expect(f.store.groups.group("g")).toMatchObject({ rounds: { used: 0, manualPaused: true } });
    await f.service.cancel(source);
    expect(f.store.groups.group("g")?.rounds?.used).toBe(0);
    f.starts[1]!.result.resolve({});
    await vi.waitFor(() => expect(f.store.execution("busy")?.status).toBe("completed"));
    expect(f.starts).toHaveLength(2);
  });
  it("retains the same root through successive router continuations without a synthetic human message", async () => {
    const f = await fixture();
    f.service.groups.configureRouting("g", f.store.groups.group("g")!.revision, "assistant", "m");
    // The fixture's explicit mention is replaced with the assistant's unaddressed trigger.
    f.service.groups.post("g", { id: "router-human", text: "route this", mentions: [] });
    f.service.groups.tick();
    await vi.waitFor(() => expect(f.starts).toHaveLength(1));
    const source = f.starts[0]!.request.execution.id;
    const root = f.store.groups.deliveries("g")[0]!;
    await f.service.browsers.claim("a", { leaseId: "lease", executionId: source, conversationId: "gc", attempt: 1 });
    await f.service.browsers.takeOver("a", {
      id: "take",
      expectedRevision: f.service.browsers.snapshot("a").state.revision,
      expectedLeaseId: "lease",
    });
    f.starts[0]!.result.resolve({});
    await vi.waitFor(() => expect(f.store.execution(source)?.status).toBe("completed"));
    f.service.groups.tick();
    const first = (await f.finish()).continuation;
    f.service.groups.tick();
    await vi.waitFor(() => expect(f.starts).toHaveLength(2));
    expect(
      f.store.groups.deliveries("g").find((d) => d.executionId === first.executionId)?.toolContext
        ?.dispatchRootExecutionId,
    ).toBe(source);
    await f.service.browsers.claim("a", {
      leaseId: "lease2",
      executionId: first.executionId,
      conversationId: "gc",
      attempt: 1,
    });
    await f.service.browsers.takeOver("a", {
      id: "take2",
      expectedRevision: f.service.browsers.snapshot("a").state.revision,
      expectedLeaseId: "lease2",
    });
    f.starts[1]!.result.resolve({});
    await vi.waitFor(() => expect(f.store.execution(first.executionId)?.status).toBe("completed"));
    f.service.groups.tick();
    const second = await f.service.browsers.completeTakeover("a", "take2", {
      requestId: "finish2",
      expectedRevision: f.service.browsers.snapshot("a").state.revision,
    });
    f.service.groups.tick();
    await vi.waitFor(() => expect(f.starts).toHaveLength(3));
    expect(second.continuation?.group?.rootDeliveryId).toBe(root.id);
    expect(
      f.store.groups.deliveries("g").find((d) => d.executionId === second.continuation?.executionId)?.toolContext
        ?.dispatchRootExecutionId,
    ).toBe(source);
    expect(f.store.groups.browserRootDelivery(f.store.groups.deliveries("g").at(-1)!)).toMatchObject({
      id: root.id,
      executionId: source,
    });
    expect(f.store.groups.messages("g").filter((m) => m.author === "user")).toHaveLength(1);
  });
  it("restores an admitted never-started continuation once with its committed slot despite manual pause", async () => {
    const f = await fixture();
    await f.begin();
    const source = f.starts[0]!.request.execution.id;
    f.starts[0]!.result.resolve({});
    await vi.waitFor(() => expect(f.store.execution(source)?.status).toBe("completed"));
    f.service.groups.tick();
    f.service.submit({ id: "busy", conversationId: "other", input: "hold" });
    await vi.waitFor(() => expect(f.starts).toHaveLength(2));
    const { continuation } = await f.finish();
    f.service.groups.tick();
    await vi.waitFor(() => expect(f.store.execution(continuation.executionId)?.status).toBe("queued"));
    const delivery = f.store.groups.deliveries("g").find((d) => d.executionId === continuation.executionId)!;
    await f.service.groups.pause("g", f.store.groups.group("g")!.revision, true);
    await f.restart();
    f.service.groups.start();
    await vi.waitFor(() => expect(f.starts).toHaveLength(1));
    expect(f.starts[0]!.request.execution.id).toBe(continuation.executionId);
    expect(f.store.groups.roundSlot(delivery.id)?.state).toBe("committed");
    expect(f.store.groups.group("g")).toMatchObject({ rounds: { used: 1, manualPaused: true } });
    f.starts[0]!.result.resolve({});
    await vi.waitFor(() => expect(f.store.execution(continuation.executionId)?.status).toBe("completed"));
    f.service.groups.tick();
    f.service.startBrowserContinuations();
    expect(f.store.groups.deliveries("g").filter((d) => d.source === "browser-continuation")).toHaveLength(1);
    expect(f.starts).toHaveLength(1);
  });
  it("refuses remote worker dispatch ancestry and preserves local continuation ancestry across updates", async () => {
    const f = await fixture();
    await f.begin();
    const source = f.starts[0]!.request.execution.id;
    f.starts[0]!.result.resolve({});
    await vi.waitFor(() => expect(f.store.execution(source)?.status).toBe("completed"));
    f.service.groups.tick();
    const { continuation } = await f.finish();
    expect(continuation.group?.rootDeliveryId).toBe(continuation.group?.sourceDeliveryId);
    expect(() =>
      f.store.browsers.saveContinuation({
        ...continuation,
        group: { ...continuation.group!, rootDeliveryId: "forged-root" },
      }),
    ).toThrow("identity changed");
    const context = {
      coordinatorId: "coord",
      groupId: "g",
      memberId: "m",
      triggerMessageId: "human",
      sourceEpochId: "epoch",
      purpose: "router",
      roster: [{ id: "m", name: "a" }],
      dispatchRootExecutionId: source,
    };
    expect(() =>
      checkToolContext(context, { coordinatorId: "coord", groupId: "g", memberId: "m" } as Parameters<
        typeof checkToolContext
      >[1]),
    ).toThrow("上下文无效");
    expect(f.service.health().healthy).toBe(true);
  });
  it("keeps attempted unknown outcomes and committed budget despite source cancellation", async () => {
    const f = await fixture();
    await f.begin();
    const source = f.starts[0]!.request.execution.id;
    f.starts[0]!.result.resolve({ output: "waiting" });
    await vi.waitFor(() => expect(f.store.execution(source)?.status).toBe("completed"));
    f.service.groups.tick();
    const { continuation } = await f.finish();
    f.service.groups.tick();
    await vi.waitFor(() => expect(f.starts).toHaveLength(2));
    f.starts[1]!.result.reject(new EngineOutcomeUnknown("response lost"));
    await vi.waitFor(() => expect(f.store.execution(continuation.executionId)?.status).toBe("unknown"));
    await f.service.cancel(source);
    f.service.groups.tick();
    f.service.startBrowserContinuations();
    const delivery = f.store.groups.deliveries("g").find((d) => d.executionId === continuation.executionId)!;
    expect(f.store.execution(continuation.executionId)).toMatchObject({ status: "unknown", attempts: 1 });
    expect(f.store.groups.roundSlot(delivery.id)?.state).toBe("committed");
    expect(f.store.groups.group("g")?.rounds?.used).toBe(1);
    expect(f.store.browsers.continuation(continuation.id)?.state).toBe("unknown");
    expect(f.starts).toHaveLength(2);
  });
});

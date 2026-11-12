import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import type { BrowserHostPort, BrowserControlRequest, EngineStartRequest } from "@cwb/runtime-core";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";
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

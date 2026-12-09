import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";
import { configureFixtureAgent } from "../engine-configuration/test-fixture.js";
import { buildRuntimeApi } from "../api.js";
const closes: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close();
});
it("uses the real Agent FIFO, defers only confirmed never-started shutdown work, and restores its fixed identity", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-cron-")),
    store = new RuntimeStorage(join(directory, "runtime.sqlite"));
  const starts = vi.fn(() => {
    let done!: (result: { output: string }) => void;
    const completion = new Promise<{ output: string }>((resolve) => {
      done = resolve;
    });
    return {
      completion,
      cancel: async () => {
        done({ output: "stopped" });
      },
      finish: () => done({ output: "scheduled done" }),
    };
  });
  const options = {
    store,
    executable: process.execPath,
    agentDataDirectory: join(directory, "agents"),
    adapterFactory: () => ({
      id: "codex",
      capabilities: {
        changeDirectoryInSession: true,
        insertAtToolBoundary: false,
        releaseExecutionWhileWaiting: false,
      },
      start: starts,
      respondApproval: async () => {},
      respondUserInput: async () => {},
    }),
  };
  const service = new RuntimeService(options);
  closes.push(async () => {
    await service.stopOwnedExecutions();
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  service.createAgent({ id: "agent", engine: "codex" });
  configureFixtureAgent(service, "agent");
  service.createConversation({ id: "conversation", agentId: "agent", cwd: directory });
  service.submit({ id: "interactive", conversationId: "conversation", input: "first" });
  await vi.waitFor(() => expect(starts).toHaveBeenCalledTimes(1));
  service.cron.create({
    id: "plan",
    name: "test",
    expression: "0 9 * * *",
    action: { type: "agent.message", payload: { conversationId: "conversation", input: "scheduled" } },
  });
  service.cron.start();
  const run = service.cron.runNow("plan", "manual");
  expect(store.execution(run.executionId)).toMatchObject({ status: "queued", attempts: 0 });
  expect(store.execution(run.executionId)?.humanMessage).toBeUndefined();
  expect(store.execution("interactive")?.humanMessage).toBe(true);
  service.cron.setEnabled("plan", false);
  expect(store.execution(run.executionId)?.status).toBe("queued");
  await service.stopOwnedExecutions();
  expect(store.cronRuns()[0]).toMatchObject({ executionId: run.executionId, shutdownDeferred: true });
  expect(store.execution(run.executionId)).toMatchObject({ status: "cancelled", attempts: 0 });
  store.saveExecution({ ...store.execution(run.executionId)!, humanMessage: true });
  const restarted = new RuntimeService(options);
  restarted.cron.start();
  await vi.waitFor(() => expect(starts).toHaveBeenCalledTimes(2));
  expect(store.cronPlans()[0]).toMatchObject({ enabled: false, pauseReason: "user" });
  expect(store.execution(run.executionId)).toMatchObject({ status: "running", attempts: 1 });
  expect(store.cronRuns()[0]?.shutdownDeferred).toBe(false);
  expect(store.execution(run.executionId)?.humanMessage).toBeUndefined();
  restarted.submit({ id: "second-interactive", conversationId: "conversation", input: "after original FIFO" });
  expect(store.execution("second-interactive")?.status).toBe("queued");
  starts.mock.results[1]!.value.finish();
  await vi.waitFor(() => expect(starts).toHaveBeenCalledTimes(3));
  restarted.cron.tick();
  expect(store.cronRuns()[0]?.state).toBe("completed");
  expect(store.cronRuns()).toHaveLength(1);
  await restarted.stopOwnedExecutions();
});
it("guards cron API auth/timezone, binds existing conversations and preserves manual idempotency", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-cron-api-")),
    store = new RuntimeStorage(":memory:");
  const service = new RuntimeService({
    store,
    executable: process.execPath,
    agentDataDirectory: join(directory, "agents"),
  });
  const token = "cron-fixture-local-token-with-thirty-two-characters",
    app = buildRuntimeApi({ service, token }),
    headers = { authorization: `Bearer ${token}` };
  closes.push(async () => {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  service.createAgent({ id: "agent", engine: "codex" });
  configureFixtureAgent(service, "agent");
  service.createConversation({ id: "conversation", agentId: "agent", cwd: directory });
  const body = {
    id: "plan",
    name: "test",
    expression: "0 9 * * *",
    action: { type: "agent.message", payload: { conversationId: "conversation", input: "hello" } },
  };
  expect((await app.inject({ method: "GET", url: "/cron/snapshot" })).statusCode).toBe(401);
  expect(
    (await app.inject({ method: "POST", url: "/cron/plans", headers, payload: { ...body, timezone: "UTC" } }))
      .statusCode,
  ).toBe(400);
  expect((await app.inject({ method: "POST", url: "/cron/plans", headers, payload: body })).statusCode).toBe(201);
  const post = (url: string, payload?: object) =>
    app.inject({ method: "POST", url, headers, ...(payload ? { payload } : {}) });
  const first = (await post("/cron/plans/plan/run", { requestId: "manual" })).json();
  const readReceipt = (plan = "plan", request = "manual") =>
    app.inject({ method: "GET", url: `/cron/plans/${plan}/manual-requests/${request}`, headers });
  expect((await readReceipt()).json()).toMatchObject({
    state: "found",
    planId: "plan",
    requestId: "manual",
    run: { id: first.id },
  });
  expect((await readReceipt("other")).statusCode).toBe(409);
  expect((await readReceipt("plan", "absent")).json()).toMatchObject({ state: "not_found" });
  for (const payload of [
    { ...body, extra: true },
    { ...body, action: { ...body.action, extra: true } },
    { ...body, action: { ...body.action, payload: { ...body.action.payload, extra: true } } },
  ])
    expect((await post("/cron/plans", payload)).statusCode).toBe(400);
  expect((await post("/cron/plans/plan/run", { requestId: "x", extra: true })).statusCode).toBe(400);
  expect((await post("/cron/plans/plan/run", { requestId: "manual" })).json().id).toBe(first.id);
  expect(
    (
      await post("/cron/plans/plan/edit", {
        expectedRevision: 1,
        name: "edited",
        expression: "0 10 * * *",
        input: "new",
      })
    ).statusCode,
  ).toBe(409);
  expect((await post("/cron/plans/plan/cancel-pending", { runId: first.id })).statusCode).toBe(200);
  const second = (await post("/cron/plans/plan/run", { requestId: "second" })).json();
  expect((await post("/cron/plans/plan/cancel-pending", { runId: first.id })).statusCode).toBe(409);
  expect(service.cron.snapshot().runs.find((run) => run.id === second.id)?.state).toBe("pending");
  expect((await post("/cron/plans/plan/cancel-pending", { runId: second.id })).statusCode).toBe(200);
  expect(
    (
      await post("/cron/plans/plan/edit", {
        expectedRevision: 1,
        name: "edited",
        expression: "0 10 * * *",
        input: "new",
      })
    ).statusCode,
  ).toBe(200);
  expect((await app.inject({ method: "DELETE", url: "/cron/plans/plan", headers })).statusCode).toBe(200);
  expect((await app.inject({ method: "GET", url: "/cron/snapshot", headers })).json().plans).toEqual([]);
  const tick = vi.spyOn(service.cron, "tick");
  expect((await readReceipt()).json()).toMatchObject({ state: "found", run: { id: first.id } });
  expect(tick).not.toHaveBeenCalled();
  expect((await post("/cron/plans/plan/run", { requestId: "manual" })).json().id).toBe(first.id);
});

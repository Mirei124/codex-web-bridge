import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { CronActionRegistry, type CronActionObservation } from "./actions.js";
import { CronService } from "./service.js";
const closes: Array<() => void> = [];
afterEach(() => {
  closes
    .splice(0)
    .reverse()
    .forEach((close) => close());
});
function setup(path = ":memory:") {
  const store = new RuntimeStorage(path),
    registry = new CronActionRegistry();
  let now = new Date("2026-11-10T00:00:00Z"),
    writable = true,
    allowed = true,
    admission = 0;
  const observations = new Map<string, CronActionObservation>();
  const dispatch = vi.fn((run: { executionId: string }) => {
    observations.set(run.executionId, { state: "active" });
  });
  registry.register({
    type: "test",
    retryOwner: "runtime",
    validate: () => {},
    inspect: (run) => observations.get(run.executionId) ?? { state: "absent" },
    canDispatch: () => allowed,
    dispatch,
  });
  const service = new CronService({
    store,
    registry,
    clock: () => now,
    timezone: () => "UTC",
    admissionClock: () => admission,
    assertWritable: () => {
      if (!writable) throw new Error("faulted");
    },
    write: (operation) => {
      if (!writable) throw new Error("faulted");
      return operation();
    },
  });
  const close = () => {
    service.seal();
    store.close();
  };
  closes.push(close);
  const plan = service.create({
    id: "plan",
    name: "test",
    expression: "* * * * *",
    action: { type: "test", payload: {} },
  });
  return {
    store,
    service,
    dispatch,
    observations,
    plan,
    close: () => {
      closes.splice(closes.indexOf(close), 1);
      close();
    },
    advanceAdmission: (ms = 1000) => {
      admission += ms;
    },
    setTime: (value: string) => {
      now = new Date(value);
    },
    setWritable: (value: boolean) => {
      writable = value;
    },
    setAllowed: (value: boolean) => {
      allowed = value;
    },
  };
}
describe("durable general cron dispatch", () => {
  it("rejects a stale pending target after A dispatches and a new slot B appears", () => {
    const { service, store } = setup();
    const first = service.runNow("plan", "first");
    service.start();
    const second = service.runNow("plan", "second");
    expect(second.id).not.toBe(first.id);
    expect(() => service.cancelPending("plan", first.id)).toThrow("已变化");
    expect(store.cronPending("plan")?.id).toBe(second.id);
    service.cancelPending("plan", second.id);
    expect(store.cronPending("plan")).toBeUndefined();
  });
  it("schedules and replays manual ACKs without scanning accumulated run history", () => {
    const { service, store, dispatch } = setup();
    const history = vi.spyOn(store, "cronRuns").mockImplementation(() => {
      throw new Error("history scan forbidden in scheduler");
    });
    service.start();
    const first = service.runNow("plan", "first");
    service.runNow("plan", "next");
    service.tick();
    expect(service.runNow("plan", "first").id).toBe(first.id);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(history).not.toHaveBeenCalled();
    service.cancelPending("plan", store.cronPending("plan")!.id);
    expect(() =>
      service.edit("plan", { expectedRevision: 1, name: "test", expression: "0 10 * * *", input: "new" }),
    ).toThrow("未完成");
  });
  it("start is idempotent and unchanged observations do not rewrite a long run", () => {
    const { service, store } = setup();
    service.start();
    service.start();
    service.runNow("plan", "first");
    service.tick();
    const save = vi.spyOn(store, "finishCronRun");
    service.tick();
    service.tick();
    expect(save).not.toHaveBeenCalled();
  });
  it("isolates malformed plan handlers with a visible diagnostic", () => {
    const { service, store } = setup();
    const plan = store.cronPlans()[0]!;
    store.saveCronPlan({ ...plan, action: { type: "missing", payload: {} } });
    service.runNow("plan", "first");
    service.start();
    expect(service.snapshot().ready).toBe(true);
    expect(service.snapshot().planErrors?.plan).toContain("Unsupported");
  });
  it("does not execute before readiness; repeated triggers coalesce while active", () => {
    const { service, dispatch, store, setTime } = setup();
    service.runNow("plan", "first");
    expect(dispatch).not.toHaveBeenCalled();
    service.start();
    expect(dispatch).toHaveBeenCalledTimes(1);
    service.runNow("plan", "next");
    service.runNow("plan", "more");
    setTime("2026-11-11T00:00:00Z");
    service.tick();
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(store.cronRuns().map((run) => run.state)).toEqual(["active", "pending"]);
    const first = store.cronRuns()[0]!;
    expect(service.runNow("plan", "first").executionId).toBe(first.executionId);
  });
  it("pauses failures before considering the merged slot; enabling does not replay failed run", () => {
    const { service, store, observations, dispatch, advanceAdmission } = setup();
    service.start();
    const first = service.runNow("plan", "first");
    service.runNow("plan", "next");
    observations.set(first.executionId, { state: "failed", error: "safe retries exhausted" });
    service.tick();
    expect(store.cronPlans()[0]).toMatchObject({ enabled: false, pauseReason: "failed" });
    expect(dispatch).toHaveBeenCalledTimes(1);
    advanceAdmission();
    service.setEnabled("plan", true);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch.mock.calls[1]![0].executionId).not.toBe(first.executionId);
  });
  it("disabling leaves dispatched work alone and preserves pending until re-enabled", () => {
    const { service, observations, store, dispatch, advanceAdmission } = setup();
    service.start();
    const first = service.runNow("plan", "first");
    service.runNow("plan", "next");
    service.setEnabled("plan", false);
    observations.set(first.executionId, { state: "completed" });
    service.tick();
    expect(store.cronRuns().map((run) => run.state)).toEqual(["completed", "pending"]);
    expect(dispatch).toHaveBeenCalledTimes(1);
    advanceAdmission();
    service.setEnabled("plan", true);
    expect(dispatch).toHaveBeenCalledTimes(2);
  });
  it("holds unknown outcomes and recovers an absent dispatch identity without duplicating its merged slot", () => {
    const { service, observations, store, dispatch, advanceAdmission } = setup();
    service.start();
    const first = service.runNow("plan", "first");
    service.runNow("plan", "next");
    observations.set(first.executionId, { state: "unknown" });
    service.tick();
    service.tick();
    expect(dispatch).toHaveBeenCalledTimes(1);
    // Simulate recovery of a durable dispatch intent whose runtime transaction never committed.
    store.saveCronRun({ ...store.cronRuns()[0]!, state: "dispatching" });
    observations.delete(first.executionId);
    advanceAdmission();
    service.tick();
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch.mock.calls[1]![0].executionId).toBe(first.executionId);
    expect(store.cronRuns()).toHaveLength(2);
  });
  it("seals before stop, and write failure or Agent admission prevents new dispatch", () => {
    const { service, dispatch, setWritable, setAllowed } = setup();
    setAllowed(false);
    service.start();
    service.runNow("plan", "first");
    expect(dispatch).not.toHaveBeenCalled();
    setAllowed(true);
    setWritable(false);
    expect(() => service.tick()).toThrow("faulted");
    expect(dispatch).not.toHaveBeenCalled();
    setWritable(true);
    service.seal();
    service.tick();
    expect(dispatch).not.toHaveBeenCalled();
    expect(() => service.start()).toThrow("sealed");
  });
  it("never blindly redispatches an unexpected dispatch error", () => {
    const { service, dispatch, store } = setup();
    dispatch.mockImplementation(() => {
      throw new Error("lost ACK");
    });
    service.start();
    service.runNow("plan", "first");
    service.tick();
    expect(store.cronRuns()[0]?.state).toBe("unknown");
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
  it("explicitly cancels only unsent pending work", () => {
    const { service, store } = setup();
    service.runNow("plan", "first");
    service.cancelPending("plan", store.cronPending("plan")!.id);
    expect(store.cronRuns()[0]).toMatchObject({ state: "cancelled", error: "用户取消未入队的合并待执行项" });
    expect(() => service.cancelPending("plan", "old-run")).toThrow("已变化");
  });
});

it("admits one earliest-due run per device second across manual triggers and never banks idle tokens", () => {
  const f = setup();
  f.setTime("2026-11-10T00:00:20Z");
  const newer = f.service.runNow("plan", "newer");
  f.service.create({ id: "older-plan", name: "older", expression: "0 9 * * *", action: { type: "test", payload: {} } });
  f.setTime("2026-11-10T00:00:10Z");
  const older = f.service.runNow("older-plan", "older");
  f.setTime("2026-11-10T00:00:30Z");
  f.service.start();
  expect(f.dispatch.mock.calls[0][0].executionId).toBe(older.executionId);
  f.advanceAdmission(999);
  f.service.tick();
  f.service.setEnabled("plan", true);
  expect(f.dispatch).toHaveBeenCalledTimes(1);
  f.advanceAdmission(1);
  f.service.tick();
  expect(f.dispatch.mock.calls[1][0].executionId).toBe(newer.executionId);
  f.observations.set(older.executionId, { state: "completed" });
  f.observations.set(newer.executionId, { state: "completed" });
  f.service.runNow("plan", "later-a");
  f.service.runNow("older-plan", "later-b");
  expect(f.dispatch).toHaveBeenCalledTimes(2);
  f.advanceAdmission(100000);
  f.service.tick();
  f.service.tick();
  expect(f.dispatch).toHaveBeenCalledTimes(3);
  f.advanceAdmission(999);
  f.service.tick();
  expect(f.dispatch).toHaveBeenCalledTimes(3);
  f.advanceAdmission(1);
  f.service.tick();
  expect(f.dispatch).toHaveBeenCalledTimes(4);
});
it("does not use wall-clock jumps or readiness polling to bypass admission or scan history", () => {
  const f = setup();
  f.service.start();
  const first = f.service.runNow("plan", "first");
  f.observations.set(first.executionId, { state: "completed" });
  f.service.runNow("plan", "second");
  f.setTime("2026-11-12T00:00:00Z");
  f.service.tick();
  expect(f.dispatch).toHaveBeenCalledTimes(1);
  const history = vi.spyOn(f.store, "cronRuns").mockImplementation(() => {
    throw Error("history forbidden");
  });
  expect(f.service.isReady()).toBe(true);
  expect(history).not.toHaveBeenCalled();
  f.advanceAdmission();
  f.service.tick();
  expect(f.dispatch).toHaveBeenCalledTimes(2);
});

it("never resumes unknown or explicitly cancelled identities and never re-enables a failed plan", () => {
  const f = setup();
  f.service.start();
  const original = f.service.runNow("plan", "first");
  f.store.saveCronRun({ ...f.store.cronRuns()[0]!, state: "unknown", shutdownDeferred: true });
  f.observations.set(original.executionId, { state: "deferred" });
  f.advanceAdmission();
  f.service.tick();
  expect(f.dispatch).toHaveBeenCalledTimes(1);
  expect(f.store.cronRuns()[0].state).toBe("unknown");
  f.observations.set(original.executionId, { state: "cancelled" });
  f.service.tick();
  expect(f.dispatch).toHaveBeenCalledTimes(1);
  expect(f.store.cronRuns()[0].state).toBe("cancelled");
  const next = f.service.runNow("plan", "next");
  f.advanceAdmission();
  f.service.tick();
  f.observations.set(next.executionId, { state: "failed" });
  f.service.tick();
  expect(f.store.cronPlans()[0]).toMatchObject({ enabled: false, pauseReason: "failed" });
  f.advanceAdmission(10000);
  f.service.tick();
  expect(f.dispatch).toHaveBeenCalledTimes(2);
  expect(f.store.cronPlans()[0].enabled).toBe(false);
});

it("dispatches an independent registered action while an Agent is manually paused", () => {
  const f = setup();
  f.store.createAgent({ id: "a", engine: "codex", manuallyPaused: true });
  f.service.start();
  const run = f.service.runNow("plan", "independent");
  expect(f.dispatch).toHaveBeenCalledWith(expect.objectContaining({ executionId: run.executionId }));
  expect(f.store.agents()[0]?.manuallyPaused).toBe(true);
});

it("persists two missed one-time occurrences at stable start and admits each only once across restarts", () => {
  const directory = mkdtempSync(join(tmpdir(), "cwb-cron-once-"));
  closes.push(() => rmSync(directory, { recursive: true, force: true }));
  const database = join(directory, "runtime.sqlite");
  const first = setup(database);
  first.service.setEnabled("plan", false);
  for (const id of ["one", "two"]) {
    first.service.create({
      id,
      name: id,
      localAt: "2026-11-10T01:30",
      action: { type: "test", payload: {} },
    });
  }
  first.setTime("2026-11-11T10:00:00Z");
  first.setAllowed(false);
  expect(first.store.cronRuns()).toHaveLength(0);
  first.service.start();
  const pending = first.store.cronRuns();
  expect(pending).toHaveLength(2);
  for (const run of pending) {
    expect(run).toMatchObject({ source: "schedule", scheduledAt: "2026-11-10T01:30:00.000Z", state: "pending" });
    expect(first.store.cronPlans().find((plan) => plan.id === run.planId)?.once?.runId).toBe(run.id);
  }
  expect(first.dispatch).not.toHaveBeenCalled();
  first.close();

  const restarted = setup(database);
  restarted.setTime("2026-11-11T10:00:01Z");
  restarted.service.start();
  expect(restarted.dispatch).toHaveBeenCalledTimes(1);
  restarted.advanceAdmission(999);
  restarted.service.tick();
  expect(restarted.dispatch).toHaveBeenCalledTimes(1);
  restarted.advanceAdmission(1);
  restarted.service.tick();
  expect(restarted.dispatch.mock.calls.map(([run]) => run.executionId)).toEqual(pending.map((run) => run.executionId));
  for (const run of pending) restarted.observations.set(run.executionId, { state: "completed" });
  restarted.service.tick();
  restarted.close();

  const reopened = setup(database);
  reopened.setTime("2026-11-15T10:00:00Z");
  reopened.service.start();
  expect(reopened.dispatch).not.toHaveBeenCalled();
  expect(reopened.store.cronRuns().map(({ id, state }) => ({ id, state }))).toEqual(
    pending.map(({ id }) => ({ id, state: "completed" })),
  );
  reopened.close();
});

it("runs a paused one-time plan manually without consuming its due time or replaying its receipt", () => {
  const { service, store, observations, dispatch, advanceAdmission, setTime } = setup();
  service.setEnabled("plan", false);
  const once = service.create({
    id: "once",
    name: "once",
    localAt: "2026-11-10T01:00",
    action: { type: "test", payload: {} },
  });
  service.setEnabled(once.id, false);
  service.start();
  const run = service.runNow(once.id, "paused-manual");
  expect(run).toMatchObject({ source: "manual", state: "dispatching", manualWhilePaused: true });
  expect(service.runNow(once.id, "paused-manual").id).toBe(run.id);
  expect(service.manualReceipt(once.id, "paused-manual")).toMatchObject({ state: "found", run: { id: run.id } });
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(store.cronPlans().find((plan) => plan.id === once.id)).toMatchObject({
    enabled: false,
    pauseReason: "user",
    nextDue: once.nextDue,
    once: { localAt: once.once!.localAt },
  });

  observations.set(run.executionId, { state: "completed" });
  advanceAdmission();
  setTime("2026-11-11T00:00:00Z");
  service.tick();
  expect(dispatch).toHaveBeenCalledTimes(1);
  const resumed = service.setEnabled(once.id, true);
  expect(resumed.once?.runId).toBeDefined();
  expect(resumed.once?.runId).not.toBe(run.id);
  expect(dispatch).toHaveBeenCalledTimes(2);
});

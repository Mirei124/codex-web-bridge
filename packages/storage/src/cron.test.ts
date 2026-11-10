import { afterEach, describe, expect, it } from "vitest";
import { RuntimeStorage } from "./runtime.js";
import type { CronPlan, CronRun } from "@cwb/runtime-core";
const stores: RuntimeStorage[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});
const now = "2026-11-10T00:00:00.000Z";
function setup() {
  const store = new RuntimeStorage(":memory:");
  stores.push(store);
  const plan: CronPlan = {
    id: "plan",
    name: "Daily",
    expression: "0 9 * * *",
    action: { type: "agent.message", payload: { conversationId: "conversation", input: "hello" } },
    enabled: true,
    revision: 1,
    createdAt: now,
    updatedAt: now,
    nextDue: "2026-11-10T01:00:00.000Z",
    cursorTimezone: "Asia/Shanghai",
  };
  store.createCronPlan(plan);
  const run = (id: string): CronRun => ({
    id,
    planId: plan.id,
    planRevision: 1,
    executionId: `execution-${id}`,
    action: plan.action,
    state: "pending",
    source: "manual",
    scheduledAt: now,
    coveredThrough: now,
    createdAt: now,
    updatedAt: now,
  });
  return { store, plan, run };
}
describe("durable cron identities and coalescing", () => {
  it("coalesces triggers into one unsent identity, preserving both manual ACK mappings", () => {
    const { store, plan, run } = setup();
    const first = store.triggerCron(plan, run("first"), "request-1");
    const nextPlan = { ...plan, nextDue: "2026-11-11T01:00:00.000Z" };
    const second = store.triggerCron(
      nextPlan,
      { ...run("second"), coveredThrough: "2026-11-10T01:00:00.000Z" },
      "request-2",
    );
    expect(second.id).toBe(first.id);
    expect(second.executionId).toBe(first.executionId);
    expect(store.cronRuns()).toHaveLength(1);
    expect(store.cronPlans()[0].nextDue).toBe(nextPlan.nextDue);
    expect(store.cronManualRequest("request-2")?.runId).toBe(first.id);
    const rollback = store.triggerCron(nextPlan, { ...run("rollback"), coveredThrough: "2026-11-09T00:00:00.000Z" });
    expect(rollback.coveredThrough).toBe(second.coveredThrough);
    store.saveCronPlan({ ...nextPlan, enabled: false });
    expect(store.triggerCron(plan, run("third"), "request-1").id).toBe(first.id);
  });
  it("permits one active plus one unsent slot, but never two active runs", () => {
    const { store, plan, run } = setup();
    const first = store.triggerCron(plan, run("first"));
    store.saveCronRun({ ...first, state: "dispatching" });
    const pending = store.triggerCron(plan, run("pending"));
    expect(() => store.saveCronRun({ ...pending, state: "active" })).toThrow();
    expect(store.cronRuns().find((item) => item.id === pending.id)?.state).toBe("pending");
    store.saveCronRun({ ...first, state: "unknown" });
    expect(() => store.saveCronRun({ ...pending, state: "dispatching" })).toThrow();
  });
  it("atomically pauses a failed plan without removing the coalesced slot", () => {
    const { store, plan, run } = setup();
    const first = store.triggerCron(plan, run("first"));
    store.saveCronRun({ ...first, state: "active" });
    store.triggerCron(plan, run("pending"));
    store.finishCronRun({ ...first, state: "failed" }, { ...plan, enabled: false, pauseReason: "failed" });
    expect(store.cronPlans()[0]).toMatchObject({ enabled: false, pauseReason: "failed" });
    expect(store.cronRuns().map((item) => item.state)).toEqual(["failed", "pending"]);
    expect(() => store.triggerCron(plan, run("new"))).toThrow("disabled");
  });
  it("rolls back run and cursor on conflicting manual identity", () => {
    const { store, plan, run } = setup();
    store.triggerCron(plan, run("first"), "request");
    const other = { ...plan, id: "other" };
    store.createCronPlan(other);
    expect(() => store.triggerCron(other, { ...run("other"), planId: "other" }, "request")).toThrow("another plan");
    expect(store.cronRuns("other")).toEqual([]);
    expect(() => store.triggerCron({ ...plan, revision: 2 }, run("new"))).toThrow("changed");
  });
});

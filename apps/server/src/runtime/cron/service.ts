import { randomUUID } from "node:crypto";
import type { CronPlan, CronRun, CronSnapshot } from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";
import { advanceSchedule, deviceTimezone, nextOccurrence } from "./schedule.js";
import { CronActionRegistry } from "./actions.js";

interface CronOptions {
  readonly store: RuntimeStorage;
  readonly registry: CronActionRegistry;
  readonly assertWritable: () => void;
  readonly write: <T>(operation: () => T) => T;
  readonly clock?: () => Date;
  readonly timezone?: () => string;
}
/** Timers only wake the durable scheduler. Neither observations nor browser state own runs. */
export class CronService {
  private ready = false;
  private sealed = false;
  private error?: string;
  private readonly planErrors = new Map<string, string>();
  private timer?: ReturnType<typeof setTimeout>;
  private readonly clock: () => Date;
  private readonly timezone: () => string;
  constructor(private readonly options: CronOptions) {
    this.clock = options.clock ?? (() => new Date());
    this.timezone = options.timezone ?? deviceTimezone;
  }
  snapshot(): CronSnapshot {
    return {
      timezone: this.timezone(),
      ready: this.ready && !this.sealed,
      plans: this.options.store.cronPlans().filter((plan) => !plan.deletedAt),
      runs: this.options.store.cronRuns(),
      error: this.error,
      planErrors: Object.fromEntries(this.planErrors),
    };
  }
  /** Called only after storage recovery, handler registration and loopback listen succeed. */
  start(): void {
    if (this.sealed) throw new Error("Cron is sealed for shutdown");
    if (this.ready) return;
    this.options.assertWritable();
    this.error = undefined;
    this.ready = true;
    try {
      this.tick();
      this.arm();
    } catch (error) {
      this.ready = false;
      this.error = error instanceof Error ? error.message : "调度启动失败";
      throw error;
    }
  }
  seal(): void {
    this.sealed = true;
    this.ready = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
  private arm(): void {
    if (!this.ready || this.sealed) return;
    this.timer = setTimeout(() => {
      try {
        this.tick();
      } catch (error) {
        this.error = error instanceof Error ? error.message : "调度故障，需要核对服务状态";
        this.ready = false;
      }
      this.arm();
    }, 500);
    this.timer.unref();
  }
  create(input: { id: string; name: string; expression: string; action: CronPlan["action"] }): CronPlan {
    this.options.assertWritable();
    const existing = this.options.store.cronPlans().find((item) => item.id === input.id);
    if (existing) {
      if (
        !existing.deletedAt &&
        existing.name === input.name &&
        existing.expression === input.expression &&
        JSON.stringify(existing.action) === JSON.stringify(input.action)
      )
        return existing;
      throw new RuntimeServiceError("计划 ID 已存在且内容不同");
    }
    this.options.registry.require(input.action);
    const now = this.clock().toISOString(),
      timezone = this.timezone();
    const plan: CronPlan = {
      ...input,
      revision: 1,
      enabled: true,
      createdAt: now,
      updatedAt: now,
      nextDue: this.validateNext(input.expression, now, timezone),
      cursorTimezone: timezone,
    };
    this.options.write(() => this.options.store.createCronPlan(plan));
    return plan;
  }
  edit(id: string, input: { expectedRevision: number; name: string; expression: string; input: string }): CronPlan {
    this.options.assertWritable();
    const plan = this.plan(id);
    this.assertIdle(id);
    if (plan.revision !== input.expectedRevision) throw new RuntimeServiceError("计划已变化，请重新读取");
    if (plan.action.type !== "agent.message") throw new RuntimeServiceError("该动作不支持此编辑入口", 400);
    const action = { ...plan.action, payload: { ...plan.action.payload, input: input.input } };
    this.options.registry.require(action);
    const now = this.clock().toISOString(),
      timezone = this.timezone();
    const updated = {
      ...plan,
      name: input.name,
      expression: input.expression,
      action,
      revision: plan.revision + 1,
      updatedAt: now,
      nextDue: this.validateNext(input.expression, now, timezone),
      cursorTimezone: timezone,
    };
    this.options.write(() => this.options.store.saveCronPlan(updated));
    return updated;
  }
  delete(id: string): void {
    this.options.assertWritable();
    const plan = this.plan(id);
    this.assertIdle(id);
    const now = this.clock().toISOString();
    // Keep a tombstone and run history so lost manual ACKs remain idempotent.
    this.options.write(() =>
      this.options.store.saveCronPlan({ ...plan, enabled: false, deletedAt: now, updatedAt: now }),
    );
  }
  private assertIdle(id: string): void {
    if (
      this.options.store.cronRuns(id).some((run) => ["pending", "dispatching", "active", "unknown"].includes(run.state))
    )
      throw new RuntimeServiceError("计划仍有未完成项；请先处理执行或显式取消未入队合并项");
  }
  setEnabled(id: string, enabled: boolean): CronPlan {
    this.options.assertWritable();
    const plan = this.plan(id),
      now = this.clock().toISOString(),
      timezone = this.timezone();
    const updated: CronPlan = {
      ...plan,
      enabled,
      pauseReason: enabled ? undefined : "user",
      updatedAt: now,
      nextDue: enabled && !plan.enabled ? nextOccurrence(plan.expression, now, timezone) : plan.nextDue,
      cursorTimezone: enabled ? timezone : plan.cursorTimezone,
    };
    this.options.write(() => this.options.store.saveCronPlan(updated));
    this.tick();
    return updated;
  }
  runNow(id: string, requestId: string): CronRun {
    this.options.assertWritable();
    const previous = this.options.store.cronManualRequest(requestId);
    if (previous) {
      if (previous.planId !== id) throw new RuntimeServiceError("触发请求 ID 已属于其他计划");
      return this.options.store.cronRuns(id).find((run) => run.id === previous.runId)!;
    }
    const plan = this.plan(id);
    if (!plan.enabled) throw new RuntimeServiceError("请先启用计划");
    const run = this.trigger(plan, "manual", this.clock().toISOString(), requestId);
    this.tick();
    return this.options.store.cronRuns(id).find((item) => item.id === run.id)!;
  }
  cancelPending(id: string): void {
    this.options.assertWritable();
    this.plan(id);
    const run = this.options.store.cronRuns(id).find((item) => item.state === "pending");
    if (!run) throw new RuntimeServiceError("没有未入队的合并待执行项");
    this.options.write(() =>
      this.options.store.saveCronRun({
        ...run,
        state: "cancelled",
        error: "用户取消未入队的合并待执行项",
        updatedAt: this.clock().toISOString(),
      }),
    );
  }
  tick(): void {
    if (!this.ready || this.sealed) return;
    this.options.assertWritable();
    const now = this.clock().toISOString(),
      timezone = this.timezone();
    for (let plan of this.options.store.cronPlans().filter((item) => !item.deletedAt)) {
      try {
        const active = this.options.store
          .cronRuns(plan.id)
          .find((run) => ["dispatching", "active", "unknown"].includes(run.state));
        if (active) {
          const observation = this.options.registry.require(active.action).inspect(active);
          if (observation.state !== "absent" && observation.state !== "deferred") {
            const updated = { ...active, state: observation.state, error: observation.error, updatedAt: now };
            if (observation.state === "failed")
              plan = { ...plan, enabled: false, pauseReason: "failed", updatedAt: now };
            if (active.state !== updated.state || active.error !== updated.error)
              this.options.write(() =>
                this.options.store.finishCronRun(updated, observation.state === "failed" ? plan : undefined),
              );
          } else if (observation.state === "deferred" || active.state === "dispatching") {
            // No runtime row means write-before-execute submit never committed. Keep
            // this identity separate from the newer coalesced pending slot.
            const handler = this.options.registry.require(active.action);
            if (plan.enabled && handler.canDispatch(active)) this.dispatch(active);
          }
        }
        if (!plan.enabled) continue;
        // A device timezone change affects future occurrences, not an already due catch-up.
        const advancement = advanceSchedule(plan.expression, plan.nextDue, now, plan.cursorTimezone);
        if (advancement.due) {
          const nextDue =
            timezone === plan.cursorTimezone ? advancement.nextDue : nextOccurrence(plan.expression, now, timezone);
          plan = { ...plan, nextDue, cursorTimezone: timezone, updatedAt: now };
          this.trigger(plan, "schedule", now);
        } else if (timezone !== plan.cursorTimezone) {
          plan = {
            ...plan,
            nextDue: nextOccurrence(plan.expression, now, timezone),
            cursorTimezone: timezone,
            updatedAt: now,
          };
          this.options.write(() => this.options.store.saveCronPlan(plan));
        }
        const runs = this.options.store.cronRuns(plan.id);
        if (runs.some((run) => ["dispatching", "active", "unknown"].includes(run.state))) continue;
        const pending = runs.find((run) => run.state === "pending");
        if (!pending) continue;
        const handler = this.options.registry.require(pending.action);
        if (!handler.canDispatch(pending)) continue;
        this.options.write(() => this.options.store.saveCronRun({ ...pending, state: "dispatching", updatedAt: now }));
        // Handler must use the fixed durable execution identity and the normal runtime queue.
        // If it throws, the dispatch intent remains visible and is inspected before any retry.
        this.dispatch(pending);
        this.planErrors.delete(plan.id);
      } catch (error) {
        // Persistence faults are global; ordinary invalid handler/cursor data is isolated.
        this.options.assertWritable();
        this.planErrors.set(plan.id, error instanceof Error ? error.message : "计划调度失败");
      }
    }
  }
  private dispatch(run: CronRun): void {
    try {
      this.options.registry.require(run.action).dispatch(run);
    } catch (error) {
      // An unexpected ACK/dispatch failure never creates a new execution identity.
      // A later read-only observation may prove the original execution's outcome.
      this.options.write(() =>
        this.options.store.saveCronRun({
          ...run,
          state: "unknown",
          updatedAt: this.clock().toISOString(),
          error: error instanceof Error ? error.message : "派发结果未确认",
        }),
      );
    }
  }
  private trigger(plan: CronPlan, source: CronRun["source"], now: string, requestId?: string): CronRun {
    const run: CronRun = {
      id: randomUUID(),
      planId: plan.id,
      planRevision: plan.revision,
      action: plan.action,
      executionId: randomUUID(),
      state: "pending",
      source,
      scheduledAt: source === "schedule" ? this.plan(plan.id).nextDue : now,
      coveredThrough: now,
      createdAt: now,
      updatedAt: now,
    };
    return this.options.write(() => this.options.store.triggerCron(plan, run, requestId));
  }
  private validateNext(expression: string, now: string, timezone: string): string {
    try {
      return nextOccurrence(expression, now, timezone);
    } catch (error) {
      throw new RuntimeServiceError(error instanceof Error ? error.message : "无效 Cron 表达式", 400);
    }
  }
  private plan(id: string): CronPlan {
    const plan = this.options.store.cronPlans().find((item) => item.id === id);
    if (!plan || plan.deletedAt) throw new RuntimeServiceError("计划不存在", 404);
    return plan;
  }
}

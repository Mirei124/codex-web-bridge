import { randomUUID } from "node:crypto";
import type { CronPlan, CronRun, CronSnapshot, CronManualReceipt } from "@cwb/runtime-core";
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
  readonly admissionClock?: () => number;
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
  private readonly admissionClock: () => number;
  private lastAdmission = -Infinity;
  constructor(private readonly options: CronOptions) {
    this.clock = options.clock ?? (() => new Date());
    this.timezone = options.timezone ?? deviceTimezone;
    this.admissionClock = options.admissionClock ?? (() => performance.now());
  }
  isReady(): boolean {
    return this.ready && !this.sealed;
  }
  snapshot(): CronSnapshot {
    return {
      timezone: this.timezone(),
      ready: this.isReady(),
      plans: this.options.store.cronPlans().filter((plan) => !plan.deletedAt),
      runs: this.options.store.cronRuns(),
      error: this.error,
      planErrors: Object.fromEntries(this.planErrors),
    };
  }
  manualReceipt(planId: string, requestId: string): CronManualReceipt {
    const reference = this.options.store.cronManualRequest(requestId);
    if (!reference) return { state: "not_found", planId, requestId };
    if (reference.planId !== planId) throw new RuntimeServiceError("原触发请求属于其他计划", 409);
    const run = this.options.store.cronRun(reference.runId);
    if (!run || run.planId !== planId) throw new RuntimeServiceError("原触发记录需要人工核对", 409);
    return { state: "found", planId, requestId, run };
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
    if (this.options.store.cronHasUnfinished(id))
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
      return this.options.store.cronRun(previous.runId)!;
    }
    const plan = this.plan(id);
    if (!plan.enabled) throw new RuntimeServiceError("请先启用计划");
    const run = this.trigger(plan, "manual", this.clock().toISOString(), requestId);
    this.tick();
    return this.options.store.cronRun(run.id)!;
  }
  cancelPending(id: string, runId: string): void {
    this.options.assertWritable();
    this.plan(id);
    const run = this.options.store.cronPending(id);
    if (!run || run.id !== runId) throw new RuntimeServiceError("目标合并项已变化或已入队，请刷新后核对");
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
    const candidates: { run: CronRun; pending: boolean; order: number }[] = [];
    let order = 0;
    for (let plan of this.options.store.cronPlans().filter((item) => !item.deletedAt)) {
      const stableOrder = order++;
      try {
        const active = this.options.store.cronActive(plan.id);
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
          } else if (
            active.state !== "unknown" &&
            ((observation.state === "deferred" && (plan.enabled || active.shutdownDeferred)) ||
              (observation.state === "absent" && active.state === "dispatching" && plan.enabled))
          ) {
            // Only a proven never-started original identity may resume. Pausing
            // future triggers does not revoke an already admitted shutdown-deferred run.
            candidates.push({ run: active, pending: false, order: stableOrder });
          }
        }
        if (!plan.enabled) continue;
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
        if (this.options.store.cronActive(plan.id)) continue;
        const pending = this.options.store.cronPending(plan.id);
        if (pending) candidates.push({ run: pending, pending: true, order: stableOrder });
      } catch (error) {
        this.options.assertWritable();
        this.planErrors.set(plan.id, error instanceof Error ? error.message : "计划调度失败");
      }
    }
    candidates.sort(
      (a, b) =>
        a.run.scheduledAt.localeCompare(b.run.scheduledAt) ||
        a.run.createdAt.localeCompare(b.run.createdAt) ||
        a.order - b.order ||
        a.run.id.localeCompare(b.run.id),
    );
    for (const candidate of candidates) {
      if (this.admissionClock() - this.lastAdmission < 1000) break;
      try {
        const handler = this.options.registry.require(candidate.run.action);
        if (!handler.canDispatch(candidate.run)) continue;
        if (candidate.pending)
          this.options.write(() =>
            this.options.store.saveCronRun({ ...candidate.run, state: "dispatching", updatedAt: now }),
          );
        // Reserve before dispatch: an unknown ACK consumes this slot too. Never
        // accumulate catch-up tokens or multiply Runtime's own safe retry budget.
        this.lastAdmission = this.admissionClock();
        this.dispatch(candidate.run);
        this.planErrors.delete(candidate.run.planId);
        break;
      } catch (error) {
        this.options.assertWritable();
        this.planErrors.set(candidate.run.planId, error instanceof Error ? error.message : "计划调度失败");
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

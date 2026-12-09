import { randomUUID } from "node:crypto";
import type {
  CronPlan,
  CronRun,
  CronSnapshot,
  CronManualReceipt,
  CronPlanCreate,
  CronPlanEdit,
  CronScheduleInput,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";
import { advanceSchedule, deviceTimezone, nextOccurrence, onceOccurrence } from "./schedule.js";
import type { CronBashAction } from "./bash.js";
import { CronActionRegistry } from "./actions.js";

interface CronOptions {
  readonly store: RuntimeStorage;
  readonly registry: CronActionRegistry;
  readonly bash?: CronBashAction;
  readonly assertTarget?: (action: CronPlan["action"], rejectGroup?: boolean) => void;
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
  onPlanChanged?: (planId: string) => void;
  constructor(private readonly options: CronOptions) {
    this.clock = options.clock ?? (() => new Date());
    this.timezone = options.timezone ?? deviceTimezone;
    this.admissionClock = options.admissionClock ?? (() => performance.now());
  }
  currentTimezone(): string {
    return this.timezone();
  }
  isReady(): boolean {
    return this.ready && !this.sealed;
  }
  snapshot(): CronSnapshot {
    return {
      timezone: this.timezone(),
      ready: this.isReady(),
      plans: this.options.store.cronPlans().filter((plan) => !plan.deletedAt),
      runs: this.options.store.cronRunSummaries(),
      error: this.error,
      planErrors: Object.fromEntries(this.planErrors),
    };
  }
  runDetails(runId: string): CronRun {
    const run = this.options.store.cronRun(runId);
    if (!run) throw new RuntimeServiceError("计划运行不存在", 404);
    return run;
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
  async closeBash(): Promise<void> {
    await this.options.bash?.close();
  }
  stopBash(planId: string, runId: string): Promise<CronRun> {
    this.options.assertWritable();
    if (!this.options.bash) throw new RuntimeServiceError("Bash 运行不可用", 409);
    return this.options.bash.stop(planId, runId);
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
  preview(input: CronPlanCreate) {
    this.options.registry.require(input.action);
    this.options.assertTarget?.(input.action);
    const now = this.clock().toISOString();
    const timezone = this.timezone();
    return { ...this.schedule(input, now, timezone), timezone, now };
  }
  create(input: CronPlanCreate, allowGroup = false): CronPlan {
    this.options.assertWritable();
    const existing = this.options.store.cronPlans().find((item) => item.id === input.id);
    if (existing) {
      if (
        !existing.deletedAt &&
        existing.name === input.name &&
        existing.expression === input.expression &&
        existing.once?.localAt === input.localAt &&
        JSON.stringify(existing.action) === JSON.stringify(input.action)
      )
        return existing;
      throw new RuntimeServiceError("计划 ID 已存在且内容不同");
    }
    this.options.registry.require(input.action);
    this.options.assertTarget?.(input.action, !allowGroup);
    const now = this.clock().toISOString(),
      timezone = this.timezone();
    const plan: CronPlan = {
      id: input.id,
      name: input.name,
      action: input.action,
      ...this.schedule(input, now, timezone),
      revision: 1,
      enabled: true,
      createdAt: now,
      updatedAt: now,
      cursorTimezone: timezone,
    };
    this.options.write(() => this.options.store.createCronPlan(plan));
    return plan;
  }
  edit(id: string, input: CronPlanEdit, preserveAcceptedRuns = false): CronPlan {
    this.options.assertWritable();
    const plan = this.plan(id);
    if (!preserveAcceptedRuns) this.assertIdle(id);
    if (plan.revision !== input.expectedRevision) throw new RuntimeServiceError("计划已变化，请重新读取");
    if (plan.action.type !== "agent.message" && plan.action.type !== "bash")
      throw new RuntimeServiceError("该动作不支持此编辑入口", 400);
    const conversationId = plan.action.payload.conversationId;
    const action = input.bash
      ? { type: "bash", payload: { conversationId, ...input.bash } }
      : { type: "agent.message", payload: { conversationId, input: input.input } };
    this.options.registry.require(action);
    this.options.assertTarget?.(action);
    const now = this.clock().toISOString(),
      timezone = this.timezone();
    const { expression: previousExpression, once: previousOnce, ...previous } = plan;
    const unchanged = previousOnce?.localAt === input.localAt && previousExpression === input.expression;
    const cadence = previousOnce ? { once: previousOnce } : { expression: previousExpression! };
    const updated: CronPlan = {
      ...previous,
      ...(unchanged && (previousOnce || preserveAcceptedRuns)
        ? { ...cadence, nextDue: plan.nextDue, cursorTimezone: plan.cursorTimezone }
        : { ...this.schedule(input, now, timezone), cursorTimezone: timezone }),
      name: input.name,
      action,
      revision: plan.revision + 1,
      updatedAt: now,
    };
    this.options.write(() => this.options.store.saveCronPlan(updated));
    if (!preserveAcceptedRuns) this.onPlanChanged?.(id);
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
    this.onPlanChanged?.(id);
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
    if (enabled) this.options.assertTarget?.(plan.action);
    const updated: CronPlan = {
      ...plan,
      enabled,
      controlVersion: (plan.controlVersion ?? 0) + 1,
      pauseReason: enabled ? undefined : "user",
      updatedAt: now,
      nextDue: enabled && !plan.enabled && !plan.once ? nextOccurrence(plan.expression, now, timezone) : plan.nextDue,
      cursorTimezone: enabled && !plan.once ? timezone : plan.cursorTimezone,
    };
    this.options.write(() => this.options.store.saveCronPlan(updated));
    this.onPlanChanged?.(id);
    this.tick();
    return this.plan(id);
  }
  runNow(id: string, requestId: string, expectedRevision?: number): CronRun {
    this.options.assertWritable();
    const previous = this.options.store.cronManualRequest(requestId);
    if (previous) {
      if (previous.planId !== id) throw new RuntimeServiceError("触发请求 ID 已属于其他计划");
      return this.options.store.cronRun(previous.runId)!;
    }
    const plan = this.plan(id);
    if ((plan.action.type === "bash" || expectedRevision !== undefined) && expectedRevision !== plan.revision)
      throw new RuntimeServiceError("请核对当前 Bash 命令版本后确认运行", 409);
    this.options.assertTarget?.(plan.action);
    const pending = this.options.store.cronPending(id);
    if (pending && pending.planRevision !== plan.revision)
      throw new RuntimeServiceError("原版本运行仍在合并等待，请先核对。", 409);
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
    this.options.bash?.flushNotifications();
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
            const updated = {
              ...active,
              state: observation.state,
              error: observation.error,
              ...(observation.bash ? { bash: observation.bash } : {}),
              updatedAt: now,
            };
            const pauseOnFailure = observation.state === "failed" && plan.enabled;
            if (pauseOnFailure) plan = { ...plan, enabled: false, pauseReason: "failed", updatedAt: now };
            if (active.state !== updated.state || active.error !== updated.error)
              this.options.write(() => this.options.store.finishCronRun(updated, pauseOnFailure ? plan : undefined));
          } else if (
            active.state !== "unknown" &&
            ((observation.state === "deferred" &&
              (plan.enabled || active.shutdownDeferred || active.manualWhilePaused)) ||
              (observation.state === "absent" &&
                active.state === "dispatching" &&
                (plan.enabled || active.manualWhilePaused)))
          ) {
            // Only a proven never-started original identity may resume. Pausing
            // future triggers does not revoke an already admitted shutdown-deferred run.
            candidates.push({ run: active, pending: false, order: stableOrder });
          }
        }
        const prior = this.options.store.cronPending(plan.id);
        if (plan.enabled && (!prior || prior.planRevision === plan.revision)) {
          if (plan.once) {
            if (!plan.once.triggeredAt && Date.parse(plan.nextDue) <= Date.parse(now)) {
              plan = { ...plan, once: { ...plan.once, triggeredAt: now }, updatedAt: now };
              this.trigger(plan, "schedule", now);
            }
          } else {
            const advancement = advanceSchedule(plan.expression, plan.nextDue, now, plan.cursorTimezone);
            if (advancement.due) {
              const nextDue =
                timezone === plan.cursorTimezone ? advancement.nextDue : nextOccurrence(plan.expression, now, timezone);
              plan = { ...plan, nextDue, cursorTimezone: timezone, updatedAt: now };
              this.trigger(plan, "schedule", now);
            } else if (timezone !== plan.cursorTimezone) {
              const updated = {
                ...plan,
                nextDue: nextOccurrence(plan.expression, now, timezone),
                cursorTimezone: timezone,
                updatedAt: now,
              };
              this.options.write(() => this.options.store.saveCronPlan(updated));
            }
          }
        }
        if (this.options.store.cronActive(plan.id)) continue;
        const pending = this.options.store.cronPending(plan.id);
        if (pending && (plan.enabled || pending.manualWhilePaused))
          candidates.push({ run: pending, pending: true, order: stableOrder });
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
      ...(source === "manual" && !plan.enabled ? { manualWhilePaused: true } : {}),
      scheduledAt: source === "schedule" ? this.plan(plan.id).nextDue : now,
      coveredThrough: now,
      createdAt: now,
      updatedAt: now,
    };
    return this.options.write(() => this.options.store.triggerCron(plan, run, requestId));
  }
  private schedule(input: CronScheduleInput, now: string, timezone: string) {
    try {
      if (typeof input.localAt === "string" && input.expression === undefined)
        return { once: { localAt: input.localAt, timezone }, nextDue: onceOccurrence(input.localAt, timezone) };
      if (typeof input.expression === "string" && input.localAt === undefined)
        return { expression: input.expression, nextDue: nextOccurrence(input.expression, now, timezone) };
      throw new Error("请选择一种计划时间");
    } catch (error) {
      throw new RuntimeServiceError(error instanceof Error ? error.message : "无效的计划时间", 400);
    }
  }
  private plan(id: string): CronPlan {
    const plan = this.options.store.cronPlans().find((item) => item.id === id);
    if (!plan || plan.deletedAt) throw new RuntimeServiceError("计划不存在", 404);
    return plan;
  }
}

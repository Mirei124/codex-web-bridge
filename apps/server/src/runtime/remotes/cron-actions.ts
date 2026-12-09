import {
  cronLocalTimePattern,
  validCronBashInput,
  type CronBashRun,
  type CronBashAttempt,
  type CronScheduleInput,
  type RemoteAction,
  type CronPlan,
  type CronRun,
  type CronSnapshot,
  type CronManualReceipt,
} from "@cwb/runtime-core";
import { record, RemoteError } from "./types.js";
const invalid = (statusCode = 400): never => {
  throw new RemoteError("计划请求或回执格式无效。", statusCode);
};
function object(v: unknown, keys: string[]) {
  if (!record(v) || Object.keys(v).some((k) => !keys.includes(k))) return invalid();
  return v;
}
const id = (v: unknown): string => (typeof v === "string" && /^[-_A-Za-z0-9]{1,100}$/.test(v) ? v : invalid());
const text = (v: unknown, max = 1_000_000): string =>
  typeof v === "string" && v.trim().length > 0 && Buffer.byteLength(v, "utf8") <= max ? v : invalid();
const revision = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) >= 1 ? (v as number) : invalid());
const bool = (v: unknown): boolean => (typeof v === "boolean" ? v : invalid());
const date = (v: unknown): string =>
  typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v)) ? v : invalid();
const localAt = (value: unknown) =>
  typeof value === "string" && new RegExp(cronLocalTimePattern).test(value) ? value : invalid();
function schedule(value: Record<string, unknown>): CronScheduleInput {
  if (value.localAt === undefined) return { expression: text(value.expression, 800) };
  if (value.expression !== undefined) return invalid();
  return { localAt: localAt(value.localAt) };
}
function action(v: unknown, summary = false) {
  const a = object(v, ["type", "payload"]);
  if (a.type === "bash" && record(a.payload)) {
    const { conversationId, ...bash } = a.payload;
    if (summary && !Object.keys(bash).length) return { type: "bash", payload: { conversationId: id(conversationId) } };
    if (!validCronBashInput(bash)) return invalid();
    return { type: "bash", payload: { conversationId: id(conversationId), ...bash } };
  }
  if (a.type !== "agent.message") return invalid();
  const p = object(a.payload, ["conversationId", "input"]);
  return { type: "agent.message", payload: { conversationId: id(p.conversationId), input: text(p.input) } };
}
export const cronActions = new Set<RemoteAction>([
  "createCronPlan",
  "updateCronPlan",
  "setCronPlanEnabled",
  "runCronPlan",
  "stopCronBash",
  "cancelCronPending",
  "removeCronPlan",
]);
export function cronNativeAction(kind: RemoteAction, input: unknown, parameter?: string) {
  const target = kind === "createCronPlan" ? undefined : id(parameter);
  const path = `/cron/plans/${target}`;
  switch (kind) {
    case "createCronPlan": {
      const v = object(input, ["plan"]),
        p = object(v.plan, ["id", "name", "expression", "localAt", "action"]);
      return {
        path: "/cron/plans",
        target: id(p.id),
        body: { id: id(p.id), name: text(p.name, 800), ...schedule(p), action: action(p.action) },
      };
    }
    case "updateCronPlan": {
      const v = object(input, ["patch"]),
        p = object(v.patch, ["expectedRevision", "name", "expression", "localAt", "input", "bash"]);
      return {
        path: `${path}/edit`,
        target: target!,
        body: {
          expectedRevision: revision(p.expectedRevision),
          name: text(p.name, 800),
          ...schedule(p),
          ...(p.bash === undefined
            ? { input: text(p.input) }
            : p.input === undefined && validCronBashInput(p.bash)
              ? { bash: p.bash }
              : invalid()),
        },
      };
    }
    case "setCronPlanEnabled": {
      const v = object(input, ["enabled"]);
      return { path: `${path}/enabled`, target: target!, body: { enabled: bool(v.enabled) } };
    }
    case "runCronPlan": {
      const v = object(input, ["manualRequestId", "expectedRevision"]);
      return {
        path: `${path}/run`,
        target: target!,
        body: {
          requestId: id(v.manualRequestId),
          ...(v.expectedRevision === undefined ? {} : { expectedRevision: revision(v.expectedRevision) }),
        },
      };
    }
    case "stopCronBash":
    case "cancelCronPending": {
      const v = object(input, ["runId"]);
      return {
        path: `${path}/${kind === "stopCronBash" ? "stop-bash" : "cancel-pending"}`,
        target: target!,
        body: { runId: id(v.runId) },
      };
    }
    case "removeCronPlan":
      object(input, []);
      return { path, target: target!, body: undefined, method: "DELETE" as const };
    default:
      return invalid();
  }
}
function cronPlanReplyValue(value: unknown): CronPlan {
  const v = object(value, [
    "id",
    "name",
    "expression",
    "once",
    "action",
    "revision",
    "controlVersion",
    "enabled",
    "pauseReason",
    "createdAt",
    "updatedAt",
    "nextDue",
    "cursorTimezone",
    "deletedAt",
  ]);
  if (v.pauseReason !== undefined && !["user", "failed"].includes(v.pauseReason as string)) invalid();
  const cadence = (() => {
    if (v.once === undefined) return { expression: text(v.expression, 800) };
    if (v.expression !== undefined) return invalid();
    const once = object(v.once, ["localAt", "timezone", "triggeredAt", "runId"]);
    if ((once.triggeredAt === undefined) !== (once.runId === undefined)) return invalid();
    return {
      once: {
        localAt: localAt(once.localAt),
        timezone: text(once.timezone, 200),
        ...(once.triggeredAt === undefined ? {} : { triggeredAt: date(once.triggeredAt), runId: id(once.runId) }),
      },
    };
  })();
  return {
    id: id(v.id),
    name: text(v.name, 800),
    ...cadence,
    action: action(v.action),
    revision: revision(v.revision),
    ...(v.controlVersion === undefined ? {} : { controlVersion: revision(v.controlVersion) }),
    enabled: bool(v.enabled),
    createdAt: date(v.createdAt),
    updatedAt: date(v.updatedAt),
    nextDue: date(v.nextDue),
    cursorTimezone: text(v.cursorTimezone, 200),
    ...(v.pauseReason === undefined ? {} : { pauseReason: v.pauseReason as "user" | "failed" }),
    ...(v.deletedAt === undefined ? {} : { deletedAt: date(v.deletedAt) }),
  };
}
function bashReply(value: unknown): CronBashRun {
  const v = object(value, ["attempts", "notification"]);
  if (!Array.isArray(v.attempts) || v.attempts.length < 1 || v.attempts.length > 4) return invalid();
  const attempts = v.attempts.map((attempt): CronBashAttempt => {
    const a = object(attempt, ["startedAt", "endedAt", "state", "exitCode", "output", "truncated", "error"]);
    if (
      !["running", "completed", "failed", "timeout", "stopped", "unknown"].includes(a.state as string) ||
      (a.exitCode !== undefined && !Number.isInteger(a.exitCode)) ||
      (a.output !== undefined && (typeof a.output !== "string" || Buffer.byteLength(a.output) > 16003)) ||
      (a.truncated !== undefined && a.truncated !== true)
    )
      return invalid();
    return {
      startedAt: date(a.startedAt),
      state: a.state as CronBashAttempt["state"],
      ...(a.endedAt === undefined ? {} : { endedAt: date(a.endedAt) }),
      ...(a.exitCode === undefined ? {} : { exitCode: a.exitCode as number }),
      ...(a.output === undefined ? {} : { output: a.output as string }),
      ...(a.truncated === true ? { truncated: true } : {}),
      ...(a.error === undefined ? {} : { error: text(a.error, 16000) }),
    };
  });
  if (v.notification === undefined) return { attempts };
  const n = object(v.notification, ["executionId", "state", "shutdownDeferred", "error"]);
  if (
    (n.state !== "pending" && n.state !== "accepted" && n.state !== "skipped") ||
    (n.shutdownDeferred !== undefined && n.shutdownDeferred !== true)
  )
    return invalid();
  return {
    attempts,
    notification: {
      state: n.state,
      executionId: id(n.executionId),
      ...(n.shutdownDeferred === true ? { shutdownDeferred: true } : {}),
      ...(n.error === undefined ? {} : { error: text(n.error, 16000) }),
    },
  };
}
function cronRunReplyValue(value: unknown, summary = false): CronRun {
  const v = object(value, [
    "id",
    "planId",
    "planRevision",
    "action",
    "executionId",
    "state",
    "source",
    "scheduledAt",
    "coveredThrough",
    "createdAt",
    "updatedAt",
    "error",
    "shutdownDeferred",
    "manualWhilePaused",
    "bash",
  ]);
  if (
    !["pending", "dispatching", "active", "unknown", "completed", "failed", "cancelled"].includes(v.state as string) ||
    !["schedule", "manual"].includes(v.source as string) ||
    (v.manualWhilePaused !== undefined && v.manualWhilePaused !== true)
  )
    invalid();
  return {
    id: id(v.id),
    planId: id(v.planId),
    planRevision: revision(v.planRevision),
    action: action(v.action, summary),
    executionId: id(v.executionId),
    state: v.state as CronRun["state"],
    source: v.source as CronRun["source"],
    scheduledAt: date(v.scheduledAt),
    coveredThrough: date(v.coveredThrough),
    createdAt: date(v.createdAt),
    updatedAt: date(v.updatedAt),
    ...(v.error === undefined ? {} : { error: text(v.error, 16000) }),
    ...(v.shutdownDeferred === undefined ? {} : { shutdownDeferred: bool(v.shutdownDeferred) }),
    ...(v.manualWhilePaused === true ? { manualWhilePaused: true as const } : {}),
    ...(v.bash === undefined ? {} : { bash: bashReply(v.bash) }),
  };
}
function cronSnapshotReplyValue(value: unknown): CronSnapshot {
  const v = object(value, ["timezone", "ready", "error", "planErrors", "plans", "runs"]);
  if (!Array.isArray(v.plans) || !Array.isArray(v.runs) || v.plans.length > 10000 || v.runs.length > 100000) invalid();
  const plans = (v.plans as unknown[]).map(cronPlanReply),
    runs = (v.runs as unknown[]).map((run) => cronRunReply(run, true));
  if (new Set(plans.map((p) => p.id)).size !== plans.length || new Set(runs.map((r) => r.id)).size !== runs.length)
    invalid();
  const errors =
    v.planErrors === undefined
      ? undefined
      : object(
          v.planErrors,
          plans.map((p) => p.id),
        );
  return {
    timezone: text(v.timezone, 200),
    ready: bool(v.ready),
    plans,
    runs,
    ...(v.error === undefined ? {} : { error: text(v.error, 16000) }),
    ...(errors === undefined
      ? {}
      : { planErrors: Object.fromEntries(Object.entries(errors).map(([k, v]) => [id(k), text(v, 16000)])) }),
  };
}
function cronManualReceiptReplyValue(value: unknown, planId: string, requestId: string): CronManualReceipt {
  const v = object(value, ["state", "planId", "requestId", "run"]);
  if (v.planId !== planId || v.requestId !== requestId) invalid();
  if (v.state === "not_found" && v.run === undefined) return { state: "not_found", planId, requestId };
  if (v.state !== "found") invalid();
  const run = cronRunReply(v.run);
  if (run.planId !== planId) invalid();
  return { state: "found", planId, requestId, run };
}
function cronActionResultValue(
  kind: RemoteAction,
  target: string,
  value: unknown,
): CronPlan | CronRun | Record<string, boolean> {
  if (kind === "removeCronPlan" || kind === "cancelCronPending") {
    const key = kind === "removeCronPlan" ? "deleted" : "cancelled",
      v = object(value, [key]);
    if (v[key] !== true) invalid();
    return { [key]: true };
  }
  if (kind === "runCronPlan" || kind === "stopCronBash") {
    const run = cronRunReply(value);
    if (run.planId !== target) invalid();
    return run;
  }
  const plan = cronPlanReply(value);
  if (plan.id !== target) invalid();
  return plan;
}

function upstream<T>(read: () => T): T {
  try {
    return read();
  } catch {
    throw new RemoteError("远端计划回执格式无效，需要只读核对。", 502);
  }
}
export function cronPlanReply(...args: Parameters<typeof cronPlanReplyValue>): ReturnType<typeof cronPlanReplyValue> {
  return upstream(() => cronPlanReplyValue(...args));
}
export function cronRunReply(...args: Parameters<typeof cronRunReplyValue>): ReturnType<typeof cronRunReplyValue> {
  return upstream(() => cronRunReplyValue(...args));
}
export function cronSnapshotReply(
  ...args: Parameters<typeof cronSnapshotReplyValue>
): ReturnType<typeof cronSnapshotReplyValue> {
  return upstream(() => cronSnapshotReplyValue(...args));
}
export function cronManualReceiptReply(
  ...args: Parameters<typeof cronManualReceiptReplyValue>
): ReturnType<typeof cronManualReceiptReplyValue> {
  return upstream(() => cronManualReceiptReplyValue(...args));
}
export function cronActionResult(
  ...args: Parameters<typeof cronActionResultValue>
): ReturnType<typeof cronActionResultValue> {
  return upstream(() => cronActionResultValue(...args));
}

export function remoteCronReaders(
  read: <T>(
    hostId: string,
    instanceId: string,
    path: string,
    transform: (value: unknown) => T,
    method?: "POST",
    body?: unknown,
  ) => Promise<T>,
) {
  return {
    snapshot: (hostId: string, instanceId: string) => read(hostId, instanceId, "/cron/snapshot", cronSnapshotReply),
    freezeGroup: (hostId: string, instanceId: string, bindingId: string, coordinatorId: string, departed: boolean) =>
      read(
        hostId,
        instanceId,
        `/group-workers/bindings/${id(bindingId)}/freeze-cron?${new URLSearchParams({ coordinatorId: id(coordinatorId) })}`,
        (value) => {
          if (!record(value) || value.frozen !== true) throw new RemoteError("群计划冻结未确认。", 502);
          return true;
        },
        "POST",
        { departed },
      ),
    runDetails: (hostId: string, instanceId: string, runId: string) =>
      read(hostId, instanceId, `/cron/runs/${id(runId)}`, (value) =>
        upstream(() => {
          const run = cronRunReplyValue(value);
          if (run.id !== runId) invalid();
          return run;
        }),
      ),
    manualReceipt: (hostId: string, instanceId: string, planId: string, requestId: string) =>
      read(hostId, instanceId, `/cron/plans/${id(planId)}/manual-requests/${id(requestId)}`, (value) =>
        cronManualReceiptReply(value, planId, requestId),
      ),
  };
}

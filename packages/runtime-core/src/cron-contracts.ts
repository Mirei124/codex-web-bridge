/** Built-in server handlers own validation and dispatch for each registered action. */
export interface CronAction {
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
}
export interface CronBashInput {
  readonly command: string;
  readonly timeoutSeconds: number;
  readonly retries: number;
  readonly failure: "pause" | "continue";
  readonly notify: "none" | "failure" | "always";
}
export const cronBashDefaults: Omit<CronBashInput, "command"> = {
  timeoutSeconds: 1800,
  retries: 0,
  failure: "pause",
  notify: "none",
};
export function validCronBashInput(value: unknown): value is CronBashInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    Object.keys(v).length === 5 &&
    typeof v.command === "string" &&
    Boolean(v.command.trim()) &&
    v.command.length <= 32_000 &&
    !v.command.includes("\0") &&
    Number.isInteger(v.timeoutSeconds) &&
    Number(v.timeoutSeconds) >= 1 &&
    Number(v.timeoutSeconds) <= 86400 &&
    Number.isInteger(v.retries) &&
    Number(v.retries) >= 0 &&
    Number(v.retries) <= 3 &&
    (v.failure === "pause" || v.failure === "continue") &&
    (v.notify === "none" || v.notify === "failure" || v.notify === "always")
  );
}
export interface CronBashAttempt {
  readonly startedAt: string;
  readonly endedAt?: string;
  readonly state: "running" | "completed" | "failed" | "timeout" | "stopped" | "unknown";
  readonly exitCode?: number;
  readonly output?: string;
  readonly truncated?: true;
  readonly error?: string;
}
export interface CronBashRun {
  readonly attempts: readonly CronBashAttempt[];
  readonly notification?: {
    readonly executionId: string;
    readonly state: "pending" | "accepted";
    readonly shutdownDeferred?: true;
    readonly error?: string;
  };
}
type CronContentInput = { input: string; bash?: never } | { input?: never; bash: CronBashInput };
export const cronLocalTimePattern = "^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(?::[0-9]{2})?$";
export type CronScheduleInput = { expression: string; localAt?: never } | { expression?: never; localAt: string };
export interface CronOnceSchedule {
  readonly localAt: string;
  readonly timezone: string;
  readonly triggeredAt?: string;
  readonly runId?: string;
}
interface CronPlanData {
  readonly id: string;
  readonly name: string;
  readonly action: CronAction;
  readonly revision: number;
  readonly enabled: boolean;
  readonly pauseReason?: "user" | "failed";
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Absolute cursor computed using the execution device timezone. Not a user setting. */
  readonly nextDue: string;
  readonly cursorTimezone: string;
  readonly deletedAt?: string;
}
export type CronPlan = CronPlanData &
  (
    | { readonly expression: string; readonly once?: never }
    | { readonly expression?: never; readonly once: CronOnceSchedule }
  );
export type CronPlanCreate = CronScheduleInput & { id: string; name: string; action: CronAction };
export type CronPlanEdit = CronScheduleInput & CronContentInput & { expectedRevision: number; name: string };
export type CronConversationPlanInput = CronScheduleInput &
  CronContentInput & {
    id: string;
    name: string;
    conversationId: string;
  };
export type CronConversationPlanPatch = CronPlanEdit & { id: string };
export type CronRunState = "pending" | "dispatching" | "active" | "unknown" | "completed" | "failed" | "cancelled";
export interface CronRun {
  readonly id: string;
  readonly planId: string;
  readonly planRevision: number;
  readonly action: CronAction;
  /** Assigned before dispatch and retained through uncertain acknowledgements/restart. */
  readonly executionId: string;
  readonly state: CronRunState;
  readonly source: "schedule" | "manual";
  readonly scheduledAt: string;
  readonly coveredThrough: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly error?: string;
  /** Only a confirmed shutdown cancellation with attempts=0 may set this marker. */
  readonly shutdownDeferred?: boolean;
  readonly manualWhilePaused?: true;
  readonly bash?: CronBashRun;
}
export interface CronSnapshot {
  readonly timezone: string;
  readonly ready: boolean;
  readonly error?: string;
  readonly planErrors?: Readonly<Record<string, string>>;
  readonly plans: readonly CronPlan[];
  readonly runs: readonly CronRun[];
}

/** Pure observation of the durable original manual trigger; absence is not a negative receipt. */
export type CronManualReceipt =
  | { readonly state: "not_found"; readonly planId: string; readonly requestId: string }
  | { readonly state: "found"; readonly planId: string; readonly requestId: string; readonly run: CronRun };

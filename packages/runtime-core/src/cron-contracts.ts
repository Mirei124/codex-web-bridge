/** Built-in server handlers own validation and dispatch. No arbitrary code from clients. */
export interface CronAction {
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
}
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
export type CronPlanEdit = CronScheduleInput & { expectedRevision: number; name: string; input: string };
export type CronConversationPlanInput = CronScheduleInput & {
  id: string;
  name: string;
  conversationId: string;
  input: string;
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

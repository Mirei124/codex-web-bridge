/** Built-in server handlers own validation and dispatch. No arbitrary code from clients. */
export interface CronAction {
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
}
export interface CronPlan {
  readonly id: string;
  readonly name: string;
  readonly expression: string;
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

import type { CronAction, CronBashRun, CronRun } from "@cwb/runtime-core";
import { RuntimeServiceError } from "../service-errors.js";

export type CronActionObservation =
  | { readonly state: "absent" }
  | { readonly state: "deferred" }
  | {
      readonly state: "active" | "unknown" | "completed" | "failed" | "cancelled";
      readonly error?: string;
      readonly bash?: CronBashRun;
    };

/** Registration is server-owned, not a renderer/plugin escape hatch around authorization. */
export interface CronActionHandler {
  readonly type: string;
  /** Retry budget belongs to the execution owner, never multiplied by cron. */
  readonly retryOwner: "runtime" | "handler";
  validate(payload: Readonly<Record<string, unknown>>): void;
  inspect(run: CronRun): CronActionObservation;
  canDispatch(run: CronRun): boolean;
  dispatch(run: CronRun): void;
}
export class CronActionRegistry {
  private readonly handlers = new Map<string, CronActionHandler>();
  register(handler: CronActionHandler): void {
    if (this.handlers.has(handler.type)) throw new Error(`Cron handler already registered: ${handler.type}`);
    this.handlers.set(handler.type, handler);
  }
  require(action: CronAction): CronActionHandler {
    const handler = this.handlers.get(action.type);
    if (!handler) throw new RuntimeServiceError(`Unsupported cron action: ${action.type}`, 400);
    handler.validate(action.payload);
    return handler;
  }
}

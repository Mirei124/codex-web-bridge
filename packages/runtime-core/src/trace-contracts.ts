import { traceExitCode } from "./trace-tool-content.js";
import type { TraceContext } from "./trace-context.js";

/** Normalized adapter observations only; never raw RPC/SDK objects or image bodies. */
export interface NativeTraceObservation {
  readonly executionId: string;
  readonly attempt: number;
  readonly nativeThreadId: string;
  readonly nativeTurnId: string;
  readonly itemId: string;
  readonly eventId: string;
  readonly revision: number;
  readonly kind: "reasoning" | "tool";
  readonly state: "running" | "completed" | "failed" | "unknown";
  readonly toolKind?: "command" | "file-change" | "mcp" | "dynamic" | "web-search" | "image-view" | "tool";
  readonly name?: string;
  /** Full current visible text snapshots, not token deltas; absent fields retain their previous value. */
  readonly text?: string;
  readonly input?: string;
  readonly output?: string;
  readonly exitCode?: number;
  readonly timing?: TraceTiming;
}
export interface TraceTiming {
  readonly source: "engine" | "observed";
  readonly durationMs?: number;
  readonly startedAt?: string;
  readonly finishedAt?: string;
  /** Adapter receipt window, independent of any engine-reported duration. */
  readonly observedWindow?: { readonly startedAt: string; readonly finishedAt?: string };
}
export type TraceTextField = "name" | "text" | "input" | "output";
export interface RuntimeTraceItem extends Omit<NativeTraceObservation, "eventId"> {
  readonly conversationId: string;
  readonly agentId: string;
  readonly firstObservedAt: string;
  readonly observedAt: string;
  readonly truncatedFields: readonly TraceTextField[];
}
/** Text is paged separately; global SSE/snapshot never carries the full trace body. */
export interface RuntimeTraceUpdate {
  readonly type: "trace.updated";
  readonly conversationId: string;
  readonly executionId: string;
  readonly attempt: number;
  readonly itemId: string;
  readonly revision: number;
}
export interface RuntimeTraceLimit {
  readonly type: "trace.limited";
  readonly conversationId: string;
  readonly executionId: string;
  readonly attempt: number;
}
/** Existing journal order only. The journal has no wall-clock timestamp and no body is returned here. */
export type TraceActivity = { sequence: number; executionId: string; attempt?: number } & (
  | { kind: "input" | "reply" | "cancelled" }
  | { kind: "tool"; itemId: string }
  | { kind: "steering"; steeringId: string; state: "sending" | "accepted" | "rejected" | "unknown" }
  | {
      kind: "request";
      requestId: string | number;
      requestKind?: "approval" | "input";
      state: "pending" | "responding" | "submitted" | "resolved" | "unknown";
      decision?: "accept" | "decline" | "cancel";
      responseAccepted?: true;
      summary?: string;
    }
);
export interface TracePage {
  readonly conversationId: string;
  readonly executionId?: string;
  readonly items: readonly { sequence: number; item: RuntimeTraceItem }[];
  readonly activity?: readonly TraceActivity[];
  readonly after: number;
  readonly sequence: number;
  readonly snapshotSequence: number;
  readonly hasMore: boolean;
  readonly limited: boolean;
  readonly availability: "recorded" | "unavailable";
  readonly context?: TraceContext;
}
export interface TraceQuery {
  activity?: 1;
  contextAttempt?: number;
  executionId?: string;
  after?: number;
  limit?: number;
  through?: number;
}
export interface ConversationTraceQuery extends TraceQuery {
  conversationId: string;
}
export const traceIdentityText = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 200 &&
  !/[\u0000-\u001f\u007f]/.test(value) &&
  !/\p{Surrogate}/u.test(value);
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const date = (value: unknown) =>
  typeof value === "string" &&
  value.length <= 40 &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
export function isNativeTraceObservation(value: unknown): value is NativeTraceObservation {
  if (
    !object(value) ||
    Object.keys(value).some(
      (key) =>
        ![
          "executionId",
          "attempt",
          "nativeThreadId",
          "nativeTurnId",
          "itemId",
          "eventId",
          "revision",
          "kind",
          "state",
          "toolKind",
          "name",
          "text",
          "input",
          "output",
          "timing",
          "exitCode",
        ].includes(key),
    )
  )
    return false;
  if (
    ![value.executionId, value.nativeThreadId, value.nativeTurnId, value.itemId, value.eventId].every(
      traceIdentityText,
    ) ||
    !Number.isSafeInteger(value.attempt) ||
    (value.attempt as number) < 1 ||
    !Number.isSafeInteger(value.revision) ||
    (value.revision as number) < 1 ||
    (value.revision as number) > 1_000_000_000 ||
    !["reasoning", "tool"].includes(value.kind as string) ||
    !["running", "completed", "failed", "unknown"].includes(value.state as string)
  )
    return false;
  if (!["name", "text", "input", "output"].every((key) => value[key] === undefined || typeof value[key] === "string"))
    return false;
  if (
    value.kind === "reasoning" &&
    [value.name, value.input, value.output, value.toolKind].some((field) => field !== undefined)
  )
    return false;
  if (
    value.kind === "tool" &&
    (value.text !== undefined ||
      !["command", "file-change", "mcp", "dynamic", "web-search", "image-view", "tool"].includes(
        value.toolKind as string,
      ))
  )
    return false;
  if (
    value.kind === "tool" &&
    (value.input !== undefined || value.output !== undefined) &&
    value.toolKind === "image-view"
  )
    return false;
  if (
    value.exitCode !== undefined &&
    (value.kind !== "tool" ||
      value.toolKind !== "command" ||
      value.state === "running" ||
      !traceExitCode(value.exitCode))
  )
    return false;
  if (value.timing !== undefined) {
    const t = value.timing;
    if (
      !object(t) ||
      Object.keys(t).some(
        (key) => !["source", "durationMs", "startedAt", "finishedAt", "observedWindow"].includes(key),
      ) ||
      !["engine", "observed"].includes(t.source as string) ||
      (t.durationMs === undefined && t.startedAt === undefined && t.finishedAt === undefined)
    )
      return false;
    if (t.observedWindow !== undefined) {
      const window = t.observedWindow;
      if (
        !object(window) ||
        Object.keys(window).some((key) => !["startedAt", "finishedAt"].includes(key)) ||
        !date(window.startedAt) ||
        (window.finishedAt !== undefined &&
          (!date(window.finishedAt) ||
            Date.parse(window.finishedAt as string) < Date.parse(window.startedAt as string)))
      )
        return false;
    }
    if (
      t.durationMs !== undefined &&
      (typeof t.durationMs !== "number" ||
        !Number.isFinite(t.durationMs) ||
        t.durationMs < 0 ||
        t.durationMs > 7 * 24 * 60 * 60 * 1000)
    )
      return false;
    if ((t.startedAt !== undefined && !date(t.startedAt)) || (t.finishedAt !== undefined && !date(t.finishedAt)))
      return false;
    if (
      t.startedAt !== undefined &&
      t.finishedAt !== undefined &&
      Date.parse(t.finishedAt as string) < Date.parse(t.startedAt as string)
    )
      return false;
  }
  return true;
}

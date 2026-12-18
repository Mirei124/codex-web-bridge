import { isTraceContext } from "./trace-context.js";
import { isNativeTraceObservation, traceIdentityText, type TracePage, type TraceActivity } from "./trace-contracts.js";
import type { ConversationTraceQuery } from "./trace-contracts.js";
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const keys = (value: Record<string, unknown>, allowed: string[]) =>
  Object.keys(value).every((key) => allowed.includes(key));
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const date = (value: unknown) =>
  typeof value === "string" &&
  value.length <= 40 &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
export function isConversationTraceQuery(value: unknown): value is ConversationTraceQuery {
  return (
    record(value) &&
    keys(value, ["conversationId", "executionId", "after", "limit", "through", "contextAttempt", "activity"]) &&
    typeof value.conversationId === "string" &&
    /^[A-Za-z0-9_-]{1,100}$/.test(value.conversationId) &&
    (value.executionId === undefined ||
      (typeof value.executionId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value.executionId))) &&
    (value.contextAttempt === undefined ||
      (value.executionId !== undefined && integer(value.contextAttempt) && value.contextAttempt > 0)) &&
    (value.activity === undefined || (value.activity === 1 && value.contextAttempt === undefined)) &&
    ["after", "limit", "through"].every((key) => value[key] === undefined || integer(value[key])) &&
    (value.limit === undefined || ((value.limit as number) >= 1 && (value.limit as number) <= 100)) &&
    (value.through === undefined || (value.through as number) >= ((value.after as number | undefined) ?? 0))
  );
}
export function isTraceActivity(value: unknown): value is TraceActivity {
  if (
    !record(value) ||
    !integer(value.sequence) ||
    value.sequence === 0 ||
    !traceIdentityText(value.executionId) ||
    (value.attempt !== undefined && (!integer(value.attempt) || value.attempt === 0))
  )
    return false;
  const common = ["sequence", "executionId", "attempt", "kind"];
  switch (value.kind) {
    case "input":
    case "reply":
    case "cancelled":
      return keys(value, common);
    case "tool":
      return keys(value, [...common, "itemId"]) && traceIdentityText(value.itemId) && value.attempt !== undefined;
    case "steering":
      return (
        keys(value, [...common, "steeringId", "state"]) &&
        traceIdentityText(value.steeringId) &&
        value.attempt !== undefined &&
        ["sending", "accepted", "rejected", "unknown"].includes(value.state as string)
      );
    case "request":
      return (
        keys(value, [...common, "requestId", "requestKind", "state", "decision", "responseAccepted", "summary"]) &&
        (traceIdentityText(value.requestId) || Number.isSafeInteger(value.requestId)) &&
        (value.requestKind === undefined || ["approval", "input"].includes(value.requestKind as string)) &&
        ["pending", "responding", "submitted", "resolved", "unknown"].includes(value.state as string) &&
        (value.decision === undefined || ["accept", "decline", "cancel"].includes(value.decision as string)) &&
        (value.responseAccepted === undefined || value.responseAccepted === true) &&
        (value.summary === undefined ||
          (typeof value.summary === "string" && new TextEncoder().encode(value.summary).byteLength <= 4096))
      );
    default:
      return false;
  }
}
/** Strict public DTO validation shared by Node proxy and browser projections. */
export function isTracePage(value: unknown): value is TracePage {
  if (
    !record(value) ||
    !keys(value, [
      "conversationId",
      "executionId",
      "items",
      "activity",
      "after",
      "sequence",
      "snapshotSequence",
      "hasMore",
      "limited",
      "availability",
      "context",
    ]) ||
    !traceIdentityText(value.conversationId) ||
    (value.context !== undefined && (value.executionId === undefined || !isTraceContext(value.context))) ||
    (value.executionId !== undefined && !traceIdentityText(value.executionId)) ||
    !Array.isArray(value.items) ||
    value.items.length > 100 ||
    !integer(value.after) ||
    !integer(value.sequence) ||
    !integer(value.snapshotSequence) ||
    value.after > value.sequence ||
    value.sequence > value.snapshotSequence ||
    typeof value.hasMore !== "boolean" ||
    typeof value.limited !== "boolean" ||
    !["recorded", "unavailable"].includes(value.availability as string)
  )
    return false;
  let sequence = value.after,
    bytes = 0;
  const encoder = new TextEncoder();
  for (const row of value.items) {
    if (
      !record(row) ||
      !keys(row, ["sequence", "item"]) ||
      !integer(row.sequence) ||
      row.sequence <= sequence ||
      row.sequence > value.sequence ||
      !record(row.item)
    )
      return false;
    sequence = row.sequence;
    const item = row.item;
    if (
      !keys(item, [
        "conversationId",
        "agentId",
        "executionId",
        "attempt",
        "nativeThreadId",
        "nativeTurnId",
        "itemId",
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
        "firstObservedAt",
        "observedAt",
        "truncatedFields",
      ]) ||
      item.conversationId !== value.conversationId ||
      (value.executionId !== undefined && item.executionId !== value.executionId) ||
      !traceIdentityText(item.agentId) ||
      !date(item.firstObservedAt) ||
      !date(item.observedAt) ||
      !Array.isArray(item.truncatedFields) ||
      new Set(item.truncatedFields).size !== item.truncatedFields.length ||
      item.truncatedFields.some((field) => !["name", "text", "input", "output"].includes(field))
    )
      return false;
    const { conversationId, agentId, firstObservedAt, observedAt, truncatedFields, ...observation } = item;
    if (!isNativeTraceObservation({ ...observation, eventId: "public-dto" })) return false;
    for (const [field, limit] of [
      ["name", 200],
      ["text", 32768],
      ["input", 32768],
      ["output", 65536],
    ] as const) {
      if (typeof item[field] === "string" && encoder.encode(item[field]).byteLength > limit) return false;
    }
    bytes += encoder.encode(JSON.stringify(row)).byteLength;
    if (bytes > 2 * 1024 * 1024) return false;
  }
  let activitySequence = value.after;
  if (value.activity !== undefined) {
    if (!Array.isArray(value.activity) || value.activity.length > 512) return false;
    for (const event of value.activity) {
      if (
        !isTraceActivity(event) ||
        event.sequence <= activitySequence ||
        event.sequence > value.sequence ||
        (value.executionId !== undefined && event.executionId !== value.executionId)
      )
        return false;
      activitySequence = event.sequence;
    }
  }
  return value.hasMore
    ? value.activity !== undefined
      ? value.sequence > value.after && value.sequence >= Math.max(sequence, activitySequence)
      : Math.max(sequence, activitySequence) > value.after && value.sequence === Math.max(sequence, activitySequence)
    : value.sequence === value.snapshotSequence;
}

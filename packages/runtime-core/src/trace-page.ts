import { isTraceContext } from "./trace-context.js";
import { isNativeTraceObservation, traceIdentityText, type TracePage } from "./trace-contracts.js";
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
    keys(value, ["conversationId", "executionId", "after", "limit", "through", "contextAttempt"]) &&
    typeof value.conversationId === "string" &&
    /^[A-Za-z0-9_-]{1,100}$/.test(value.conversationId) &&
    (value.executionId === undefined ||
      (typeof value.executionId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value.executionId))) &&
    (value.contextAttempt === undefined ||
      (value.executionId !== undefined && integer(value.contextAttempt) && value.contextAttempt > 0)) &&
    ["after", "limit", "through"].every((key) => value[key] === undefined || integer(value[key])) &&
    (value.limit === undefined || ((value.limit as number) >= 1 && (value.limit as number) <= 100)) &&
    (value.through === undefined || (value.through as number) >= ((value.after as number | undefined) ?? 0))
  );
}
/** Strict public DTO validation shared by Node proxy and browser projections. */
export function isTracePage(value: unknown): value is TracePage {
  if (
    !record(value) ||
    !keys(value, [
      "conversationId",
      "executionId",
      "items",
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
      row.sequence > value.snapshotSequence ||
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
  return value.hasMore
    ? value.items.length > 0 && value.sequence === sequence
    : value.sequence === value.snapshotSequence;
}

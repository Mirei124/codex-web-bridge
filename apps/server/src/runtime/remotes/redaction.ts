import type { RemoteAction } from "@cwb/runtime-core";
import { record } from "./types.js";

/** Accept older Workers, whose public Conversation responses still include internal prompt material. */
export function withoutConversationPrompt<T extends object>(value: T): Omit<T, "promptSnapshot"> {
  const { promptSnapshot: _promptSnapshot, ...conversation } = value as T & { promptSnapshot?: unknown };
  return conversation;
}

export function projectRemoteConversationResult(action: RemoteAction, value: Record<string, unknown>) {
  switch (action) {
    case "startConversation":
      return record(value.conversation)
        ? { ...value, conversation: withoutConversationPrompt(value.conversation) }
        : value;
    case "createConversation":
    case "changeDirectory":
    case "renameConversation":
    case "moveConversationProject":
      return withoutConversationPrompt(value);
    default:
      return value;
  }
}
const textFields = new Set(["input", "output", "error", "text", "message", "description", "question", "label"]);
const previewControlFields = new Set([
  "id",
  "requestId",
  "executionId",
  "conversationId",
  "agentId",
  "instanceId",
  "nativeTurnId",
  "nativeThreadId",
  "name",
  "engine",
  "method",
  "type",
  "kind",
  "status",
  "state",
  "phase",
  "path",
  "cwd",
  "filePath",
  "file_path",
  "sourceRoot",
  "canonicalRoot",
  "availableDecisions",
  "decision",
]);
/** Preserve protocol and filesystem coordinates. Only display text/tool previews are filtered. */
export function redactRemotePayload(value: unknown, secrets: readonly string[], key = "", preview = false): unknown {
  if (typeof value === "string") {
    if (!textFields.has(key) && (!preview || previewControlFields.has(key))) return value;
    return secrets.reduce((text, secret) => (secret ? text.replaceAll(secret, "[已隐藏]") : text), value);
  }
  if (Array.isArray(value)) return value.map((item) => redactRemotePayload(item, secrets, key, preview));
  if (record(value))
    return Object.fromEntries(
      Object.entries(value).map(([field, item]) => [
        field,
        redactRemotePayload(item, secrets, field, preview || field === "params"),
      ]),
    );
  return value;
}

/** Verify raw identities first, then filter display text without rewriting IDs or paths. */
export function redactConversationPayload<T>(value: T, secrets: readonly string[]): T {
  const filtered = redactRemotePayload(value, secrets);
  const titles = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(titles);
    if (!record(item)) return item;
    return Object.fromEntries(
      Object.entries(item).map(([key, field]) => [
        key,
        key === "title" && typeof field === "string"
          ? secrets.reduce((text, secret) => (secret ? text.replaceAll(secret, "[已隐藏]") : text), field)
          : titles(field),
      ]),
    );
  };
  return titles(filtered) as T;
}

import { createHash } from "node:crypto";
import type { RemoteAction, RemoteResultRef } from "@cwb/runtime-core";
import { RemoteError, record, uuid } from "./types.js";
const id = (value: unknown): value is string => typeof value === "string" && /^[-_A-Za-z0-9]{1,100}$/.test(value);
function object(value: unknown, keys: string[]) {
  if (!record(value) || Object.keys(value).some((key) => !keys.includes(key)))
    throw new RemoteError("远端请求包含不支持的字段。", 400);
  return value;
}
function needId(value: unknown): string {
  if (!id(value)) throw new RemoteError("远端目标 ID 无效。", 400);
  return value;
}
export function requestHash(value: unknown): string {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : record(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, canonical(value[key])]),
          )
        : value;
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}
export interface NativeAction {
  path: string;
  body: Record<string, unknown> | undefined;
  target: string;
}
/** No incoming URL/method can influence this exhaustive native endpoint mapping. */
export function nativeAction(
  action: RemoteAction,
  input: unknown,
  parameter?: string,
  selectedPath?: (selectionId: string) => string,
): NativeAction {
  switch (action) {
    case "createAgent": {
      const outer = object(input, ["agent"]),
        value = object(outer.agent, ["id", "engine", "name"]);
      return { path: "/agents", body: value, target: needId(value.id) };
    }
    case "createEngineConfiguration": {
      const outer = object(input, ["configuration"]);
      if (
        !record(outer.configuration) ||
        !uuid(outer.configuration.id) ||
        !["codex", "claude"].includes(outer.configuration.engine as string)
      )
        throw new RemoteError("请明确选择引擎与配置 ID。", 400);
      const { engine, ...configuration } = outer.configuration;
      return { path: `/engine-configurations/${engine}`, body: configuration, target: configuration.id as string };
    }
    case "bindEngineConfiguration": {
      const value = object(input, ["configurationId"]);
      return {
        path: `/agents/${encodeURIComponent(needId(parameter))}/engine-configuration`,
        body: value,
        target: parameter!,
      };
    }
    case "createConversation": {
      const outer = object(input, ["conversation"]),
        value = object(outer.conversation, ["id", "agentId", "title", "selectionId"]);
      if (!uuid(value.selectionId)) throw new RemoteError("请先在此设备选择目录。", 400);
      const { selectionId, ...rest } = value;
      return {
        path: "/conversations",
        body: { ...rest, cwd: selectedPath ? selectedPath(selectionId) : undefined },
        target: needId(value.id),
      };
    }
    case "changeDirectory": {
      const value = object(input, ["selectionId"]);
      if (!uuid(value.selectionId)) throw new RemoteError("请先在此设备选择目录。", 400);
      return {
        path: `/conversations/${encodeURIComponent(needId(parameter))}/directory`,
        body: { cwd: selectedPath ? selectedPath(value.selectionId) : undefined },
        target: parameter!,
      };
    }
    case "sendMessage": {
      const outer = object(input, ["execution"]),
        value = object(outer.execution, ["id", "conversationId", "input"]);
      return { path: "/executions", body: value, target: needId(value.id) };
    }
    case "cancelExecution":
    case "reconcileExecution": {
      object(input, []);
      return {
        path: `/executions/${encodeURIComponent(needId(parameter))}/${action === "cancelExecution" ? "cancel" : "reconcile"}`,
        body: undefined,
        target: parameter!,
      };
    }
    case "steerMessage": {
      const outer = object(input, ["steering"]),
        value = object(outer.steering, ["id", "conversationId", "executionId", "attempt", "nativeTurnId", "input"]);
      return { path: "/steering", body: value, target: needId(value.id) };
    }
    case "respond": {
      const outer = object(input, ["response"]),
        value = object(outer.response, ["executionId", "requestId", "attempt", "nativeTurnId", "decision", "answers"]);
      return { path: "/requests/respond", body: value, target: needId(value.executionId) };
    }
    default:
      throw new RemoteError("不支持的远端动作。", 400);
  }
}
export function validNativeResult(action: RemoteAction, target: string, value: unknown): boolean {
  if (!record(value)) return false;
  if (action === "respond") return value.responded === true;
  if (action === "bindEngineConfiguration")
    return value.agentId === target && (value.configurationId === null || uuid(value.configurationId));
  if (value.id !== target) return false;
  if (action === "createAgent") return ["codex", "claude"].includes(value.engine as string);
  if (action === "createEngineConfiguration")
    return ["codex", "claude"].includes(value.engine as string) && Number.isSafeInteger(value.revision);
  if (action === "createConversation" || action === "changeDirectory")
    return id(value.agentId) && typeof value.cwd === "string";
  if (action === "steerMessage") return ["sending", "accepted", "rejected", "unknown"].includes(value.state as string);
  return (
    id(value.conversationId) &&
    ["queued", "running", "retrying", "completed", "failed", "cancelled", "paused", "unknown"].includes(
      value.status as string,
    )
  );
}
export function resultRef(value: Record<string, unknown>): RemoteResultRef {
  const reference: Record<string, unknown> = {};
  for (const key of ["id", "agentId", "conversationId", "configurationId"])
    if (id(value[key]) || (key === "configurationId" && value[key] === null)) reference[key] = value[key];
  if (Number.isSafeInteger(value.revision) && (value.revision as number) > 0) reference.revision = value.revision;
  for (const key of ["status", "state"])
    if (
      typeof value[key] === "string" &&
      [
        "queued",
        "running",
        "retrying",
        "completed",
        "failed",
        "cancelled",
        "unknown",
        "paused",
        "sending",
        "accepted",
        "rejected",
        "responding",
        "submitted",
        "resolved",
      ].includes(value[key])
    )
      reference[key] = value[key];
  if (typeof value.responded === "boolean") reference.responded = value.responded;
  return reference;
}

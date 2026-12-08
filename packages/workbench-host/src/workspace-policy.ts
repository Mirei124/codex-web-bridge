import type { WorkspaceDesktopBridge } from "@cwb/desktop-contracts";
import { executionId } from "./bridge-policy.js";
class InvalidWorkspaceInput extends Error {
  readonly statusCode = 400;
}
type Inputs = { [K in keyof WorkspaceDesktopBridge]: Parameters<WorkspaceDesktopBridge[K]>[0] };
const fields: Record<keyof Inputs, string[]> = {
  workspaceScope: [],
  workspaceEvents: ["after", "limit"],
  workspaceTree: ["path", "cursor"],
  workspaceSearchPaths: ["query"],
  workspaceFile: ["path"],
  workspaceGitStatus: ["gitScope"],
  workspaceGitHistory: ["offset", "gitScope"],
  workspaceGitCommit: ["commit", "gitScope"],
  workspaceGitDiff: ["path", "kind", "commit", "gitScope"],
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new InvalidWorkspaceInput("工作区请求包含不支持的字段。");
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length > max || value.includes("\0"))
    throw new InvalidWorkspaceInput("工作区字段无效。");
  return value;
}
function path(value: unknown, allowRoot: boolean): string {
  const result = text(value, 4096);
  if (
    (!result && !allowRoot) ||
    result.startsWith("/") ||
    /^[A-Za-z]:/.test(result) ||
    result.split("/").some((p) => p === ".." || p === "." || (!p && result !== ""))
  )
    throw new InvalidWorkspaceInput("工作区路径必须为目录内的相对路径。");
  return result;
}
export function workspaceInput<K extends keyof Inputs>(kind: K, value: unknown): Inputs[K] {
  const input = object(value, [
      "conversationId",
      "remote",
      ...(kind === "workspaceScope" ? [] : ["scopeId"]),
      ...fields[kind],
    ]),
    result: Record<string, unknown> = { conversationId: executionId(input.conversationId) };
  if (input.remote !== undefined) {
    const remote = object(input.remote, ["hostId", "instanceId"]);
    if (
      typeof remote.hostId !== "string" ||
      typeof remote.instanceId !== "string" ||
      !uuidPattern.test(remote.hostId) ||
      !uuidPattern.test(remote.instanceId)
    )
      throw new InvalidWorkspaceInput("工作区设备或实例无效。");
    result.remote = { hostId: remote.hostId, instanceId: remote.instanceId };
  }
  if (kind !== "workspaceScope") {
    if (typeof input.scopeId !== "string" || !/^[a-f0-9]{64}$/.test(input.scopeId))
      throw new InvalidWorkspaceInput("工作区作用域无效。");
    result.scopeId = input.scopeId;
  }
  if (kind === "workspaceEvents") {
    if (
      !Number.isSafeInteger(input.after) ||
      (input.after as number) < 0 ||
      (input.limit !== undefined &&
        (!Number.isSafeInteger(input.limit) || (input.limit as number) < 1 || (input.limit as number) > 500))
    )
      throw new InvalidWorkspaceInput("事件分页无效。");
    result.after = input.after;
    if (input.limit !== undefined) result.limit = input.limit;
  }
  if (kind === "workspaceSearchPaths") result.query = text(input.query, 256);
  if (kind === "workspaceTree" && input.path !== undefined) result.path = path(input.path, true);
  if (kind === "workspaceFile" || kind === "workspaceGitDiff") result.path = path(input.path, false);
  if (input.cursor !== undefined) result.cursor = text(input.cursor, 16000);
  if (kind === "workspaceGitHistory" && input.offset !== undefined) {
    if (!Number.isSafeInteger(input.offset) || (input.offset as number) < 0 || (input.offset as number) > 10000)
      throw new InvalidWorkspaceInput("历史分页无效。");
    result.offset = input.offset;
  }
  if (kind === "workspaceGitCommit" || input.commit !== undefined) {
    if (typeof input.commit !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(input.commit))
      throw new InvalidWorkspaceInput("提交必须是完整对象 ID。");
    result.commit = input.commit;
  }
  if (input.gitScope !== undefined) {
    if (input.gitScope !== "repository" && input.gitScope !== "conversation")
      throw new InvalidWorkspaceInput("Git 读取范围无效。");
    result.gitScope = input.gitScope;
  }
  if (kind === "workspaceGitDiff") {
    if (!["working", "staged", "commit"].includes(String(input.kind)) || (input.kind === "commit" && !input.commit))
      throw new InvalidWorkspaceInput("差异类型或提交无效。");
    result.kind = input.kind;
  }
  return result as unknown as Inputs[K];
}

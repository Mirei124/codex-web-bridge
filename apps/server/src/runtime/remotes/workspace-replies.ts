import { isAbsolute } from "node:path";
import { createHash } from "node:crypto";
import { workspaceImageMime } from "../workspaces/files.js";
import type {
  WorkspaceScope,
  WorkspaceEvents,
  WorkspaceTree,
  WorkspacePathSearch,
  WorkspaceFile,
  WorkspaceGitStatus,
  WorkspaceGitScope,
  WorkspaceGitHistory,
  WorkspaceGitCommit,
  WorkspaceGitDiff,
} from "@cwb/runtime-core";
import { record, RemoteError } from "./types.js";
export interface WorkspaceReplies {
  events: WorkspaceEvents;
  scope: WorkspaceScope;
  tree: WorkspaceTree;
  paths: WorkspacePathSearch;
  file: WorkspaceFile;
  status: WorkspaceGitStatus;
  history: WorkspaceGitHistory;
  commit: WorkspaceGitCommit;
  diff: WorkspaceGitDiff;
}
export interface WorkspaceQuery {
  after?: number;
  limit?: number;
  scopeId?: string;
  gitScope?: WorkspaceGitScope;
  path?: string;
  query?: string;
  cursor?: string;
  offset?: number;
  commit?: string;
  kind?: "working" | "staged" | "commit";
}
const string = (value: unknown, max = 4096): value is string => typeof value === "string" && value.length <= max;
const identifier = (value: unknown) => string(value, 200) && value.length > 0 && !/[\u0000-\u001f\u007f]/.test(value);
const oid = (value: unknown): value is string =>
  typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const change = (value: unknown) =>
  ["added", "modified", "deleted", "type-changed", "conflict", "unverified"].includes(String(value));
function scope(value: unknown, id: string, scopeId?: string): value is WorkspaceScope {
  return (
    record(value) &&
    value.conversationId === id &&
    string(value.cwd) &&
    string(value.root) &&
    hash(value.scopeId) &&
    (scopeId === undefined || value.scopeId === scopeId)
  );
}
const repositoryRoot = (value: unknown) =>
  value === undefined || (string(value) && isAbsolute(value) && !value.includes("\0"));
function commits(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length <= 30 &&
    value.every(
      (item) =>
        record(item) &&
        oid(item.id) &&
        Array.isArray(item.parents) &&
        item.parents.every(oid) &&
        string(item.author, 65536) &&
        Number.isSafeInteger(item.timestamp) &&
        string(item.subject, 1_048_576),
    )
  );
}
/** Validate remote replies before exposing them through the trusted desktop bridge. */
export function workspaceReply<K extends keyof WorkspaceReplies>(
  kind: K,
  value: unknown,
  id: string,
  query: WorkspaceQuery,
): WorkspaceReplies[K] {
  let valid = kind === "scope" ? scope(value, id) : record(value) && scope(value.scope, id, query.scopeId);
  if (valid && kind !== "scope" && record(value)) {
    switch (kind) {
      case "events":
        valid =
          Number.isSafeInteger(value.sequence) &&
          (value.sequence as number) >= (query.after ?? 0) &&
          typeof value.hasMore === "boolean" &&
          Array.isArray(value.events) &&
          value.events.length <= (query.limit ?? 200) &&
          value.events.every(
            (entry, index, all) =>
              record(entry) &&
              Number.isSafeInteger(entry.sequence) &&
              (entry.sequence as number) > (index === 0 ? (query.after ?? 0) : all[index - 1].sequence) &&
              (entry.sequence as number) <= (value.sequence as number) &&
              record(entry.event) &&
              entry.event.type === "tool.completed" &&
              entry.event.conversationId === id &&
              [entry.event.executionId, entry.event.nativeThreadId, entry.event.nativeTurnId, entry.event.toolId].every(
                (field) => identifier(field),
              ) &&
              Number.isSafeInteger(entry.event.attempt) &&
              (entry.event.attempt as number) > 0 &&
              ["command", "file-change", "mcp", "dynamic", "web-search", "image-view", "tool"].includes(
                String(entry.event.toolKind),
              ) &&
              ["completed", "failed", "unknown"].includes(String(entry.event.outcome)),
          );
        break;
      case "tree":
        valid =
          value.path === (query.path ?? "") &&
          (value.parent === null || string(value.parent)) &&
          Array.isArray(value.entries) &&
          value.entries.length <= 200 &&
          value.entries.every(
            (entry) =>
              record(entry) &&
              string(entry.name) &&
              string(entry.path) &&
              ["directory", "file", "symlink", "other"].includes(String(entry.kind)),
          ) &&
          (value.cursor === undefined || string(value.cursor, 16000));
        break;
      case "paths":
        valid =
          typeof value.partial === "boolean" &&
          Array.isArray(value.entries) &&
          value.entries.length <= 40 &&
          value.entries.every(
            (entry) =>
              record(entry) &&
              string(entry.path) &&
              entry.path.length > 0 &&
              !isAbsolute(entry.path) &&
              !entry.path.includes("\0") &&
              entry.path.split("/").every((part) => part && part !== "." && part !== "..") &&
              (entry.kind === "file" || entry.kind === "directory"),
          );
        break;
      case "file":
        valid =
          value.path === query.path &&
          Number.isSafeInteger(value.bytes) &&
          (value.bytes as number) >= 0 &&
          (value.bytes as number) <= 2_097_152 &&
          hash(value.hash) &&
          ((value.kind === "text" && (value.bytes as number) <= 1_048_576 && string(value.text, 1_048_576)) ||
            (value.kind === "image" &&
              ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(String(value.mimeType)) &&
              string(value.data, 2_796_204) &&
              /^[A-Za-z0-9+/]*={0,2}$/.test(value.data) &&
              Buffer.from(value.data, "base64").length === value.bytes &&
              workspaceImageMime(Buffer.from(value.data, "base64")) === value.mimeType));
        break;
      case "status":
        valid =
          typeof value.available === "boolean" &&
          value.comparison === "raw" &&
          repositoryRoot(value.repositoryRoot) &&
          typeof value.partial === "boolean" &&
          (value.head === undefined || oid(value.head)) &&
          (value.branch === undefined || string(value.branch)) &&
          Array.isArray(value.changes) &&
          value.changes.length <= 2000 &&
          value.changes.every(
            (entry) =>
              record(entry) &&
              string(entry.path) &&
              (entry.staged === undefined || change(entry.staged)) &&
              (entry.working === undefined || change(entry.working)) &&
              (entry.untracked === undefined ||
                (entry.untracked === true && entry.working === "added" && entry.staged === undefined)) &&
              (entry.warning === undefined || string(entry.warning)),
          ) &&
          Array.isArray(value.diagnostics) &&
          value.diagnostics.every((item) => string(item));
        break;
      case "history":
        valid =
          value.offset === (query.offset ?? 0) &&
          typeof value.hasMore === "boolean" &&
          repositoryRoot(value.repositoryRoot) &&
          commits(value.commits);
        break;
      case "commit":
        valid =
          value.commit === query.commit &&
          (value.firstParent === undefined || oid(value.firstParent)) &&
          Array.isArray(value.changes) &&
          value.changes.every((entry) => record(entry) && string(entry.path) && change(entry.kind));
        break;
      case "diff":
        valid =
          value.path === query.path &&
          value.kind === query.kind &&
          value.commit === query.commit &&
          typeof value.binary === "boolean" &&
          string(value.text, 1_048_576) &&
          (value.diagnostic === undefined || string(value.diagnostic));
        break;
    }
  }
  if (!valid) throw new RemoteError("远端工作区回执格式或会话作用域不一致。", 502);
  if (kind === "events") {
    const reply = value as unknown as WorkspaceEvents;
    return {
      scope: {
        conversationId: reply.scope.conversationId,
        cwd: reply.scope.cwd,
        root: reply.scope.root,
        scopeId: reply.scope.scopeId,
      },
      sequence: reply.sequence,
      hasMore: reply.hasMore,
      events: reply.events.map(({ sequence, event }) => ({
        sequence,
        event: {
          type: "tool.completed",
          conversationId: event.conversationId,
          executionId: event.executionId,
          attempt: event.attempt,
          nativeThreadId: event.nativeThreadId,
          nativeTurnId: event.nativeTurnId,
          toolId: event.toolId,
          toolKind: event.toolKind,
          outcome: event.outcome,
        },
      })),
    } as WorkspaceReplies[K];
  }
  if (kind === "file") {
    const v = value as unknown as WorkspaceFile;
    const bytes = v.kind === "text" ? Buffer.from(v.text, "utf8") : Buffer.from(v.data, "base64");
    if (bytes.length !== v.bytes || createHash("sha256").update(bytes).digest("hex") !== v.hash)
      throw new RemoteError("远端文件正文与校验值不一致。", 502);
    return {
      scope: { conversationId: v.scope.conversationId, cwd: v.scope.cwd, root: v.scope.root, scopeId: v.scope.scopeId },
      path: v.path,
      bytes: v.bytes,
      hash: v.hash,
      ...(v.kind === "text" ? { kind: "text", text: v.text } : { kind: "image", mimeType: v.mimeType, data: v.data }),
    } as unknown as WorkspaceReplies[K];
  }
  return value as WorkspaceReplies[K];
}
export const workspaceSuffixes = {
  scope: "",
  events: "/events",
  tree: "/tree",
  paths: "/paths",
  file: "/file",
  status: "/git",
  history: "/git/history",
  commit: "/git/commit",
  diff: "/git/diff",
} as const;

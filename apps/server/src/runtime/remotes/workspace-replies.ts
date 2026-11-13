import { workspaceImageMime } from "../workspaces/files.js";
import type {
  WorkspaceScope,
  WorkspaceTree,
  WorkspaceFile,
  WorkspaceGitStatus,
  WorkspaceGitHistory,
  WorkspaceGitCommit,
  WorkspaceGitDiff,
} from "@cwb/runtime-core";
import { record, RemoteError } from "./types.js";
export interface WorkspaceReplies {
  scope: WorkspaceScope;
  tree: WorkspaceTree;
  file: WorkspaceFile;
  status: WorkspaceGitStatus;
  history: WorkspaceGitHistory;
  commit: WorkspaceGitCommit;
  diff: WorkspaceGitDiff;
}
export interface WorkspaceQuery {
  scopeId?: string;
  path?: string;
  cursor?: string;
  offset?: number;
  commit?: string;
  kind?: "working" | "staged" | "commit";
}
const string = (value: unknown, max = 4096): value is string => typeof value === "string" && value.length <= max;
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
              (entry.warning === undefined || string(entry.warning)),
          ) &&
          Array.isArray(value.diagnostics) &&
          value.diagnostics.every((item) => string(item));
        break;
      case "history":
        valid = value.offset === (query.offset ?? 0) && typeof value.hasMore === "boolean" && commits(value.commits);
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
  return value as WorkspaceReplies[K];
}
export const workspaceSuffixes = {
  scope: "",
  tree: "/tree",
  file: "/file",
  status: "/git",
  history: "/git/history",
  commit: "/git/commit",
  diff: "/git/diff",
} as const;

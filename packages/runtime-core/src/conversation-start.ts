import type { WorkspacePathSearch } from "./workspace-contracts.js";
import type { Conversation } from "./contracts.js";
import type { StoredExecution } from "./service-contracts.js";
export const fixedConversationDirectoryMessage = "会话工作目录已固定，请使用「在其他目录新建会话」。";

export interface ConversationStartInput {
  id: string;
  conversationId: string;
  executionId: string;
  agentId?: string;
  projectId?: string;
  cwd?: string;
  preferencesRevision?: number;
  initialExecutionPreferences?: import("./execution-preferences.js").ExecutionPreferences;
  input: string;
  pathReferences?: FirstConversationPathReferences;
  images?: readonly Extract<import("./conversation-images.js").ConversationImage, { kind: "upload" }>[];
}
export interface ConversationStartRecord {
  request: Omit<ConversationStartInput, "input">;
  resolved: Pick<Conversation, "id" | "agentId" | "cwd" | "projectId" | "title" | "executionPreferences">;
}
export type ConversationStartReceipt =
  | { state: "not_found" }
  | {
      state: "accepted";
      intent: ConversationStartInput;
      resolved: ConversationStartRecord["resolved"];
      conversation: Conversation;
      execution: StoredExecution;
    };
export interface ConversationTitleInput {
  conversationId: string;
  expectedRevision: number;
  title: string;
}

export type FirstConversationDirectory = Pick<ConversationStartInput, "id" | "conversationId" | "executionId"> & {
  cwd: string;
};
export type FirstConversationPathSearch = FirstConversationDirectory & { query: string };
export interface FirstConversationPathReferences {
  scopeId: string;
  entries: import("./workspace-contracts.js").WorkspacePathSearch["entries"];
}
export function validFirstConversationPathSearch(value: unknown): value is FirstConversationPathSearch {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const input = value as FirstConversationPathSearch;
  return (
    Object.keys(input).length === 5 &&
    [input.id, input.conversationId, input.executionId].every(
      (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value),
    ) &&
    typeof input.cwd === "string" &&
    input.cwd.length > 0 &&
    input.cwd.length <= 4096 &&
    !/[\0\r\n]/.test(input.cwd) &&
    typeof input.query === "string" &&
    input.query.length <= 256 &&
    !input.query.includes("\0")
  );
}
export function validFirstConversationPathReferences(value: unknown): value is FirstConversationPathReferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const input = value as FirstConversationPathReferences;
  return (
    Object.keys(input).length === 2 &&
    typeof input.scopeId === "string" &&
    /^[a-f0-9]{64}$/.test(input.scopeId) &&
    Array.isArray(input.entries) &&
    input.entries.length > 0 &&
    input.entries.length <= 40 &&
    input.entries.every(
      (entry) =>
        entry &&
        typeof entry === "object" &&
        Object.keys(entry).length === 2 &&
        (entry.kind === "file" || entry.kind === "directory") &&
        typeof entry.path === "string" &&
        entry.path.length <= 4096 &&
        !entry.path.includes("\0") &&
        entry.path.split("/").every((part) => part && part !== "." && part !== ".." && part !== ".git"),
    ) &&
    new Set(input.entries.map(({ path }) => path)).size === input.entries.length
  );
}

export function messageWithReferences(
  text: string,
  references: readonly WorkspacePathSearch["entries"][number][] = [],
) {
  if (!references.length) return text;
  const rows = references.map(
    ({ path, kind }) => `- ${kind === "directory" ? "目录" : "文件"} ${JSON.stringify(path)}`,
  );
  return [text, ["路径引用（执行设备上的绝对路径，按 JSON 字符串表示）", ...rows].join("\n")]
    .filter(Boolean)
    .join("\n\n");
}

export function sameFirstConversationPathReferences(
  left: FirstConversationPathReferences | undefined,
  right: FirstConversationPathReferences | undefined,
) {
  if (!left || !right) return left === right;
  return (
    left.scopeId === right.scopeId &&
    left.entries.length === right.entries.length &&
    left.entries.every(
      (entry, index) => entry.path === right.entries[index]?.path && entry.kind === right.entries[index]?.kind,
    )
  );
}

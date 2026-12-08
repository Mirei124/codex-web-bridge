/** Read-only workspace views are bound to the conversation's actual working directory. */
export interface WorkspaceScope {
  conversationId: string;
  cwd: string;
  root: string;
  scopeId: string;
}
export interface WorkspaceTree {
  scope: WorkspaceScope;
  path: string;
  parent: string | null;
  entries: Array<{ name: string; path: string; kind: "directory" | "file" | "symlink" | "other" }>;
  cursor?: string;
}
export interface WorkspacePathSearch {
  scope: WorkspaceScope;
  entries: Array<{ path: string; kind: "directory" | "file" }>;
  partial: boolean;
}
export type WorkspaceFile = { scope: WorkspaceScope; path: string; bytes: number; hash: string } & (
  | { kind: "text"; text: string }
  | { kind: "image"; mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp"; data: string }
);
export type WorkspaceGitScope = "repository" | "conversation";
export type WorkspaceGitChangeKind = "added" | "modified" | "deleted" | "type-changed" | "conflict" | "unverified";
export interface WorkspaceGitChange {
  path: string;
  staged?: WorkspaceGitChangeKind;
  working?: WorkspaceGitChangeKind;
  untracked?: boolean;
  warning?: string;
}
export interface WorkspaceGitStatus {
  scope: WorkspaceScope;
  available: boolean;
  repositoryRoot?: string;
  branch?: string;
  head?: string;
  comparison: "raw";
  changes: WorkspaceGitChange[];
  partial: boolean;
  diagnostics: string[];
}
export interface WorkspaceGitCommitInfo {
  id: string;
  parents: string[];
  author: string;
  timestamp: number;
  subject: string;
}
export interface WorkspaceGitHistory {
  scope: WorkspaceScope;
  repositoryRoot?: string;
  commits: WorkspaceGitCommitInfo[];
  offset: number;
  hasMore: boolean;
}
export interface WorkspaceGitCommit {
  scope: WorkspaceScope;
  commit: string;
  firstParent?: string;
  changes: Array<{ path: string; kind: WorkspaceGitChangeKind }>;
}
export interface WorkspaceGitDiff {
  scope: WorkspaceScope;
  path: string;
  kind: "working" | "staged" | "commit";
  commit?: string;
  text: string;
  binary: boolean;
  diagnostic?: string;
}
export interface WorkspaceEvents {
  scope: WorkspaceScope;
  events: Array<{
    sequence: number;
    event: import("./native-contracts.js").NativeToolCompletion & { type: "tool.completed"; conversationId: string };
  }>;
  /** Advances over non-tool events without exposing their payloads. */
  sequence: number;
  hasMore: boolean;
}

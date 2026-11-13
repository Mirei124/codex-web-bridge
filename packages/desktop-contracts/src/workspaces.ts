import type {
  WorkspaceScope,
  WorkspaceTree,
  WorkspaceFile,
  WorkspaceGitStatus,
  WorkspaceGitHistory,
  WorkspaceGitCommit,
  WorkspaceGitDiff,
} from "@cwb/runtime-core";
import type { RemoteTarget } from "./remotes.js";
export interface WorkspaceTarget {
  conversationId: string;
  remote?: RemoteTarget;
}
export interface WorkspaceReadTarget extends WorkspaceTarget {
  scopeId: string;
}
export interface WorkspaceDesktopBridge {
  workspaceScope(input: WorkspaceTarget): Promise<WorkspaceScope>;
  workspaceTree(input: WorkspaceReadTarget & { path?: string; cursor?: string }): Promise<WorkspaceTree>;
  workspaceFile(input: WorkspaceReadTarget & { path: string }): Promise<WorkspaceFile>;
  workspaceGitStatus(input: WorkspaceReadTarget): Promise<WorkspaceGitStatus>;
  workspaceGitHistory(input: WorkspaceReadTarget & { offset?: number }): Promise<WorkspaceGitHistory>;
  workspaceGitCommit(input: WorkspaceReadTarget & { commit: string }): Promise<WorkspaceGitCommit>;
  workspaceGitDiff(
    input: WorkspaceReadTarget & { path: string; kind: WorkspaceGitDiff["kind"]; commit?: string },
  ): Promise<WorkspaceGitDiff>;
}

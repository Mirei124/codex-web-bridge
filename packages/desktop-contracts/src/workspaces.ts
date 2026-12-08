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
import type { RemoteTarget } from "./remotes.js";
export interface WorkspaceTarget {
  conversationId: string;
  remote?: RemoteTarget;
}
export interface WorkspaceReadTarget extends WorkspaceTarget {
  scopeId: string;
}
export type WorkspaceGitReadTarget = WorkspaceReadTarget & { gitScope?: WorkspaceGitScope };
export interface WorkspaceDesktopBridge {
  workspaceEvents(input: WorkspaceReadTarget & { after: number; limit?: number }): Promise<WorkspaceEvents>;
  workspaceScope(input: WorkspaceTarget): Promise<WorkspaceScope>;
  workspaceTree(input: WorkspaceReadTarget & { path?: string; cursor?: string }): Promise<WorkspaceTree>;
  workspaceSearchPaths(input: WorkspaceReadTarget & { query: string }): Promise<WorkspacePathSearch>;
  workspaceFile(input: WorkspaceReadTarget & { path: string }): Promise<WorkspaceFile>;
  workspaceGitStatus(input: WorkspaceGitReadTarget): Promise<WorkspaceGitStatus>;
  workspaceGitHistory(input: WorkspaceGitReadTarget & { offset?: number }): Promise<WorkspaceGitHistory>;
  workspaceGitCommit(input: WorkspaceGitReadTarget & { commit: string }): Promise<WorkspaceGitCommit>;
  workspaceGitDiff(
    input: WorkspaceGitReadTarget & { path: string; kind: WorkspaceGitDiff["kind"]; commit?: string },
  ): Promise<WorkspaceGitDiff>;
}

/** Persisted targets use stable IDs. Runtime generations and source grants never belong here. */
export const workspacePanelKinds = ["files", "git", "history", "activity"] as const;
export type WorkspacePanelKind = (typeof workspacePanelKinds)[number];
export interface StableWorkspaceTarget {
  /** "primary" for the primary Server, otherwise its persisted remote host ID. */
  deviceId: string;
  conversationId: string;
}
export interface WorkspacePanelIdentity {
  id: string;
  kind: WorkspacePanelKind;
  target: StableWorkspaceTarget;
}
export type PanelTargetState = "waiting" | "available" | "missing";
export function workspaceTargetKey(target: StableWorkspaceTarget): string {
  return JSON.stringify([target.deviceId, target.conversationId]);
}
export function workspacePanelKey(panel: Pick<WorkspacePanelIdentity, "kind" | "target">): string {
  return JSON.stringify([panel.kind, panel.target.deviceId, panel.target.conversationId]);
}

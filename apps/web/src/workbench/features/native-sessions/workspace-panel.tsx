import type { WorkspacePanelKind } from "../../layout/panel-identity";
import { useMemo, type ReactNode } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { NativeSessionCacheTarget, NativeWorkspaceRead, NativeWorkspaceValues } from "@cwb/runtime-core";
import type { NativeSessionsClient } from "../../native-sessions-client";
import type { WorkspaceReader } from "../workspace/client";
import { WorkspaceDock } from "../workspace/dock";
import { nativeOutput } from "./protocol";

export type NativeWorkspacePresentation = { bridge: DesktopBridge; dark: boolean };
function nativeReader(client: NativeSessionsClient, target: NativeSessionCacheTarget): WorkspaceReader {
  async function read<K extends NativeWorkspaceRead["kind"]>(
    input: Extract<NativeWorkspaceRead, { kind: K }>,
  ): Promise<NativeWorkspaceValues[K]> {
    const value = await nativeOutput(client, { ...target, read: input }, "workspaceRead");
    if (value.kind !== input.kind) throw Error("原生工作区返回了不同的结果。");
    return value.result as NativeWorkspaceValues[K];
  }
  return {
    workspaceScope: () => read({ kind: "scope" }),
    workspaceTree: ({ scopeId, path, cursor }) => read({ kind: "tree", scopeId, path, cursor }),
    workspaceFile: ({ scopeId, path }) => read({ kind: "file", scopeId, path }),
    workspaceGitStatus: ({ scopeId }) => read({ kind: "status", scopeId, gitScope: "conversation" }),
    workspaceGitHistory: ({ scopeId, offset }) => read({ kind: "history", scopeId, offset, gitScope: "conversation" }),
    workspaceGitCommit: ({ scopeId, commit }) => read({ kind: "commit", scopeId, commit, gitScope: "conversation" }),
    workspaceGitDiff: ({ scopeId, path, kind, commit }) =>
      read({ kind: "diff", scopeId, path, change: kind, commit, gitScope: "conversation" }),
  };
}

export function NativeWorkspacePanel({
  client,
  target,
  presentation,
  cwd,
  ready,
  activity,
  requestedTab,
  onTabSelected,
  id,
  controlId,
  onClose,
}: {
  client: NativeSessionsClient;
  target: NativeSessionCacheTarget;
  presentation: NativeWorkspacePresentation;
  cwd: string;
  ready: boolean;
  activity: ReactNode;
  requestedTab: WorkspacePanelKind;
  onTabSelected(kind: WorkspacePanelKind): void;
  id: string;
  controlId: string;
  onClose(): void;
}) {
  const generation = JSON.stringify([client.identity(), client.localScope(target).key]);
  const reader = useMemo(() => nativeReader(client, target), [client, generation]);
  return (
    <WorkspaceDock
      bridge={presentation.bridge}
      reader={reader}
      target={{ conversationId: target.associationId }}
      generation={generation}
      cwd={cwd}
      sequence={0}
      ready={ready}
      dark={presentation.dark}
      activity={activity}
      fixedGitScope="conversation"
      requestedTab={requestedTab}
      onTabSelected={onTabSelected}
      pendingCount={0}
      id={id}
      controlId={controlId}
      onClose={onClose}
    />
  );
}

import { useWorkbenchClients } from "./clients-context";
import { useState, type ReactNode } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { WorkbenchShell } from "./use-workbench-shell";
import { primaryDock } from "./layout/primary-dock";
import { ConversationDockView } from "./layout/conversation-dock-view";
import { PrimaryConversationPane } from "./conversation-route";
import { pendingConversationIds } from "./navigation/conversation-status";
import type { WorkbenchSurface } from "./layout/conversation-dock";
import { PrimaryWorkspacePane } from "./features/workspace/primary-dock-pane";
type PrimaryDockProps = {
  shell: WorkbenchShell;
  bridge: DesktopBridge;
  renderSurface?(
    surface: WorkbenchSurface,
    active: boolean,
    detached: boolean,
    rename: (title: string, entity?: string) => void,
    tabId: string,
  ): ReactNode;
};
export function PrimaryDock(props: PrimaryDockProps) {
  const instanceId = props.shell.desktop.instanceId;
  return instanceId ? <PrimaryDockSession key={instanceId} {...props} instanceId={instanceId} /> : null;
}
function PrimaryDockSession({ shell, bridge, instanceId, renderSurface }: PrimaryDockProps & { instanceId: string }) {
  const { quickClient } = useWorkbenchClients();
  const [dock] = useState(() => primaryDock(bridge, instanceId));
  const route = shell.route;
  const group =
    route.kind === "groups" ? shell.groupsState.groups.find((item) => item.id === route.groupId) : undefined;
  const surface: WorkbenchSurface | undefined = !renderSurface
    ? undefined
    : route.kind === "groups"
      ? { kind: "groups", entity: route.groupId, title: group?.name ?? "群聊" }
      : route.kind === "knowledge"
        ? {
            kind: "knowledge",
            entity: "documentId" in route ? route.documentId : undefined,
            title: "documentId" in route ? (route.documentId?.split("/").at(-1) ?? "知识库") : "知识库",
          }
        : route.kind === "project"
          ? { kind: "project", entity: route.projectId, title: shell.project?.name ?? "项目" }
          : route.kind === "browser"
            ? { kind: "browser", title: "浏览器" }
            : undefined;
  return (
    <ConversationDockView
      dock={dock}
      layoutOwner={shell.desktop.layoutOwner ? JSON.stringify(["primary", shell.desktop.layoutOwner]) : undefined}
      restoreReady={shell.ready && !!shell.snapshot}
      visible={
        shell.mode === "conversation" ||
        (!!surface && (surface.kind !== "browser" || shell.desktop.browserControl !== "native"))
      }
      requestedSurface={surface}
      onSelectSurface={(next) => {
        if (next.kind === "groups") void shell.navigate({ kind: "groups", groupId: next.entity });
        else if (next.kind === "knowledge") void shell.navigate({ kind: "knowledge", documentId: next.entity });
        else if (next.kind === "project" && next.entity)
          void shell.navigate({ kind: "project", projectId: next.entity });
        else void shell.navigate({ kind: "browser" });
      }}
      renderSurface={renderSurface}
      dark={shell.dark}
      conversations={shell.desktop.instanceId === instanceId ? (shell.snapshot?.conversations ?? []) : []}
      navigationToken={shell.route}
      requestedConversationId={shell.route.kind === "conversation" ? shell.route.conversationId : undefined}
      selectedConversationId={shell.conversation?.id}
      pendingConversationIds={pendingConversationIds(
        shell.snapshot?.pending ?? [],
        shell.snapshot?.executions ?? [],
        shell.snapshot?.browserTakeoverRequests,
      )}
      onEmpty={() => shell.navigate({ kind: "welcome" })}
      onSelect={(conversationId) => shell.navigate({ kind: "conversation", conversationId })}
      draftCount={{
        total: () => quickClient.sourceDraftCount(instanceId),
        has: (id) => quickClient.hasSourceDraft(instanceId, id),
        subscribe: quickClient.subscribe,
      }}
      onCloseConversation={(conversationId, detached) => {
        if (detached || shell.desktop.status === "failed") quickClient.clearSourceMessage(instanceId, conversationId);
      }}
      renderPanel={(panel, active, controls, open) =>
        panel.kind === "conversation" ? (
          <PrimaryConversationPane
            shell={shell}
            bridge={bridge}
            instanceId={instanceId}
            conversationId={panel.conversationId}
            active={active}
            workspaceControl={controls}
          />
        ) : (
          <PrimaryWorkspacePane shell={shell} bridge={bridge} instanceId={instanceId} panel={panel} open={open} />
        )
      }
    />
  );
}

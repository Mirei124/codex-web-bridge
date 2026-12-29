import { nativeConversationKey } from "./features/native-sessions/dock-navigation";
import type { WorkbenchRoute } from "./navigation/routes";
import { useWorkbenchClients } from "./clients-context";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { WorkbenchShell } from "./use-workbench-shell";
import { primaryDock } from "./layout/primary-dock";
import { ConversationDockView } from "./layout/conversation-dock-view";
import { PrimaryConversationPane } from "./conversation-route";
import { pendingConversationIds } from "./navigation/conversation-status";
import { singletonSurfaceTitles, type WorkbenchSurface } from "./layout/conversation-dock";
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
    close: () => void,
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
  const singleton = shell.mode === "agent-configuration" ? "agent-settings" : shell.mode;
  const singletonKind = Object.hasOwn(singletonSurfaceTitles, singleton)
    ? (singleton as keyof typeof singletonSurfaceTitles)
    : undefined;
  const surface: WorkbenchSurface | undefined = !renderSurface
    ? undefined
    : route.kind === "native-conversation"
      ? { kind: "native-conversation", entity: nativeConversationKey(route), nativeRoute: route, title: "原生会话" }
      : singletonKind
        ? { kind: singletonKind, title: singletonSurfaceTitles[singletonKind] }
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
                ? { kind: "browser", title: "浏览器", native: shell.desktop.browserControl === "native" }
                : undefined;
  const surfaceRoutes = useRef(new Map<WorkbenchSurface["kind"], WorkbenchRoute>());
  useEffect(() => {
    if (surface && (singletonKind || surface.kind === "browser")) surfaceRoutes.current.set(surface.kind, route);
  }, [route, singletonKind, surface?.kind]);
  return (
    <ConversationDockView
      dock={dock}
      layoutOwner={shell.desktop.layoutOwner ? JSON.stringify(["primary", shell.desktop.layoutOwner]) : undefined}
      restoreReady={shell.ready && !!shell.snapshot}
      visible={shell.mode === "conversation" || !!surface}
      requestedSurface={surface}
      onBeforeCloseSurface={(current) =>
        (current.kind !== "agent-settings" && current.kind !== "devices") ||
        shell.agentDetailLeave.current?.() !== false
      }
      onSelectSurface={(next, alreadyAllowed) => {
        if (next.kind === "native-conversation")
          return next.nativeRoute && shell.navigate(next.nativeRoute, alreadyAllowed);
        const retained = surfaceRoutes.current.get(next.kind);
        if (retained) return shell.navigate(retained, alreadyAllowed);
        if (next.kind === "groups") return shell.navigate({ kind: "groups", groupId: next.entity }, alreadyAllowed);
        if (next.kind === "knowledge")
          return shell.navigate({ kind: "knowledge", documentId: next.entity }, alreadyAllowed);
        if (next.kind === "project") {
          if (next.entity) return shell.navigate({ kind: "project", projectId: next.entity }, alreadyAllowed);
        } else return shell.navigate({ kind: next.kind }, alreadyAllowed);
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
      onEmpty={(alreadyAllowed) => shell.navigate({ kind: "welcome" }, alreadyAllowed)}
      onSelect={(conversationId, alreadyAllowed) =>
        shell.navigate({ kind: "conversation", conversationId }, alreadyAllowed)
      }
      draftCount={{
        total: () => quickClient.sourceDraftCount(instanceId),
        has: (id) => quickClient.hasSourceDraft(instanceId, id),
        subscribe: quickClient.subscribe,
      }}
      onCloseConversation={(conversationId, detached) => {
        if (detached || shell.desktop.status === "failed") quickClient.clearSourceMessage(instanceId, conversationId);
      }}
      renderPanel={(panel, active, open) =>
        panel.kind === "conversation" ? (
          <PrimaryConversationPane
            shell={shell}
            bridge={bridge}
            instanceId={instanceId}
            conversationId={panel.conversationId}
            active={active}
          />
        ) : (
          <PrimaryWorkspacePane shell={shell} bridge={bridge} instanceId={instanceId} panel={panel} open={open} />
        )
      }
    />
  );
}

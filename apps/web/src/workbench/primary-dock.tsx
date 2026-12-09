import { useWorkbenchClients } from "./clients-context";
import { useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { WorkbenchShell } from "./use-workbench-shell";
import { primaryDock } from "./layout/primary-dock";
import { ConversationDockView } from "./layout/conversation-dock-view";
import { PrimaryConversationPane } from "./conversation-route";
import { PrimaryWorkspacePane } from "./features/workspace/primary-dock-pane";
export function PrimaryDock({ shell, bridge }: { shell: WorkbenchShell; bridge: DesktopBridge }) {
  const instanceId = shell.desktop.instanceId;
  return instanceId ? (
    <PrimaryDockSession key={instanceId} shell={shell} bridge={bridge} instanceId={instanceId} />
  ) : null;
}
function PrimaryDockSession({
  shell,
  bridge,
  instanceId,
}: {
  shell: WorkbenchShell;
  bridge: DesktopBridge;
  instanceId: string;
}) {
  const { quickClient } = useWorkbenchClients();
  const [dock] = useState(() => primaryDock(bridge, instanceId));
  return (
    <ConversationDockView
      dock={dock}
      layoutOwner={shell.desktop.layoutOwner ? JSON.stringify(["primary", shell.desktop.layoutOwner]) : undefined}
      restoreReady={shell.ready && !!shell.snapshot}
      visible={shell.mode === "conversation"}
      dark={shell.dark}
      conversations={shell.desktop.instanceId === instanceId ? (shell.snapshot?.conversations ?? []) : []}
      navigationToken={shell.route}
      requestedConversationId={shell.route.kind === "conversation" ? shell.route.conversationId : undefined}
      selectedConversationId={shell.conversation?.id}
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

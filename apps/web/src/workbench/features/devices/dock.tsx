import { useState } from "react";
import { conversationDock } from "../../layout/conversation-dock";
import { ConversationDockView } from "../../layout/conversation-dock-view";
import { remoteSourceKey } from "./source-scope";
import { RemoteConversationPane } from "./conversation-pane";
import { RemoteWorkspacePane } from "./workspace-pane";
import { remotePaneAvailability, type RemotePaneSource } from "./pane-source";
export function RemoteConversationDock({
  source,
  visible,
  dark,
  navigationToken,
  selectedConversationId,
  onSelect,
}: {
  source: RemotePaneSource;
  visible: boolean;
  dark: boolean;
  navigationToken: unknown;
  selectedConversationId?: string;
  onSelect(conversationId: string): void;
}) {
  const [dock] = useState(() =>
    conversationDock(source.client, JSON.stringify(["remote", remoteSourceKey(source.origin)])),
  );
  const { primaryInstanceId, hostId, instanceId } = source.origin;
  const host = source.client.getSnapshot().hosts.find((registration) => registration.id === hostId);
  const deviceIdentity =
    host?.kind === "direct" ? (source.workspace.snapshot.dataId ?? instanceId) : host?.hostKeySha256;
  const { quick, draftInstanceId } = source.client.quickAdapter({ hostId, instanceId }, undefined, primaryInstanceId);
  return (
    <div
      className="remote-dock-region flex min-h-[var(--remote-dock-min-height)] min-w-0 w-full flex-[1_0_var(--remote-dock-min-height)] hidden:hidden"
      hidden={!visible}
    >
      <ConversationDockView
        dock={dock}
        layoutOwner={
          source.client.sources.layoutOwner && deviceIdentity
            ? JSON.stringify(["worker", source.client.sources.layoutOwner, hostId, deviceIdentity])
            : undefined
        }
        restoreReady={remotePaneAvailability(source).ready}
        visible={visible}
        dark={dark}
        sourceLabel={source.label}
        conversations={source.workspace.snapshot.conversations}
        navigationToken={navigationToken}
        requestedConversationId={selectedConversationId}
        selectedConversationId={selectedConversationId}
        onSelect={onSelect}
        draftCount={{
          total: () => quick.sourceDraftCount(draftInstanceId),
          has: (id) => quick.hasSourceDraft(draftInstanceId, id),
          subscribe: quick.subscribe,
        }}
        onCloseConversation={(conversationId, detached) => {
          if (!detached && remotePaneAvailability(source).ready) return;
          quick.clearSourceMessage(draftInstanceId, conversationId);
        }}
        renderPanel={(panel, active, open) =>
          panel.kind === "conversation" ? (
            <RemoteConversationPane source={source} conversationId={panel.conversationId} active={active} />
          ) : (
            <RemoteWorkspacePane source={source} panel={panel} active={active} open={open} />
          )
        }
      />
    </div>
  );
}

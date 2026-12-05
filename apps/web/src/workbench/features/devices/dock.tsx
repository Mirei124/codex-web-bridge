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
  return (
    <div className="remote-dock-region" hidden={!visible}>
      <ConversationDockView
        dock={dock}
        visible={visible}
        dark={dark}
        sourceLabel={source.label}
        conversations={source.workspace.snapshot.conversations}
        navigationToken={navigationToken}
        requestedConversationId={selectedConversationId}
        selectedConversationId={selectedConversationId}
        onSelect={onSelect}
        onCloseConversation={(conversationId) => {
          if (remotePaneAvailability(source).ready) return;
          const { primaryInstanceId, hostId, instanceId } = source.origin;
          const { quick, draftInstanceId } = source.client.quickAdapter(
            { hostId, instanceId },
            undefined,
            primaryInstanceId,
          );
          quick.setSourceMessage(draftInstanceId, conversationId, "");
        }}
        renderPanel={(panel, active, controls, open) =>
          panel.kind === "conversation" ? (
            <RemoteConversationPane
              source={source}
              conversationId={panel.conversationId}
              active={active}
              controls={controls}
            />
          ) : (
            <RemoteWorkspacePane source={source} panel={panel} active={active} open={open} />
          )
        }
      />
    </div>
  );
}

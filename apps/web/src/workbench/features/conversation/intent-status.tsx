import { RemoteActionStatus } from "./remote-action-status";
import { useSyncExternalStore } from "react";
import { Button } from "../../components/ui/button";
import type { ConversationPaneClient } from "./pane-client";
import { useWorkbenchClients } from "../../clients-context";
import {
  Confirmation,
  ConfirmationActions,
  ConfirmationText,
  ConfirmationDisclosure,
  ConfirmationSummary,
  StatusPreview,
} from "../../components/ui/confirmation";
export function ConversationIntentStatus({
  client,
  archive = false,
}: {
  client: ConversationPaneClient;
  archive?: boolean;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const pending = state.pending;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {pending && (
        <Confirmation
          aria-label={`${archive ? "消息提交记录" : "会话"} · 原消息待核对 · ${client.origin.label} · ${client.origin.instanceId} · ${client.conversationId}`}
        >
          <ConfirmationText role="status">
            {pending.kind === "send" ? "发送" : "追加"}原请求{state.busy ? "处理中" : "结果待核对"}；不会自动重发。
          </ConfirmationText>
          <ConfirmationText>
            来源：{client.origin.label} · {client.origin.instanceId} · 会话 {client.conversationId}
            {client.origin.kind === "remote" && ` · 所属主 Server ${client.origin.primaryInstanceId ?? "未读取"}`}
          </ConfirmationText>
          <StatusPreview>{pending.request.input}</StatusPreview>
          {state.error && <ConfirmationText role="alert">{state.error}</ConfirmationText>}
          <ConfirmationActions>
            <Button
              type="button"
              size="sm"

              variant="outline"
              disabled={!state.connected || state.busy}
              onClick={() => {
                void client.check();
              }}
            >
              只读核对原{pending.kind === "send" ? "发送" : "追加"}
            </Button>
            <Button
              type="button"
              size="sm"

              variant="ghost"
              disabled={state.busy}
              onClick={() => client.continueWithoutReplay()}
            >
              不再重发此条，继续
            </Button>
          </ConfirmationActions>
        </Confirmation>
      )}
      {state.released.length > 0 && (
        <ConfirmationDisclosure>
          <ConfirmationSummary>已人工解除的未确认消息 · {state.released.length}</ConfirmationSummary>
          {state.released.map((intent) => (
            <Confirmation key={intent.request.id}>
              <ConfirmationText>
                {intent.kind === "send" ? "发送" : "追加"} · {client.origin.label} · {client.origin.instanceId} ·{" "}
                {client.conversationId}
                {client.origin.kind === "remote" && ` · 所属主 Server ${client.origin.primaryInstanceId ?? "未读取"}`}
              </ConfirmationText>
              <ConfirmationText>原请求 {intent.request.id} 已人工解除UI等待，原执行结果仍未知。</ConfirmationText>
              <StatusPreview>{intent.request.input}</StatusPreview>
            </Confirmation>
          ))}
        </ConfirmationDisclosure>
      )}
    </div>
  );
}
/** Lives in the protected navigation area; no body portal may cross native browser bounds. */
export function ConversationIntentArchives() {
  const { conversationPanes, remoteConversationPanes } = useWorkbenchClients();
  useSyncExternalStore(conversationPanes.subscribe, conversationPanes.getSnapshot);
  useSyncExternalStore(remoteConversationPanes.subscribe, remoteConversationPanes.getSnapshot);
  const clients = [...conversationPanes.all(), ...remoteConversationPanes.all()].filter(
    (client) => client.getState().pending || client.getState().released.length,
  );
  const actions = useSyncExternalStore(
    remoteConversationPanes.actions.subscribe,
    remoteConversationPanes.actions.getSnapshot,
  );
  if (!clients.length && !actions.records.length) return null;
  return (
    <div className="max-h-[35vh] overflow-auto">
      <ConfirmationDisclosure>
        <ConfirmationSummary>消息提交记录 · {clients.length + actions.records.length}</ConfirmationSummary>
        <RemoteActionStatus registry={remoteConversationPanes} />
        {clients.map((client) => (
          <ConversationIntentStatus
            key={JSON.stringify([client.origin, client.conversationId])}
            client={client}
            archive
          />
        ))}
      </ConfirmationDisclosure>
    </div>
  );
}

import { RemoteActionStatus } from "./remote-action-status";
import { useSyncExternalStore } from "react";
import Button from "@douyinfe/semi-ui/lib/es/button";
import type { ConversationPaneClient } from "./pane-client";
import { useWorkbenchClients } from "../../clients-context";
import "./intent-status.css";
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
    <div className="conversation-intent-status">
      {pending && (
        <section
          aria-label={`${archive ? "消息提交记录" : "会话"} · 原消息待核对 · ${client.origin.label} · ${client.origin.instanceId} · ${client.conversationId}`}
        >
          <p role="status">
            {pending.kind === "send" ? "发送" : "追加"}原请求{state.busy ? "处理中" : "结果待核对"}；不会自动重发。
          </p>
          <p>
            来源：{client.origin.label} · {client.origin.instanceId} · 会话 {client.conversationId}
            {client.origin.kind === "remote" && ` · 所属主 Server ${client.origin.primaryInstanceId ?? "未读取"}`}
          </p>
          <pre>{pending.request.input}</pre>
          {state.error && <p role="alert">{state.error}</p>}
          <Button
            htmlType="button"
            size="small"
            type="tertiary"
            theme="outline"
            disabled={!state.connected || state.busy}
            onClick={() => {
              void client.check();
            }}
          >
            只读核对原{pending.kind === "send" ? "发送" : "追加"}
          </Button>
          <Button
            htmlType="button"
            size="small"
            type="tertiary"
            theme="borderless"
            disabled={state.busy}
            onClick={() => client.continueWithoutReplay()}
          >
            不再重发此条，继续
          </Button>
        </section>
      )}
      {state.released.length > 0 && (
        <details>
          <summary>已人工解除的未确认消息 · {state.released.length}</summary>
          {state.released.map((intent) => (
            <div key={intent.request.id}>
              <p>
                {intent.kind === "send" ? "发送" : "追加"} · {client.origin.label} · {client.origin.instanceId} ·{" "}
                {client.conversationId}
                {client.origin.kind === "remote" && ` · 所属主 Server ${client.origin.primaryInstanceId ?? "未读取"}`}
              </p>
              <p>原请求 {intent.request.id} 已人工解除UI等待，原执行结果仍未知。</p>
              <pre>{intent.request.input}</pre>
            </div>
          ))}
        </details>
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
    <details className="conversation-intent-archives">
      <summary>消息提交记录 · {clients.length + actions.records.length}</summary>
      <RemoteActionStatus registry={remoteConversationPanes} />
      {clients.map((client) => (
        <ConversationIntentStatus
          key={JSON.stringify([client.origin, client.conversationId])}
          client={client}
          archive
        />
      ))}
    </details>
  );
}

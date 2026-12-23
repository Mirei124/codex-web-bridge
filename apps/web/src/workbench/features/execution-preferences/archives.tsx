import { Confirmation, ConfirmationDisclosure, ConfirmationSummary } from "../../components/ui/confirmation";
import { useSyncExternalStore } from "react";
import { Button } from "../../components/ui/button";
import { useWorkbenchClients } from "../../clients-context";
import type { QuickConversationClient } from "../quick-conversation/client";

function QuickOriginProofs({
  client,
  label,
  includeCurrent = false,
  connected = false,
}: {
  client: QuickConversationClient;
  label: string;
  includeCurrent?: boolean;
  connected?: boolean;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const canCheck = connected && client.isReady;
  const current = includeCurrent ? [...state.drafts.values()].filter((draft) => draft.pending) : [];
  if (!state.archived.length && !current.length) return null;
  return (
    <ConfirmationDisclosure>
      <ConfirmationSummary>{label}：旧实例首发待核对</ConfirmationSummary>
      {current.map((draft) => (
        <Confirmation key={draft.id}>
          <p>
            来源 {label} · 原请求 {draft.id}
          </p>
          <p>{draft.error ?? "首发结果待核对，不会重新发送。"}</p>
          <Button
            type="button"
            disabled={!canCheck || draft.busy}
            onClick={() => {
              void client.check(draft.key);
            }}
          >
            只读核对原首消息
          </Button>
          {!canCheck && <p>原来源未连接，请返回原执行实例核对。</p>}
        </Confirmation>
      ))}
      {state.archived.map(({ instanceId, draft }) => (
        <Confirmation key={`${instanceId}:${draft.id}`}>
          <p>
            原实例 {instanceId} · 原请求 {draft.id}
          </p>
          <p>此来源当前不可核对。请回到原执行实例后使用只读核对；不会重新发送。</p>
        </Confirmation>
      ))}
    </ConfirmationDisclosure>
  );
}

/** Retained proof is visible even after its originating pane or instance has changed. */
export function ExecutionOptionsArchives() {
  const { executionPreferencesSources, quickClient, devicesClient } = useWorkbenchClients();
  const registry = executionPreferencesSources.registry;
  useSyncExternalStore(registry.subscribe, registry.getSnapshot);
  useSyncExternalStore(devicesClient.subscribe, devicesClient.getSnapshot);
  const records = registry
    .all()
    .flatMap((client) =>
      [...client.getState().drafts.values()].filter((draft) => draft.pending).map((draft) => ({ client, draft })),
    );
  return (
    <>
      {records.length > 0 && (
        <ConfirmationDisclosure>
          <ConfirmationSummary>会话设置待核对（{records.length}）</ConfirmationSummary>
          {records.map(({ client, draft }) => (
            <Confirmation key={`${client.scope}:${draft.conversationId}`}>
              <p>
                来源：{client.origin.label} · {client.origin.instanceId} ·{" "}
                {"agentId" in draft.pending! ? `Agent ${draft.pending.agentId}` : `会话 ${draft.conversationId}`}
                {client.origin.kind === "remote" && ` · 所属主 Server ${client.origin.primaryInstanceId ?? "未读取"}`}
              </p>
              <p>
                原请求 {draft.pending!.id}；模型 {draft.pending!.model ?? "继承 Agent"}，推理{" "}
                {draft.pending!.reasoningEffort ?? "继承 Agent"}。
              </p>
              {draft.error && <p role="status">{draft.error}</p>}
              {!client.getState().connected && <p>原来源未连接。请回到原执行实例核对，不会重新提交。</p>}
              <Button
                type="button"
                disabled={!client.getState().connected || draft.busy}
                onClick={() => {
                  void client.check(draft.conversationId);
                }}
              >
                只读核对原设置回执
              </Button>
            </Confirmation>
          ))}
        </ConfirmationDisclosure>
      )}
      <QuickOriginProofs client={quickClient} label="主 Server" />
      {devicesClient.retainedQuickAdapters().map((adapter) => (
        <QuickOriginProofs
          key={`${adapter.primaryInstanceId}:${adapter.target.hostId}:${adapter.target.instanceId}`}
          client={adapter.quick}
          includeCurrent
          connected={
            devicesClient.sources.primaryReady &&
            adapter.primaryInstanceId === devicesClient.sources.owner &&
            devicesClient.getSnapshot().states[adapter.target.hostId]?.phase === "connected" &&
            devicesClient.getSnapshot().states[adapter.target.hostId]?.runtime?.instanceId === adapter.target.instanceId
          }
          label={`远端 ${adapter.deviceLabel} · ${adapter.target.instanceId} · 所属主 Server ${adapter.primaryInstanceId ?? "未读取"}`}
        />
      ))}
    </>
  );
}

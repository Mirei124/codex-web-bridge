import { Confirmation, ConfirmationText, ConfirmationActions } from "../../components/ui/confirmation";
import { useSyncExternalStore } from "react";
import { Button } from "../../components/ui/button";
import type { RemoteConversationPanes, RemotePaneOrigin } from "./remote-panes";
export function RemoteActionStatus({
  registry,
  origin,
  agentId,
  contextLabel = "导航",
}: {
  registry: RemoteConversationPanes;
  origin?: RemotePaneOrigin;
  agentId?: string;
  contextLabel?: string;
}) {
  const state = useSyncExternalStore(registry.actions.subscribe, registry.actions.getSnapshot);
  const devices = useSyncExternalStore(registry.devices.subscribe, registry.devices.getSnapshot);
  const records = (origin ? registry.actions.forSource(origin) : state.records).filter(
    (proof) => !agentId || proof.agentId === agentId,
  );
  if (!records.length) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {records.map((proof) => (
        <Confirmation
          key={proof.id}
          aria-label={`${contextLabel}原执行操作待核对 · ${proof.label} · ${proof.conversationId} · ${proof.id}`}
        >
          <ConfirmationText role="status">
            {proof.action === "cancelExecution" ? "停止" : proof.action === "respond" ? "审批答复" : "核对"}执行操作
            {proof.busy ? "处理中" : "结果待核对"}；关闭标签不会重新提交。
          </ConfirmationText>
          <ConfirmationText>
            {proof.label} · {proof.origin.instanceId} · 所属主 Server {proof.origin.primaryInstanceId}
          </ConfirmationText>
          <ConfirmationText>
            会话 {proof.conversationId} · 执行 {proof.executionId} · 原请求 {proof.id}
          </ConfirmationText>
          {proof.error && <ConfirmationText role="alert">{proof.error}</ConfirmationText>}
          <ConfirmationActions>
            <Button
              type="button"

              variant="outline"
              disabled={
                proof.busy ||
                registry.devices.sources.owner !== proof.origin.primaryInstanceId ||
                !registry.devices.sources.ownerAvailable ||
                devices.states[proof.origin.hostId]?.phase !== "connected" ||
                devices.states[proof.origin.hostId]?.runtime?.instanceId !== proof.origin.instanceId
              }
              onClick={() => void registry.actions.check(proof.id)}
            >
              只读核对原执行操作
            </Button>
          </ConfirmationActions>
        </Confirmation>
      ))}
    </div>
  );
}

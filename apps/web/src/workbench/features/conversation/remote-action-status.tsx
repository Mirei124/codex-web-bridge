import { useSyncExternalStore } from "react";
import Button from "@douyinfe/semi-ui/lib/es/button";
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
    <div className="conversation-intent-status">
      {records.map((proof) => (
        <section
          key={proof.id}
          aria-label={`${contextLabel}原执行操作待核对 · ${proof.label} · ${proof.conversationId} · ${proof.id}`}
        >
          <p role="status">
            {proof.action === "cancelExecution" ? "停止" : proof.action === "respond" ? "审批答复" : "核对"}执行操作
            {proof.busy ? "处理中" : "结果待核对"}；关闭标签不会重新提交。
          </p>
          <p>
            {proof.label} · {proof.origin.instanceId} · 所属主 Server {proof.origin.primaryInstanceId}
          </p>
          <p>
            会话 {proof.conversationId} · 执行 {proof.executionId} · 原请求 {proof.id}
          </p>
          {proof.error && <p role="alert">{proof.error}</p>}
          <Button
            htmlType="button"
            type="tertiary"
            theme="outline"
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
        </section>
      ))}
    </div>
  );
}

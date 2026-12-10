import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { DevicesClient, DeviceWorkspace } from "../devices/client";
import { CronPage } from "../cron-page";
import Button from "@douyinfe/semi-ui/lib/es/button";
import { RemoteCronAdapter, isCronOperation } from "./remote";
export function RemoteCron({
  devices,
  workspace,
  connected,
  generation,
  active,
  ready,
  deviceLabel,
  focusedRun,
  onClose,
  onConversation,
  onConfigureAgent,
}: {
  devices: DevicesClient;
  workspace: DeviceWorkspace;
  connected: boolean;
  generation: number;
  active: boolean;
  ready: boolean;
  deviceLabel: string;
  focusedRun?: string;
  onClose(): void;
  onConversation(id: string): void;
  onConfigureAgent?(id: string): void;
}) {
  const adapter = useMemo(
    () => new RemoteCronAdapter(devices, workspace.target),
    [devices, workspace.target.hostId, workspace.target.instanceId],
  );
  adapter.connection(connected, generation);
  useEffect(() => adapter.invalidate(), [adapter, connected, generation]);
  const state = useSyncExternalStore(adapter.cron.subscribe, adapter.cron.getSnapshot),
    deviceState = useSyncExternalStore(devices.subscribe, devices.getSnapshot);
  const pending = (deviceState.mutations[workspace.target.hostId] ?? []).filter(isCronOperation);
  return active ? (
    <section className="remote-cron">
      <div className="device-actions">
        <Button htmlType="button" theme="borderless" type="tertiary" onClick={onClose}>
          返回远端会话
        </Button>
      </div>
      <p className="muted">执行设备：{deviceLabel}</p>
      {!!pending.length && (
        <section className="cron-confirm" aria-label="原计划操作索引">
          <h2>待核对的计划操作</h2>
          <p className="muted">仅在当前连接的设备读取原记录，不重新提交。未查到记录不能证明原操作未提交。</p>
          {pending.map((op) => (
            <div key={op.requestId}>
              <p className="muted">
                原实例：{op.instanceId}；当前查询实例：{workspace.target.instanceId}
              </p>
              <Button
                htmlType="button"
                theme="outline"
                type="tertiary"
                disabled={!connected || !!state.busy || adapter.cron.locked()}
                onClick={() => adapter.restore(op)}
              >
                核对原操作 {op.requestId.slice(0, 8)}
              </Button>
            </div>
          ))}
        </section>
      )}
      <CronPage
        key={workspace.target.instanceId}
        client={adapter.cron}
        headingLevel={2}
        snapshot={workspace.snapshot}
        active
        ready={ready}
        remote
        deviceLabel={deviceLabel}
        focusedRun={focusedRun}
        connected={connected}
        onConversation={onConversation}
        onConfigureAgent={onConfigureAgent}
      />
    </section>
  ) : null;
}

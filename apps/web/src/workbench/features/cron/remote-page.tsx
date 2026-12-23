import { Confirmation, ConfirmationTitle, ConfirmationText } from "../../components/ui/confirmation";
import { FieldDescription } from "../../components/ui/field-description";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { DevicesClient, DeviceWorkspace } from "../devices/client";
import { CronPage } from "../cron-page";
import { Button } from "../../components/ui/button";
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
    <section className="flex min-w-0 flex-none flex-col gap-2">
      <FieldDescription>执行设备：{deviceLabel}</FieldDescription>
      {!!pending.length && (
        <Confirmation aria-label="原计划操作索引">
          <ConfirmationTitle asChild>
            <h2>待核对的计划操作</h2>
          </ConfirmationTitle>
          <ConfirmationText>
            仅在当前连接的设备读取原记录，不重新提交。未查到记录不能证明原操作未提交。
          </ConfirmationText>
          {pending.map((op) => (
            <div key={op.requestId}>
              <ConfirmationText>
                原实例：{op.instanceId}；当前查询实例：{workspace.target.instanceId}
              </ConfirmationText>
              <Button
                type="button"
                variant="outline"

                disabled={!connected || !!state.busy || adapter.cron.locked()}
                onClick={() => adapter.restore(op)}
              >
                核对原操作 {op.requestId.slice(0, 8)}
              </Button>
            </div>
          ))}
        </Confirmation>
      )}
      <CronPage
        key={workspace.target.instanceId}
        client={adapter.cron}
        back={{ label: "返回远端会话", onBack: onClose }}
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

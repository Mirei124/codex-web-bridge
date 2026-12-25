import { errorMessage } from "../../client";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { NativeConfigurationDefaults, RemoteEngineSourceKind } from "@cwb/runtime-core";
import { FieldDescription } from "../../components/ui/field-description";
import { PanelHeader } from "../../components/ui/panel";
import { Confirmation } from "../../components/ui/confirmation";
import { Button } from "../../components/ui/button";
import type { DevicesClient, DeviceWorkspace } from "../devices/client";
import { EngineConfigurations } from "../engine-configurations";
import { RemoteEngineConfigurationsAdapter, sourceKindForFile } from "./remote";
import { EngineSourcePicker } from "./source-picker";
interface Picker {
  kind: RemoteEngineSourceKind;
  generation: number;
  resolve(path?: string): void;
  reject(error: unknown): void;
}
export function RemoteEngineConfigurations({
  devices,
  providedAdapter,
  sidebarHeader,
  workspace,
  connected,
  generation,
  active,
  ready,
  deviceLabel,
  onClose,
  closeLabel = "返回远端会话",
  onPicking,
}: {
  devices: DevicesClient;
  sidebarHeader?: React.ReactNode;
  providedAdapter?: RemoteEngineConfigurationsAdapter;
  workspace: DeviceWorkspace;
  connected: boolean;
  generation: number;
  active: boolean;
  ready: boolean;
  deviceLabel: string;
  onClose(): void;
  closeLabel?: string;
  onPicking(value: boolean): void;
}) {
  const adapter = useMemo(
    () => providedAdapter ?? new RemoteEngineConfigurationsAdapter(devices, workspace.target),
    [providedAdapter, devices, workspace.target.hostId, workspace.target.instanceId],
  );
  adapter.connection(connected, generation);
  useEffect(() => adapter.invalidateSources(), [adapter, connected, generation]);
  const state = useSyncExternalStore(adapter.configurations.subscribe, adapter.configurations.getState),
    deviceState = useSyncExternalStore(devices.subscribe, devices.getSnapshot),
    [picker, setPicker] = useState<Picker>(),
    pickerRef = useRef<Picker | undefined>(undefined);
  const [nativeDefaults, setNativeDefaults] = useState<NativeConfigurationDefaults>();
  useEffect(() => {
    let current = true;
    setNativeDefaults(undefined);
    if (connected)
      void adapter.defaults().then(
        (value) => {
          if (current && value) setNativeDefaults(value.nativeDefaults);
        },
        (error) => {
          if (current) adapter.configurations.patch("error", errorMessage(error, "无法读取此执行设备的默认来源路径。"));
        },
      );
    return () => {
      current = false;
    };
  }, [adapter, connected, generation]);
  const closePicker = () => {
    const pending = pickerRef.current;
    pickerRef.current = undefined;
    setPicker(undefined);
    pending?.resolve();
  };
  useEffect(() => {
    onPicking(!!picker);
    return () => onPicking(false);
  }, [picker, onPicking]);
  useEffect(() => {
    if (!active || !connected || (picker && picker.generation !== generation)) closePicker();
  }, [active, connected, generation]);
  useEffect(() => () => pickerRef.current?.resolve(), [adapter]);
  adapter.chooseFile = (kind) =>
    new Promise((resolve, reject) => {
      if (!connected || pickerRef.current) {
        reject(Object.assign(Error("请先连接执行设备。"), { statusCode: 409 }));
        return;
      }
      const pending = { kind: sourceKindForFile(kind), generation, resolve, reject };
      pickerRef.current = pending;
      setPicker(pending);
    });
  const pending = (deviceState.mutations[workspace.target.hostId] ?? []).filter(
    (op) => op.engineImport && ["sending", "unknown"].includes(op.state),
  );
  const records = (
    <>
      <Button
        className="justify-self-start"
        type="button"
        variant="outline"

        disabled={!connected || state.busy}
        onClick={() =>
          void devices
            .workspaceRead(workspace.target.hostId, () => devices.inspect(workspace.target.hostId))
            .catch((error) => adapter.configurations.patch("error", errorMessage(error, "无法读取原确认记录。")))
        }
      >
        读取原确认记录
      </Button>
      {pending.length > 0 && (
        <Confirmation aria-label="原导入确认记录">
          <PanelHeader>
            <h2>原导入确认记录</h2>
          </PanelHeader>
          <FieldDescription>投递结果曾未确认。只读核对原回执，不会重新发送确认。</FieldDescription>
          {pending.map((op) => (
            <div key={op.requestId} className="grid min-w-0 grid-cols-1 gap-2 wrap-anywhere">
              <FieldDescription>
                原实例：{op.instanceId}；当前查询实例：{workspace.target.instanceId}。仅读取持久回执，不重发确认。
              </FieldDescription>
              <Button
                type="button"
                variant="outline"

                key={op.requestId}
                disabled={!connected || state.busy || adapter.configurations.locked()}
                onClick={() => adapter.configurations.restoreConfirmation(op)}
              >
                核对{op.engineImport!.engine}原确认 {op.engineImport!.previewId.slice(0, 8)}
              </Button>
            </div>
          ))}
        </Confirmation>
      )}
    </>
  );
  return (
    <>
      {active && (
        <section className="grid min-w-0 flex-none grid-cols-1 gap-3">
          {!sidebarHeader && records}
          <EngineConfigurations
            flow={!sidebarHeader}
            sidebarHeader={sidebarHeader}
            client={adapter.configurations}
            back={{ label: closeLabel, onBack: onClose }}
            nativeDefaults={nativeDefaults}
            authorizeSource={(input) => adapter.authorizeSource(input)}
            onImportSourceChange={() => adapter.clearSourceGrants()}
            active
            ready={ready}
            headingLevel={2}
            deviceLabel={deviceLabel}
            onChanged={() => {}}
          />
          {sidebarHeader && records}
        </section>
      )}
      {picker && (
        <EngineSourcePicker
          key={`${workspace.target.hostId}-${workspace.target.instanceId}-${generation}-${picker.kind}`}
          devices={devices}
          target={workspace.target}
          kind={picker.kind}
          onClose={closePicker}
          onSelect={(selection) => {
            const pending = pickerRef.current;
            if (!pending) return;
            try {
              const path = adapter.select(selection, pending.kind, pending.generation);
              pickerRef.current = undefined;
              setPicker(undefined);
              pending.resolve(path);
            } catch (error) {
              pickerRef.current = undefined;
              setPicker(undefined);
              pending.reject(error);
            }
          }}
        />
      )}
    </>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import type { DevicesClient, DeviceWorkspace } from "../devices/client";
import { DirectoryPicker } from "../devices/directory-picker";
import { ResourcesPage } from "../resources-page";
import { AgentResources } from "../agent-resources";
import { RemoteResourcesAdapter } from "./remote";
interface Picker {
  generation: number;
  resolve(path?: string): void;
  reject(error: unknown): void;
}
export function RemoteResources({
  devices,
  workspace,
  connected,
  generation,
  mode,
  agentId,
  ready,
  deviceLabel,
  onClose,
  onManage,
  onPicking,
}: {
  devices: DevicesClient;
  workspace: DeviceWorkspace;
  connected: boolean;
  generation: number;
  mode?: "library" | "agent";
  agentId?: string;
  ready: boolean;
  deviceLabel: string;
  onClose(): void;
  onManage(): void;
  onPicking(value: boolean): void;
}) {
  const adapter = useMemo(
    () => new RemoteResourcesAdapter(devices, workspace.target),
    [devices, workspace.target.hostId, workspace.target.instanceId],
  );
  adapter.connection(connected, generation);
  const [picker, setPicker] = useState<Picker>();
  const pickerRef = useRef<Picker | undefined>(undefined);
  const close = () => {
    const pending = pickerRef.current;
    pickerRef.current = undefined;
    setPicker(undefined);
    pending?.resolve();
  };
  useEffect(() => adapter.resources.start(), [adapter]);
  useEffect(() => {
    onPicking(!!picker);
    return () => onPicking(false);
  }, [picker, onPicking]);
  useEffect(() => {
    if (mode !== "library" || !connected || (picker && picker.generation !== generation)) close();
  }, [mode, connected, generation]);
  useEffect(
    () => () => {
      pickerRef.current?.resolve();
    },
    [adapter],
  );
  adapter.chooseDirectory = () =>
    new Promise((resolve, reject) => {
      if (!ready || pickerRef.current) {
        reject(Object.assign(Error("请先连接当前设备，再选择Skill来源。"), { statusCode: 409 }));
        return;
      }
      const pending = { generation, resolve, reject };
      pickerRef.current = pending;
      setPicker(pending);
    });
  return (
    <>
      {mode === "library" && (
        <section className="remote-library-panel" aria-label={`${deviceLabel}的资源库`}>
          <Button type="button" variant="ghost" onClick={onClose}>
            返回远端会话
          </Button>
          <ResourcesPage client={adapter.resources} ready={ready} deviceLabel={deviceLabel} headingLevel={2} />
        </section>
      )}
      {mode === "agent" && agentId && (
        <AgentResources
          client={adapter.resources}
          agentId={agentId}
          ready={ready}
          onManage={onManage}
          headingLevel={2}
        />
      )}
      {picker && (
        <DirectoryPicker
          key={`${workspace.target.hostId}-${workspace.target.instanceId}-${generation}`}
          client={devices}
          target={workspace.target}
          purpose="skill"
          onClose={close}
          onSelect={(selection) => {
            const pending = pickerRef.current;
            if (!pending) return;
            try {
              const path = adapter.select(selection, pending.generation);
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

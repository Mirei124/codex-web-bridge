import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { NativeMcpSource } from "@cwb/runtime-core";
import Button from "@douyinfe/semi-ui/lib/es/button";
import type { DevicesClient, DeviceWorkspace } from "../devices/client";
import { DirectoryPicker } from "../devices/directory-picker";
import { ResourcesPage } from "../resources-page";
import { AgentResources } from "../agent-resources";
import { RemoteResourcesAdapter } from "./remote";
import { EngineSourcePicker } from "../engine-configurations/source-picker";
import type { AgentDocumentsClient } from "../agent-documents/client";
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
  documents,
  adapter: sharedAdapter,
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
  documents?: AgentDocumentsClient;
  adapter?: RemoteResourcesAdapter;
}) {
  const adapter = useMemo(
    () => sharedAdapter ?? new RemoteResourcesAdapter(devices, workspace.target),
    [sharedAdapter, devices, workspace.target.hostId, workspace.target.instanceId],
  );
  adapter.connection(connected, generation);
  const [picker, setPicker] = useState<Picker>();
  const [mcpPicker, setMcpPicker] = useState<Picker & { source: NativeMcpSource }>();
  const mcpPickerRef = useRef<(Picker & { source: NativeMcpSource }) | undefined>(undefined);
  const deviceState = useSyncExternalStore(devices.subscribe, devices.getSnapshot);
  const pickerRef = useRef<Picker | undefined>(undefined);
  const close = () => {
    const pending = pickerRef.current;
    pickerRef.current = undefined;
    setPicker(undefined);
    pending?.resolve();
    const mcpPending = mcpPickerRef.current;
    mcpPickerRef.current = undefined;
    setMcpPicker(undefined);
    mcpPending?.resolve();
  };
  useEffect(() => adapter.resources.start(), [adapter]);
  useEffect(() => {
    onPicking(!!picker || !!mcpPicker);
    return () => onPicking(false);
  }, [picker, mcpPicker, onPicking]);
  useEffect(() => {
    if (
      mode !== "library" ||
      !connected ||
      (picker && picker.generation !== generation) ||
      (mcpPicker && mcpPicker.generation !== generation)
    )
      close();
  }, [mode, connected, generation]);
  useEffect(
    () => () => {
      pickerRef.current?.resolve();
      mcpPickerRef.current?.resolve();
      pickerRef.current = undefined;
      mcpPickerRef.current = undefined;
    },
    [adapter],
  );
  adapter.chooseDirectory = () =>
    new Promise((resolve, reject) => {
      if (!ready || pickerRef.current || mcpPickerRef.current) {
        reject(Object.assign(Error("请先连接当前设备，再选择Skill来源。"), { statusCode: 409 }));
        return;
      }
      const pending = { generation, resolve, reject };
      pickerRef.current = pending;
      setPicker(pending);
    });
  adapter.chooseMcpFile = (source) =>
    new Promise((resolve, reject) => {
      if (!ready || pickerRef.current || mcpPickerRef.current) {
        reject(Object.assign(Error("请先连接此执行设备，再选择 MCP 来源。"), { statusCode: 409 }));
        return;
      }
      const pending = { generation, source, resolve, reject };
      mcpPickerRef.current = pending;
      setMcpPicker(pending);
    });
  return (
    <>
      {mode === "library" && (
        <section className="remote-library-panel" aria-label={`${deviceLabel}的资源库`}>
          <Button htmlType="button" theme="borderless" type="tertiary" onClick={onClose}>
            返回远端会话
          </Button>
          <ResourcesPage
            agents={workspace.snapshot.agents}
            documents={documents}
            client={adapter.resources}
            ready={ready}
            deviceLabel={deviceLabel}
            headingLevel={2}
            instanceId={workspace.target.instanceId}
            mcpOriginals={(deviceState.mutations[workspace.target.hostId] ?? []).flatMap((operation) =>
              operation.mcpImport && ["sending", "unknown"].includes(operation.state)
                ? [
                    {
                      previewId: operation.mcpImport.previewId,
                      source: operation.mcpImport.source,
                      instanceId: operation.instanceId,
                    },
                  ]
                : [],
            )}
          />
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
      {mcpPicker && (
        <EngineSourcePicker
          devices={devices}
          target={workspace.target}
          kind={mcpPicker.source === "codex" ? "codex-mcp" : "claude-mcp"}
          onClose={close}
          onSelect={(selection) => {
            const pending = mcpPickerRef.current;
            if (!pending) return;
            try {
              const path = adapter.selectMcp(selection, pending.source, pending.generation);
              mcpPickerRef.current = undefined;
              setMcpPicker(undefined);
              pending.resolve(path);
            } catch (error) {
              mcpPickerRef.current = undefined;
              setMcpPicker(undefined);
              pending.reject(error);
            }
          }}
        />
      )}
    </>
  );
}

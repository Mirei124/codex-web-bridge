import { ListStatus } from "../components/ui/status";
import { NavigationRow } from "../navigation/row";
import { FieldDescription } from "../components/ui/field-description";
import { useId } from "react";
import { Field } from "../components/ui/field";
import { Label } from "../components/ui/label";
import { NativeSelect } from "../components/ui/native-select";
import type { Agent, RemoteHost } from "@cwb/runtime-core";
import { ManagementContent } from "../components/ui/management";
import { PanelHeader } from "../components/ui/panel";
import { Button } from "../components/ui/button";
import { AgentAvatar } from "./agent-profile";
import { engineName } from "./engine-label";

export function agentSettingsDeviceLabel(host: RemoteHost) {
  return host.name + " · " + (host.kind === "direct" ? host.apiOrigin : (host.businessOrigin ?? host.apiOrigin));
}
export function AgentSettingsDirectory({
  agents,
  ready,
  selectedAgent,
  onCreate,
  onAgent,
  onEngines,
  deviceLabel = "主服务",
  hostId,
  hosts = [],
  onDevice,
  onBack,
  managementDisabled = false,
}: {
  agents?: readonly Agent[];
  ready: boolean;
  selectedAgent?: string;
  onCreate(): void;
  onAgent(agentId: string): void;
  onEngines(): void;
  deviceLabel?: string;
  hostId?: string;
  hosts?: readonly RemoteHost[];
  onDevice?(hostId?: string): void;
  onBack?(): void;
  managementDisabled?: boolean;
}) {
  const deviceId = useId();
  return (
    <ManagementContent>
      <PanelHeader
        back={onBack ? { label: "返回远端会话", onBack } : undefined}
        actions={
          <>
            <Button type="button" size="sm" variant="outline" disabled={managementDisabled} onClick={onEngines}>
              引擎配置
            </Button>
            <Button type="button" size="sm" disabled={!ready || managementDisabled} onClick={onCreate}>
              新建 Agent
            </Button>
          </>
        }
      >
        <h1>Agent 设置</h1>
        <FieldDescription>{deviceLabel}</FieldDescription>
      </PanelHeader>
      {onDevice && (
        <Field>
          <Label htmlFor={deviceId}>管理执行设备</Label>
          <NativeSelect
            id={deviceId}
            value={hostId ?? ""}
            onChange={(event) => onDevice(event.target.value || undefined)}
          >
            <option value="">主服务</option>
            {hosts.map((host) => (
              <option key={host.id} value={host.id}>
                {agentSettingsDeviceLabel(host)}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      {agents?.length ? (
        <ul className="grid min-w-0 grid-cols-1 gap-1 py-2" aria-label="Agent 配置列表">
          {agents.map((agent) => (
            <li key={agent.id}>
              <NavigationRow
                icon={<AgentAvatar size="small" agent={agent} />}
                primary={agent.name ?? agent.id}
                secondary={
                  engineName(agent.engine) + (agent.archived ? " · 已归档" : agent.manuallyPaused ? " · 已暂停" : "")
                }
                data-selected={agent.id === selectedAgent}
                disabled={managementDisabled}
                onClick={() => onAgent(agent.id)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <ListStatus loaded={!!agents} empty="还没有 Agent" />
      )}
    </ManagementContent>
  );
}

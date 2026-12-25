import { PageSidebarContext } from "../components/ui/page-sidebar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { ListStatus } from "../components/ui/status";
import { NavigationRow } from "../navigation/row";
import { FieldDescription } from "../components/ui/field-description";
import { useCallback, useContext, useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Label } from "../components/ui/label";
import { NativeSelect } from "../components/ui/native-select";
import type { Agent, RemoteHost } from "@cwb/runtime-core";
import { ManagementContent, ManagementLayout, ManagementNavigation } from "../components/ui/management";
import { PanelHeader } from "../components/ui/panel";
import { Button } from "../components/ui/button";
import { AgentAvatar } from "./agent-profile";
import { engineName } from "./engine-label";

export function agentSettingsDeviceLabel(host: RemoteHost) {
  return host.name + " · " + (host.kind === "direct" ? host.apiOrigin : (host.businessOrigin ?? host.apiOrigin));
}

function focusCategoryOnPress(event: MouseEvent<HTMLButtonElement>) {
  // Radix activates on mousedown and can replace this trigger before the browser focuses it.
  if (event.button === 0 && !event.ctrlKey) event.currentTarget.focus({ preventScroll: true });
}

export function AgentSettingsDirectory({
  agents,
  details,
  engines,
  allowSectionChange,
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
  details?: ReactNode;
  engines?(navigation: ReactNode): ReactNode;
  allowSectionChange?(): boolean;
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
  const collapsed = useContext(PageSidebarContext);
  const [section, setSection] = useState("agents");
  const root = useRef<HTMLDivElement>(null);
  const categoryInvoker = useRef<Element | null>(null);
  const focusSelectedCategory = useCallback((button: HTMLButtonElement | null) => {
    if (!button || !categoryInvoker.current) return;
    const invoker = categoryInvoker.current;
    categoryInvoker.current = null;
    const { activeElement, body } = button.ownerDocument;
    if (activeElement === invoker || activeElement === body) button.focus();
  }, []);
  const category = (panel: string) => (
    <TabsList
      aria-label="Agent 设置分类"
      className="shrink-0 self-start"
      onMouseDown={(event) => {
        // Run after Radix handles the trigger. The removed button must not receive native focus.
        if (event.button === 0 && !event.ctrlKey && (event.target as HTMLElement).closest('[role="tab"]'))
          event.preventDefault();
      }}
    >
      <TabsTrigger
        ref={section === panel && section === "agents" ? focusSelectedCategory : undefined}
        onMouseDown={focusCategoryOnPress}
        value="agents"
      >
        Agent 配置
      </TabsTrigger>
      <TabsTrigger
        ref={section === panel && section === "engines" ? focusSelectedCategory : undefined}
        onMouseDown={focusCategoryOnPress}
        value="engines"
      >
        引擎配置
      </TabsTrigger>
    </TabsList>
  );
  const directory = (
    <>
      {engines && !collapsed["agent-settings"] && category("agents")}
      <PanelHeader
        back={onBack ? { label: "返回远端会话", onBack } : undefined}
        actions={
          <>
            {!engines && (
              <Button type="button" size="sm" variant="outline" disabled={managementDisabled} onClick={onEngines}>
                引擎配置
              </Button>
            )}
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
        <div className="grid min-w-0 gap-1.5 py-2">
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
        </div>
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
    </>
  );
  if (!engines) return <ManagementContent>{directory}</ManagementContent>;
  return (
    <Tabs
      value={section}
      activationMode="manual"
      onValueChange={(next) => {
        if (next === section || allowSectionChange?.() === false) return;
        const active = root.current?.ownerDocument.activeElement;
        categoryInvoker.current = active?.closest('[aria-label="Agent 设置分类"]') ? active : null;
        setSection(next);
      }}
      asChild
    >
      <div ref={root} className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
        {collapsed["agent-settings"] && category(section)}
        <TabsContent value="agents" className="flex flex-1 flex-col @container/management">
          <ManagementLayout>
            <ManagementNavigation pageSidebar="agent-settings">{directory}</ManagementNavigation>
            <div className="min-h-0 min-w-0 overflow-auto">{details}</div>
          </ManagementLayout>
        </TabsContent>
        <TabsContent value="engines" className="flex flex-1 flex-col @container/management">
          <PageSidebarContext.Provider value={{ ...collapsed, "engine-configurations": collapsed["agent-settings"] }}>
            {engines(collapsed["agent-settings"] ? undefined : category("engines"))}
          </PageSidebarContext.Provider>
        </TabsContent>
      </div>
    </Tabs>
  );
}

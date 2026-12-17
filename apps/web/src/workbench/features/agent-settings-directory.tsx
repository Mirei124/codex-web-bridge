import type { Agent } from "@cwb/runtime-core";
import { ManagementContent } from "../components/management";
import { PanelHeader } from "../components/panel";
import { Button } from "../components/ui/button";
import { AgentAvatar } from "./agent-profile";
import { engineName } from "./engine-label";

export function AgentSettingsDirectory({
  agents,
  ready,
  selectedAgent,
  onCreate,
  onAgent,
  onEngines,
}: {
  agents?: readonly Agent[];
  ready: boolean;
  selectedAgent?: string;
  onCreate(): void;
  onAgent(agentId: string): void;
  onEngines(): void;
}) {
  return (
    <ManagementContent>
      <PanelHeader
        actions={
          <>
            <Button type="button" size="sm" variant="outline" onClick={onEngines}>
              引擎配置
            </Button>
            <Button type="button" size="sm" disabled={!ready} onClick={onCreate}>
              新建 Agent
            </Button>
          </>
        }
      >
        <h1>Agent 设置</h1>
      </PanelHeader>
      {agents?.length ? (
        <ul className="agent-list management-section" aria-label="Agent 配置列表">
          {agents.map((agent) => (
            <li key={agent.id}>
              <Button
                type="button"
                variant="ghost"
                className={"agent-nav-item" + (agent.id === selectedAgent ? " selected" : "")}
                onClick={() => onAgent(agent.id)}
              >
                <AgentAvatar agent={agent} />
                <span>
                  <strong>{agent.name ?? agent.id}</strong>
                  <small>
                    {engineName(agent.engine)}
                    {agent.archived ? " · 已归档" : agent.manuallyPaused ? " · 已暂停" : ""}
                  </small>
                </span>
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{agents ? "还没有 Agent" : "尚未读取 Agent"}</p>
      )}
    </ManagementContent>
  );
}

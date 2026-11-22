import { ConversationExecutionOptions, useExecutionOptions } from "./features/execution-preferences/control";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { Button } from "./components/ui/button";
import { WorkbenchIcon } from "./components/workbench-icon";
import { ConversationView } from "./features/conversation";
import { engineName } from "./features/engine-label";
import { ConnectedRenameConversation as RenameConversation } from "./features/quick-conversation/titles";
import { ActivityPanel } from "./features/requests";
import { WorkspaceDock } from "./features/workspace/dock";

import { useWorkbenchClients } from "./clients-context";
import type { WorkbenchShell } from "./use-workbench-shell";

export function ConversationRoute({ shell, bridge }: { shell: WorkbenchShell; bridge: DesktopBridge }) {
  const {
    quickState,
    workspaceOpen,
    setWorkspaceOpen,
    agentBinding,
    navigate,
    conversation,
    selectedAgent,
    selectedProject,
    context,
    agent,
    agentEngine,
    project,
    executions,
    requests,
    snapshot,
    traceSource,
    ready,
  } = shell;
  const { quickClient, executionPreferencesSources, browserClient } = useWorkbenchClients();
  const optionsClient = shell.desktop.instanceId
    ? executionPreferencesSources.get({ kind: "primary", instanceId: shell.desktop.instanceId, label: "主 Server" })
    : undefined;
  const options = useExecutionOptions(
    optionsClient,
    conversation?.id,
    agent?.engine,
    conversation?.executionPreferences,
  );
  if (!agent || !conversation) return null;
  return (
    <>
      {!agentEngine?.available && (
        <div className="connection-banner" role="status">
          {engineName(agent.engine)} 当前未安装或不可用。配置和文档仍可编辑，发送与原生操作暂不可用。
        </div>
      )}
      {!agentBinding?.configurationId && (
        <div className="connection-banner" role="status">
          {agentBinding ? "此 Agent 还未选择连接配置，暂时不能发送消息。" : "正在核对 Agent 的连接配置。"}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              selectedAgent && navigate({ kind: "agent-configuration", ...context, agentId: selectedAgent })
            }
          >
            配置 Agent
          </Button>
        </div>
      )}
      {project && (
        <div className="project-context-bar">
          <span>
            {project.name}
            {project.archived ? " · 已归档" : ""}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              selectedProject && navigate({ kind: "project", projectId: selectedProject, agentId: selectedAgent })
            }
          >
            项目概览
          </Button>
        </div>
      )}
      <div className={`conversation-layout has-file-workspace ${workspaceOpen ? "" : "workspace-collapsed"}`}>
        <ConversationView
          key={conversation.id}
          executionOptionsBlocked={options.blocked}
          executionOptionsControl={
            optionsClient && (
              <ConversationExecutionOptions
                client={optionsClient}
                conversationId={conversation.id}
                preparePresentation={() => browserClient.coverPresentation()}
              />
            )
          }
          traceSource={traceSource}
          traceReady={ready}
          pending={requests}
          draft={{
            text: quickState.messages.get(conversation.id) ?? "",
            set: (value) => {
              const previous = quickClient.getState().messages.get(conversation.id) ?? "";
              quickClient.setMessage(conversation.id, typeof value === "function" ? value(previous) : value);
            },
          }}
          workspaceControl={
            <>
              <RenameConversation conversation={conversation} ready={ready} />
              <Button
                type="button"
                variant="ghost"
                title="切换工作区"
                id="local-workspace-control"
                aria-expanded={workspaceOpen}
                aria-controls={workspaceOpen ? "local-file-workspace" : undefined}
                onClick={() => setWorkspaceOpen((value) => !value)}
              >
                <WorkbenchIcon name="panel" />
                <span className="rail-label">工作区</span>
                {requests.some((request) => request.state === "pending")
                  ? ` · 待处理 ${requests.filter((request) => request.state === "pending").length}`
                  : ""}
              </Button>
            </>
          }
          bridge={bridge}
          agent={agent}
          conversation={conversation}
          executions={executions}
          canSend={
            ready && !!agentEngine?.available && agentBinding?.agentId === agent.id && !!agentBinding.configurationId
          }
          canChangeDirectory={ready && !!agentEngine?.available && !!agentEngine.capabilities.changeDirectoryInSession}
          canSteer={!!agentEngine?.nativeSteering}
          canReconcile={!!agentEngine?.readOnlyReconciliation}
          steering={snapshot?.steering.filter((item) => item.conversationId === conversation.id) ?? []}
          agentBlocked={
            snapshot?.executions.some((value) => value.agentId === agent.id && value.status === "unknown") ?? false
          }
        />
        {workspaceOpen && (
          <WorkspaceDock
            bridge={bridge}
            generation={shell.desktop.instanceId ?? "unconnected"}
            dark={shell.dark}
            target={{ conversationId: conversation.id }}
            cwd={conversation.cwd}
            sequence={snapshot?.sequence ?? 0}
            ready={ready}
            pendingCount={requests.filter((request) => request.state === "pending").length}
            id="local-file-workspace"
            controlId="local-workspace-control"
            onClose={() => setWorkspaceOpen(false)}
            idle={!snapshot?.executions.some((value) => value.agentId === agent.id) && requests.length === 0}
            activity={
              <ActivityPanel
                bridge={bridge}
                conversations={snapshot?.conversations}
                canReconcile={!!agentEngine?.readOnlyReconciliation}
                executions={snapshot?.executions.filter((value) => value.agentId === agent.id) ?? []}
                requests={requests}
              />
            }
          />
        )}
      </div>
    </>
  );
}

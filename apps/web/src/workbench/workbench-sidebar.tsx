import type { Conversation } from "@cwb/runtime-core";
import { openQuickNavigation } from "./navigation/quick-navigation";
import { OpenTabMenu } from "./components/open-tab-menu";
import {
  ConversationStatusLabels,
  conversationStatus,
  pendingConversationIds,
  recentConversations,
} from "./navigation/conversation-status";
import { ConversationIntentArchives } from "./features/conversation/intent-status";
import { useId, useState, useSyncExternalStore } from "react";
import { Button } from "./components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu";
import { NavigationFilterSummary } from "./navigation/filter-summary";
import { Ellipsis, Search } from "lucide-react";
import { AgentAvatar } from "./features/agent-profile";
import { engineName } from "./features/engine-label";
import { NavigationFilterBar } from "./navigation/filter-bar";
import { useWorkbenchClients } from "./clients-context";
import type { WorkbenchShell } from "./use-workbench-shell";

export function WorkbenchSidebar({ shell }: { shell: WorkbenchShell }) {
  const {
    projectState,
    sidebarCollapsed,
    setProjectDraftKey,
    route,
    navigate,
    mode,
    selectedConversation,
    selectedAgent,
    selectedProject,
    agent,
    project,
    search,
    navigationProjects,
    navigationProjectGroups,
    navigationSourceProjects,
    conversations,
    openConversation,
    beginConversation,
    beginProjectConversation,
    desktop,
    snapshot,
    ready,
    navigationFilters: filters,
    updateNavigationFilters: updateFilters,
    resetNavigationFilters: resetFilters,
    navigationAvailability,
    navigationScope,
  } = shell;
  const pendingIds = pendingConversationIds(snapshot?.pending ?? [], snapshot?.executions ?? []);
  const { projectClient, browserClient, devicesClient } = useWorkbenchClients();
  const { hosts } = useSyncExternalStore(devicesClient.subscribe, devicesClient.getSnapshot);
  const prefix = useId();
  const [view, setView] = useState<"projects" | "conversations" | "agents">();
  const section = view ?? (snapshot?.conversations.some((item) => !item.purpose) ? "conversations" : "projects");
  const status =
    desktop.status === "starting"
      ? "正在连接"
      : desktop.status === "stopped"
        ? "本机服务已停止"
        : desktop.status === "stopping"
          ? "正在停止"
          : desktop.status === "failed"
            ? "连接已断开"
            : snapshot?.healthy === false
              ? "服务需要检查"
              : desktop.ownership === "attached"
                ? "独立 Server 已连接"
                : "本机服务已连接";
  const conversationFiltered = !!search || filters.agentIds.length > 0 || filters.projectIds.length > 0;
  const ordinary = recentConversations((snapshot?.conversations ?? []).filter((value) => !value.purpose));
  const unassigned: Conversation[] = [];
  const byAgent = new Map<string, Conversation[]>();
  for (const value of ordinary) {
    if (!value.projectId) unassigned.push(value);
    const group = byAgent.get(value.agentId) ?? [];
    group.push(value);
    byAgent.set(value.agentId, group);
  }
  const owners = new Map(snapshot?.agents.map((value) => [value.id, value]));
  const orderedAgents = [...byAgent.keys()]
    .flatMap((id) => {
      const owner = owners.get(id);
      return owner ? [owner] : [];
    })
    .concat((snapshot?.agents ?? []).filter((value) => !byAgent.has(value.id)));
  const projectsById = new Map(navigationSourceProjects.map((value) => [value.id, value]));
  const rowsVisible = shell.workspaceMode && !sidebarCollapsed;
  const conversationRow = (value: Conversation, view: string) => {
    const description = `${prefix}-${view}-conversation-${value.id}`;
    const owner = owners.get(value.agentId);
    return (
      <OpenTabMenu key={value.id} open={() => openConversation(value)}>
        <Button
          type="button"
          variant="ghost"
          aria-label={value.title ?? "会话"}
          aria-describedby={description}
          aria-current={selectedConversation === value.id && mode === "conversation" ? "page" : undefined}
          className={`conversation-nav-item ${selectedConversation === value.id && mode === "conversation" ? "selected" : ""}`}
          onClick={() => openConversation(value)}
        >
          <AgentAvatar agent={owner ?? { name: value.agentId }} />
          <span>
            {value.title ?? "会话"}
            <small id={description} className="project-conversation-agent">
              {owner?.name ?? value.agentId} ·{" "}
              {value.projectId ? (projectsById.get(value.projectId)?.name ?? "项目未读取") : "无项目"}
              <ConversationStatusLabels {...conversationStatus(value, pendingIds)} />
            </small>
          </span>
        </Button>
      </OpenTabMenu>
    );
  };
  const scopeLabel = desktop.ownership === "attached" ? "主 Server" : "本机";
  return (
    <div id="workbench-navigation" className="workspace-nav" hidden={sidebarCollapsed || !shell.workspaceMode}>
      <header className="brand">
        <strong>CWB 工作台</strong>
      </header>
      <div className="navigation-search">
        <NavigationFilterBar
          compact
          key={JSON.stringify([navigationScope, section])}
          active={shell.workspaceMode && !sidebarCollapsed && section !== "agents"}
          scope={section === "projects" ? "projects" : "conversations"}
          filters={filters}
          updateFilters={updateFilters}
          resetFilters={resetFilters}
          agents={snapshot?.agents ?? []}
          projects={navigationSourceProjects}
          preparePresentation={() => browserClient.coverPresentation()}
          expandedFields={
            section === "projects" && (
              <div className="project-device-filter">
                <label htmlFor={prefix + "-project-device"}>项目设备</label>
                <select
                  id={prefix + "-project-device"}
                  value=""
                  onChange={(event) => {
                    const host = hosts.find(({ id }) => id === event.target.value);
                    if (host) navigate({ kind: "devices", hostId: host.id, remoteView: "projects" });
                  }}
                >
                  <option value="">{scopeLabel}</option>
                  {hosts.map((host) => (
                    <option key={host.id} value={host.id}>
                      {host.name}
                      {host.apiOrigin ? ` · ${host.apiOrigin}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            )
          }
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="workbench-search-trigger"
            aria-label="快速导航"
            aria-keyshortcuts="Control+K Meta+K"
            onClick={openQuickNavigation}
          >
            <Search size={15} aria-hidden />
            <span>搜索工作区</span>
            <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl+K"}</kbd>
          </Button>
        </NavigationFilterBar>
        {section !== "agents" && (
          <NavigationFilterSummary
            filters={filters}
            updateFilters={updateFilters}
            resetFilters={resetFilters}
            agents={snapshot?.agents ?? []}
            projects={navigationSourceProjects}
            scopeLabel={scopeLabel}
            scope={section === "projects" ? "projects" : "conversations"}
          />
        )}
      </div>
      <nav className="workspace-nav-segments" aria-label="会话导航分类">
        {(
          [
            ["projects", "项目"],
            ["conversations", "对话"],
            ["agents", "Agent"],
          ] as const
        ).map(([target, label]) => (
          <Button
            key={target}
            type="button"
            size="sm"
            variant={section === target ? "secondary" : "ghost"}
            aria-pressed={section === target}
            onClick={() => setView(target)}
          >
            {label}
          </Button>
        ))}
      </nav>
      <div className="workspace-navigation-content">
        <nav className="navigation-section project-navigation" aria-label="项目" hidden={section !== "projects"}>
          <div className="navigation-heading">
            <h2>项目</h2>
            <Button
              type="button"
              variant="ghost"

              size="sm"
              disabled={!ready}
              onClick={() => {
                setProjectDraftKey(projectClient.createDraft());
                navigate({ kind: "project-editor", agentId: selectedAgent });
              }}
            >
              新建项目
            </Button>
            <Button
              type="button"
              variant="ghost"

              size="sm"
              disabled={!ready || projectState.loading}
              onClick={() => void Promise.all([projectClient.refresh(), shell.refresh()])}
            >
              刷新项目
            </Button>
          </div>
          <div className="project-nav-list">
            {navigationProjectGroups.map((group) => (
              <section key={group.key} className="navigation-project-group">
                <h3>{group.name === undefined ? "无分组标签" : `分组：${group.name}`}</h3>
                <ul>
                  {group.projects.map((value) => (
                    <li key={value.id} className="project-nav-row">
                      <OpenTabMenu
                        open={() => navigate({ kind: "project", projectId: value.id, agentId: selectedAgent })}
                      >
                        <Button
                          type="button"

                          variant="ghost"
                          className={`project-nav-item ${selectedProject === value.id ? "selected" : ""}`}
                          aria-current={selectedProject === value.id ? "page" : undefined}
                          onClick={() => navigate({ kind: "project", projectId: value.id, agentId: selectedAgent })}
                        >
                          {value.name}
                          {value.archived && <small>已归档</small>}
                        </Button>
                      </OpenTabMenu>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="project-nav-menu"
                            aria-label={`${value.name}更多操作`}
                          >
                            <Ellipsis aria-hidden />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            disabled={!ready || value.archived}
                            onSelect={() => beginProjectConversation(value)}
                          >
                            新建会话
                          </DropdownMenuItem>
                          {["项目设置", "重命名"].map((label) => (
                            <DropdownMenuItem
                              key={label}
                              disabled={!ready}
                              onSelect={() => {
                                setProjectDraftKey(projectClient.editDraft(value));
                                navigate({ kind: "project-editor", projectId: value.id, agentId: selectedAgent });
                              }}
                            >
                              {label}
                            </DropdownMenuItem>
                          ))}
                          <DropdownMenuItem
                            disabled={
                              !ready ||
                              projectState.drafts.get(`archive:${value.id}`)?.busy ||
                              !!projectState.drafts.get(`archive:${value.id}`)?.pending
                            }
                            onSelect={() => {
                              navigate({ kind: "project", projectId: value.id, agentId: selectedAgent });
                              void projectClient.archive(value);
                            }}
                          >
                            {value.archived ? "恢复项目" : "归档"}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          {projectState.loading && <p className="nav-empty">正在读取项目…</p>}
          {projectState.error && (
            <p role="alert" className="form-error">
              {projectState.error}
            </p>
          )}
          {!navigationProjects.length && !projectState.loading && !projectState.error && (
            <p className="nav-empty">
              {!snapshot
                ? "尚未读取项目"
                : search || filters.projectGroups.length > 0 || filters.projectStatuses.join(",") !== "active"
                  ? "没有匹配的项目"
                  : "暂无未归档项目"}
            </p>
          )}
          <details className="unassigned-project-group" open>
            <summary>未指定项目</summary>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!ready || !agent}
              onClick={() => beginConversation(false)}
            >
              新建普通会话
            </Button>
            {rowsVisible && section === "projects" && unassigned.map((value) => conversationRow(value, "unassigned"))}
            {!unassigned.length && <p className="nav-empty">还没有未指定项目的会话</p>}
          </details>
        </nav>
        <div className="navigation-section" hidden={section !== "agents"}>
          <div className="navigation-heading">
            <h2>Agent</h2>
          </div>
          {snapshot?.agents.length ? (
            <div className="agent-list">
              {orderedAgents.map((value) => (
                <section key={value.id} className="agent-conversation-group" aria-label={value.name ?? value.id}>
                  <Button
                    type="button"
                    variant="ghost"

                    aria-pressed={selectedAgent === value.id}
                    className={`agent-nav-item ${selectedAgent === value.id ? "selected" : ""}`}
                    onClick={() => {
                      const preserve = [
                        "groups",
                        "devices",
                        "resources",
                        "knowledge",
                        "cron",
                        "engine-configurations",
                        "preferences",
                      ].includes(route.kind);
                      navigate(
                        preserve && route.kind !== "conversation" && route.kind !== "directory-conversation"
                          ? { ...route, agentId: value.id }
                          : selectedProject
                            ? { kind: "project", projectId: selectedProject, agentId: value.id }
                            : { kind: "welcome", agentId: value.id },
                      );
                    }}
                  >
                    <AgentAvatar agent={value} />
                    <span>
                      <strong>{value.name ?? value.id}</strong>
                      <small>{engineName(value.engine)}</small>
                    </span>
                    {selectedAgent === value.id && <span className="selected-marker" aria-hidden />}
                  </Button>
                  <div className="agent-conversation-list">
                    {rowsVisible &&
                      section === "agents" &&
                      byAgent.get(value.id)?.map((conversation) => conversationRow(conversation, "agent"))}
                    {!byAgent.has(value.id) && <p className="nav-empty">还没有会话</p>}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <p className="nav-empty">{snapshot ? "还没有 Agent" : "尚未读取 Agent"}</p>
          )}
        </div>
        <div className="navigation-section conversation-navigation" hidden={section !== "conversations"}>
          <div className="navigation-heading">
            <h2>会话</h2>
            <Button
              type="button"
              variant="ghost"

              size="sm"
              disabled={!ready || !agent}
              onClick={() => beginConversation(!!project)}
            >
              新建
            </Button>
          </div>
          {navigationAvailability !== "ready" && (
            <p className="nav-empty">
              {navigationAvailability === "offline"
                ? snapshot
                  ? "离线：显示已读取的会话"
                  : "设备未连接，尚未读取会话"
                : "正在读取会话…"}
            </p>
          )}
          {rowsVisible && section === "conversations" && conversations.map((value) => conversationRow(value, "recent"))}
          {!conversations.length && navigationAvailability === "ready" && (
            <p className="nav-empty">{conversationFiltered ? "没有匹配的会话" : "还没有普通会话"}</p>
          )}
          {shell.conversation && !conversations.some((value) => value.id === selectedConversation) && (
            <p role="status" className="nav-empty">
              当前会话已被列表筛选隐藏，仍保持打开。
            </p>
          )}
        </div>
      </div>
      <ConversationIntentArchives />
      <footer className="nav-footer">
        <p role="status">
          <span className={`connection-dot ${ready ? "connected" : ""}`} />
          {status}
        </p>
      </footer>
    </div>
  );
}

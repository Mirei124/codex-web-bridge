import { ConversationStatusLabels, conversationStatus, pendingConversationIds } from "./navigation/conversation-status";
import { ConversationIntentArchives } from "./features/conversation/intent-status";
import { useId, useSyncExternalStore } from "react";
import Button from "@douyinfe/semi-ui/lib/es/button";
import Input from "@douyinfe/semi-ui/lib/es/input";
import { NavigationFilterSummary } from "./navigation/filter-summary";
import { IconApps, IconComment, IconSearch } from "@douyinfe/semi-icons";
import { engineName } from "./features/engine-label";
import { NavigationFilterDialog } from "./navigation/filter-dialog";
import { useWorkbenchClients } from "./clients-context";
import type { WorkbenchShell } from "./use-workbench-shell";

export function WorkbenchSidebar({ shell }: { shell: WorkbenchShell }) {
  const {
    beginAgentSetup,
    projectState,
    navigationSearch,
    setNavigationSearch,
    sidebarCollapsed,
    setProjectDraftKey,
    route,
    navigate,
    mode,
    selectedConversation,
    selectedAgent,
    selectedProject,
    context,
    agent,
    project,
    search,
    navigationProjects,
    navigationProjectGroups,
    navigationSourceProjects,
    conversations,
    openConversation,
    beginConversation,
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
  const conversationFiltered = !!search || filters.agentId !== null || filters.project.kind !== "all";
  const scopeLabel = desktop.ownership === "attached" ? "主 Server" : "本机";
  return (
    <div id="workbench-navigation" className="workspace-nav" hidden={sidebarCollapsed || !shell.workspaceMode}>
      <header className="brand">
        <div className="brand-mark" aria-hidden>
          <IconApps />
        </div>
        <div>
          <strong>工作台</strong>
          <span>{scopeLabel}工作区</span>
        </div>
      </header>
      <form role="search" className="navigation-search" onSubmit={(event) => event.preventDefault()}>
        <label htmlFor="navigation-search">查找项目与会话</label>
        <Input
          id="navigation-search"
          type="search"
          prefix={<IconSearch aria-hidden />}
          showClear
          placeholder="搜索标题…"
          value={navigationSearch}
          onChange={setNavigationSearch}
        />
        <NavigationFilterDialog
          key={navigationScope}
          active={shell.workspaceMode && !sidebarCollapsed}
          id={prefix}
          filters={filters}
          updateFilters={updateFilters}
          resetFilters={resetFilters}
          agents={snapshot?.agents ?? []}
          projects={navigationSourceProjects}
          preparePresentation={() => browserClient.coverPresentation()}
        />
        <NavigationFilterSummary
          filters={filters}
          updateFilters={updateFilters}
          resetFilters={resetFilters}
          agents={snapshot?.agents ?? []}
          projects={navigationSourceProjects}
          scopeLabel={scopeLabel}
        />
      </form>
      <div className="workspace-navigation-content">
        <nav className="navigation-section project-navigation" aria-label="项目">
          <div className="navigation-heading">
            <h2>项目</h2>
            <Button
              htmlType="button"
              theme="borderless"
              type="tertiary"
              size="small"
              disabled={!ready}
              onClick={() => {
                setProjectDraftKey(projectClient.createDraft());
                navigate({ kind: "project-editor", agentId: selectedAgent });
              }}
            >
              新建项目
            </Button>
            <Button
              htmlType="button"
              theme="borderless"
              type="tertiary"
              size="small"
              disabled={!ready || projectState.loading}
              onClick={() => void Promise.all([projectClient.refresh(), shell.refresh()])}
            >
              刷新项目
            </Button>
          </div>
          <div className="field">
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
                </option>
              ))}
            </select>
          </div>
          <Button
            htmlType="button"
            type="tertiary"
            theme="borderless"
            className={`project-nav-item ${!selectedProject ? "selected" : ""}`}
            aria-current={!selectedProject ? "page" : undefined}
            onClick={() => navigate({ kind: "welcome", agentId: selectedAgent })}
          >
            工作台概览
          </Button>
          <div className="project-nav-list">
            {navigationProjectGroups.map((group) => (
              <section key={group.key} className="navigation-project-group">
                <h3>{group.name === undefined ? "无分组标签" : `分组：${group.name}`}</h3>
                <ul>
                  {group.projects.map((value) => (
                    <li key={value.id}>
                      <Button
                        htmlType="button"
                        type="tertiary"
                        theme="borderless"
                        className={`project-nav-item ${selectedProject === value.id ? "selected" : ""}`}
                        aria-current={selectedProject === value.id ? "page" : undefined}
                        onClick={() => navigate({ kind: "project", projectId: value.id, agentId: selectedAgent })}
                      >
                        {value.name}
                        {value.archived && <small>已归档</small>}
                      </Button>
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
                : search || filters.projectGroup.kind !== "all" || filters.projectStatus !== "active"
                  ? "没有匹配的项目"
                  : "暂无未归档项目"}
            </p>
          )}
        </nav>
        <div className="navigation-section">
          <div className="navigation-heading">
            <h2>Agent</h2>
            <Button
              theme="borderless"
              type="tertiary"
              size="small"
              htmlType="button"
              disabled={!ready}
              onClick={beginAgentSetup}
            >
              新建
            </Button>
          </div>
          {snapshot?.agents.length ? (
            <div className="agent-list">
              {snapshot.agents.map((value) => (
                <Button
                  htmlType="button"
                  theme="borderless"
                  type="tertiary"
                  aria-pressed={selectedAgent === value.id}
                  className={`agent-nav-item ${selectedAgent === value.id ? "selected" : ""}`}
                  key={value.id}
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
                  <span className="agent-avatar" aria-hidden>
                    {(value.name ?? "A").slice(0, 1)}
                  </span>
                  <span>
                    <strong>{value.name ?? value.id}</strong>
                    <small>{engineName(value.engine)}</small>
                  </span>
                  {selectedAgent === value.id && <span className="selected-marker" aria-hidden />}
                </Button>
              ))}
            </div>
          ) : (
            <p className="nav-empty">{snapshot ? "还没有 Agent" : "尚未读取 Agent"}</p>
          )}
        </div>
        {agent && (
          <Button
            htmlType="button"
            theme="borderless"
            type="tertiary"
            disabled={!ready}
            onClick={() =>
              selectedAgent && navigate({ kind: "agent-configuration", ...context, agentId: selectedAgent })
            }
          >
            Agent 配置
          </Button>
        )}
        <div className="navigation-section conversation-navigation">
          <div className="navigation-heading">
            <h2>会话</h2>
            <Button
              htmlType="button"
              theme="borderless"
              type="tertiary"
              size="small"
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
          {conversations.map((value) => {
            const description = `${prefix}-conversation-${value.id}`;
            return (
              <Button
                htmlType="button"
                theme="borderless"
                type="tertiary"
                aria-label={value.title ?? "会话"}
                aria-describedby={description}
                aria-current={selectedConversation === value.id && mode === "conversation" ? "page" : undefined}
                className={`conversation-nav-item ${selectedConversation === value.id && mode === "conversation" ? "selected" : ""}`}
                key={value.id}
                onClick={() => openConversation(value)}
              >
                <IconComment aria-hidden />
                <span>
                  {value.title ?? "会话"}
                  <small id={description} className="project-conversation-agent">
                    {snapshot?.agents.find((item) => item.id === value.agentId)?.name ?? value.agentId} ·{" "}
                    {value.projectId
                      ? (navigationSourceProjects.find((item) => item.id === value.projectId)?.name ?? "项目未读取")
                      : "无项目"}
                    <ConversationStatusLabels {...conversationStatus(value, pendingIds)} />
                  </small>
                </span>
              </Button>
            );
          })}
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

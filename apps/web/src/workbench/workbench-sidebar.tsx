import { Button } from "./components/ui/button";
import { engineName } from "./features/engine-label";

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
    showArchived,
    setShowArchived,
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
    conversations,
    openConversation,
    beginConversation,
    desktop,
    snapshot,
    ready,
  } = shell;
  const { projectClient } = useWorkbenchClients();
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
  return (
    <aside
      id="workbench-navigation"
      className="workspace-nav"
      aria-label="工作区导航"
      hidden={sidebarCollapsed && mode !== "browser"}
    >
      <header className="brand">
        <div className="brand-mark" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 26 26" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="4" y="4" width="7" height="7" rx="1.5" />
            <rect x="15" y="4" width="7" height="7" rx="1.5" />
            <rect x="4" y="15" width="7" height="7" rx="1.5" />
            <path d="M15 15h7v7h-7z" />
          </svg>
        </div>
        <div>
          <strong>工作台</strong>
          <span>{desktop.ownership === "attached" ? "独立 Server 工作区" : "本机工作区"}</span>
        </div>
      </header>
      <div className="navigation-search">
        <label htmlFor="navigation-search">查找项目与会话</label>
        <input
          id="navigation-search"
          type="search"
          placeholder="搜索标题…"
          value={navigationSearch}
          onChange={(event) => setNavigationSearch(event.target.value)}
        />
      </div>
      <div className="workspace-navigation-content">
        <nav className="navigation-section project-navigation" aria-label="项目">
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
              onClick={() => void projectClient.refresh()}
            >
              刷新项目
            </Button>
          </div>
          <button
            type="button"
            className={`project-nav-item ${!selectedProject ? "selected" : ""}`}
            aria-current={!selectedProject ? "page" : undefined}
            onClick={() => {
              navigate({ kind: "welcome", agentId: selectedAgent });
            }}
          >
            无项目会话
          </button>
          <div className="project-nav-list">
            {[
              ...new Set(
                navigationProjects
                  .filter((value) => showArchived || !value.archived)
                  .map((value) => value.group ?? "未分组"),
              ),
            ].map((group) => (
              <details key={group} open>
                <summary>{group}</summary>
                <ul>
                  {navigationProjects
                    .filter((value) => (showArchived || !value.archived) && (value.group ?? "未分组") === group)
                    .map((value) => (
                      <li key={value.id}>
                        <button
                          type="button"
                          className={`project-nav-item ${selectedProject === value.id ? "selected" : ""}`}
                          aria-current={selectedProject === value.id ? "page" : undefined}
                          onClick={() => {
                            navigate({ kind: "project", projectId: value.id, agentId: selectedAgent });
                          }}
                        >
                          {value.name}
                          {value.archived && <small>已归档</small>}
                        </button>
                      </li>
                    ))}
                </ul>
              </details>
            ))}
          </div>
          <label className="project-archive-filter">
            <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />{" "}
            显示归档项目
          </label>
          {projectState.error && (
            <p role="alert" className="form-error">
              {projectState.error}
            </p>
          )}
        </nav>
        <div className="navigation-section">
          <div className="navigation-heading">
            <h2>Agent</h2>
            <Button variant="ghost" size="sm" type="button" disabled={!ready} onClick={beginAgentSetup}>
              新建
            </Button>
          </div>
          {snapshot?.agents.length ? (
            <div className="agent-list">
              {snapshot.agents.map((value) => (
                <button
                  type="button"
                  aria-pressed={selectedAgent === value.id}
                  className={`agent-nav-item ${selectedAgent === value.id ? "selected" : ""}`}
                  key={value.id}
                  onClick={() => {
                    const preserve = [
                      "groups",
                      "devices",
                      "resources",
                      "authorizations",
                      "knowledge",
                      "cron",
                      "engine-configurations",
                      "preferences",
                    ].includes(route.kind);
                    navigate(
                      preserve && route.kind !== "conversation"
                        ? { ...route, agentId: value.id }
                        : selectedProject
                          ? { kind: "project", projectId: selectedProject, agentId: value.id }
                          : { kind: "welcome", agentId: value.id },
                    );
                  }}
                >
                  <span className="agent-avatar" aria-hidden="true">
                    {(value.name ?? "A").slice(0, 1)}
                  </span>
                  <span>
                    <strong>{value.name ?? value.id}</strong>
                    <small>{engineName(value.engine)}</small>
                  </span>
                  {selectedAgent === value.id && <span className="selected-marker" aria-hidden="true" />}
                </button>
              ))}
            </div>
          ) : (
            <p className="nav-empty">还没有 Agent</p>
          )}
        </div>
        {agent && (
          <Button
            type="button"
            variant="ghost"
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
              type="button"
              variant="ghost"
              size="sm"
              disabled={!ready || !agent}
              onClick={() => beginConversation(!!project)}
            >
              新建
            </Button>
          </div>
          {conversations.length ? (
            conversations.map((value) => (
              <button
                type="button"
                aria-current={selectedConversation === value.id && mode === "conversation" ? "page" : undefined}
                className={`conversation-nav-item ${selectedConversation === value.id && mode === "conversation" ? "selected" : ""}`}
                key={value.id}
                onClick={() => {
                  openConversation(value);
                }}
              >
                <svg
                  aria-hidden="true"
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                >
                  <path d="M4 3h8a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H6l-4 2V5a2 2 0 0 1 2-2Z" />
                </svg>
                <span>
                  {value.title ?? "会话"}
                  {selectedProject && (
                    <small className="project-conversation-agent">
                      {snapshot?.agents.find((item) => item.id === value.agentId)?.name ?? value.agentId}
                    </small>
                  )}
                </span>
                {snapshot?.pending.some((request) => request.conversationId === value.id) && (
                  <span className="request-indicator" aria-label="有待处理请求" />
                )}
              </button>
            ))
          ) : (
            <p className="nav-empty">{search ? "没有匹配的会话" : agent ? "创建会话，开始工作" : "先选择一个 Agent"}</p>
          )}
        </div>
      </div>
      <footer className="nav-footer">
        <p role="status">
          <span className={`connection-dot ${ready ? "connected" : ""}`} />
          {status}
        </p>
      </footer>
    </aside>
  );
}

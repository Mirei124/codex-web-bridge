import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { WorkbenchIcon } from "./components/workbench-icon";

import type { WorkbenchShell } from "./use-workbench-shell";

export function WelcomeRoute({ shell }: { shell: WorkbenchShell }) {
  const {
    beginAgentSetup,
    navigationSearch,
    setNavigationSearch,
    showArchived,
    navigate,
    selectedAgent,
    page,
    agent,
    search,
    navigationProjects,
    conversations,
    openConversation,
    beginConversation,
    desktop,
    snapshot,
    refresh,
    ready,
  } = shell;
  return (
    <section className="welcome">
      <div className="welcome-top">
        <Badge variant="outline">{desktop.ownership === "attached" ? "主 Server" : "本机"}</Badge>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            void refresh();
          }}
          disabled={desktop.status === "starting"}
        >
          刷新
        </Button>
      </div>
      <div className="welcome-content">
        <svg
          className="welcome-symbol"
          aria-hidden="true"
          viewBox="0 0 40 40"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <path d="M20 5v30M5 20h30M9.5 9.5l21 21M9.5 30.5l21-21" />
          <circle cx="20" cy="20" r="5" fill="var(--background)" />
        </svg>
        <span className="welcome-eyebrow">你的工作，从这里开始</span>
        <h1>{agent ? (agent.name ?? "Agent") : "开始你的工作"}</h1>
        <p>{agent ? "选择已有会话，或为新的工作开启一段会话。" : "创建一个 Agent，在自己的工作目录中开始会话。"}</p>
        <Button type="button" disabled={!ready} onClick={() => (agent ? beginConversation() : beginAgentSetup())}>
          {agent ? "新建会话" : "创建第一个 Agent"}
        </Button>
        <div className="welcome-search">
          <label htmlFor="welcome-search">查找工作</label>
          <input
            id="welcome-search"
            type="search"
            placeholder="搜索项目与会话标题…"
            value={navigationSearch}
            onChange={(event) => setNavigationSearch(event.target.value)}
          />
          {search && (
            <div className="welcome-search-results" aria-label="标题搜索结果" role="region">
              {navigationProjects
                .filter((value) => showArchived || !value.archived)
                .map((value) => (
                  <Button
                    key={value.id}
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      navigate({ kind: "project", projectId: value.id, agentId: selectedAgent });
                    }}
                  >
                    {value.name}
                    <small>项目</small>
                  </Button>
                ))}
              {conversations.map((value) => (
                <Button key={value.id} type="button" variant="ghost" onClick={() => openConversation(value)}>
                  {value.title ?? "会话"}
                  <small>会话</small>
                </Button>
              ))}
              {!navigationProjects.some((value) => showArchived || !value.archived) && !conversations.length && (
                <p>没有匹配的项目或会话</p>
              )}
            </div>
          )}
        </div>
        <nav className="welcome-shortcuts" aria-label="快捷入口">
          {(
            [
              ["knowledge", "知识库", "浏览工作资料"],
              ["resources", "资源库", "管理 Skills 与 MCP"],
              ["engine-configurations", "引擎配置", "管理应用引擎"],
              ["browser", "浏览器状态", "查看执行设备能力"],
            ] as const
          ).map(([target, label, description]) => (
            <Button
              key={target}
              type="button"
              variant="ghost"
              disabled={!ready}
              onClick={() => {
                page(target);
              }}
            >
              <WorkbenchIcon name={target} />
              <strong>{label}</strong>
              <span>{description}</span>
            </Button>
          ))}
        </nav>
      </div>
      <div className="welcome-footer">
        <span>{desktop.ownership === "attached" ? "工作记录保存在主 Server" : "工作记录保存在本机"}</span>
        <span>{snapshot?.agents.length ?? 0} 个 Agent</span>
      </div>
    </section>
  );
}

import Tag from "@douyinfe/semi-ui/lib/es/tag";
import Input from "@douyinfe/semi-ui/lib/es/input";
import Button from "@douyinfe/semi-ui/lib/es/button";
import { WorkbenchIcon } from "./components/workbench-icon";

import type { WorkbenchShell } from "./use-workbench-shell";

export function WelcomeRoute({ shell }: { shell: WorkbenchShell }) {
  const {
    beginAgentSetup,
    navigationSearch,
    setNavigationSearch,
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
        <Tag type="ghost">{desktop.ownership === "attached" ? "主 Server" : "本机"}</Tag>
        <Button
          htmlType="button"
          theme="borderless"
          type="tertiary"
          size="small"
          onClick={() => {
            void refresh();
          }}
          disabled={desktop.status === "starting"}
        >
          刷新
        </Button>
      </div>
      <div className="welcome-content">
        <WorkbenchIcon name="resources" className="welcome-symbol" />
        <span className="welcome-eyebrow">你的工作，从这里开始</span>
        <h1>{agent ? (agent.name ?? "Agent") : "开始你的工作"}</h1>
        <p>{agent ? "选择已有会话，或为新的工作开启一段会话。" : "创建一个 Agent，在自己的工作目录中开始会话。"}</p>
        <Button
          htmlType="button"
          type="tertiary"
          theme="outline"
          disabled={!ready}
          onClick={() => (agent ? beginConversation() : beginAgentSetup())}
        >
          {agent ? "新建会话" : "创建第一个 Agent"}
        </Button>
        <div className="welcome-search">
          <label htmlFor="welcome-search">查找工作</label>
          <Input
            id="welcome-search"
            type="search"
            placeholder="搜索项目与会话标题…"
            value={navigationSearch}
            onChange={setNavigationSearch}
          />
          {search && (
            <div className="welcome-search-results" aria-label="标题搜索结果" role="region">
              {navigationProjects.map((value) => (
                <Button
                  key={value.id}
                  htmlType="button"
                  theme="borderless"
                  type="tertiary"
                  onClick={() => {
                    navigate({ kind: "project", projectId: value.id, agentId: selectedAgent });
                  }}
                >
                  {value.name}
                  <small>项目</small>
                </Button>
              ))}
              {conversations.map((value) => (
                <Button
                  key={value.id}
                  htmlType="button"
                  theme="borderless"
                  type="tertiary"
                  onClick={() => openConversation(value)}
                >
                  {value.title ?? "会话"}
                  <small>会话</small>
                </Button>
              ))}
              {!navigationProjects.length && !conversations.length && <p>没有匹配的项目或会话</p>}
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
              htmlType="button"
              theme="borderless"
              type="tertiary"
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

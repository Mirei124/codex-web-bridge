import "./layout/welcome.css";
import { Badge } from "./components/ui/badge";
import { Input } from "./components/ui/input";
import { Button } from "./components/ui/button";
import { useId } from "react";
import { WorkbenchIcon } from "./components/workbench-icon";
import { Textarea } from "./components/ui/textarea";
import { useWorkbenchClients } from "./clients-context";

import type { WorkbenchShell } from "./use-workbench-shell";

export function WelcomeRoute({
  shell,
  draft,
  setDraft,
}: {
  shell: WorkbenchShell;
  draft: string;
  setDraft(value: string): void;
}) {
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
    primaryPreferences,
    preferencesState,
  } = shell;
  const { preferencesClient } = useWorkbenchClients();
  const messageId = useId();
  const readError = preferencesState.instanceId === desktop.instanceId ? preferencesState.readError : undefined;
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
            void preferencesClient.refresh();
          }}
          disabled={desktop.status === "starting"}
        >
          刷新
        </Button>
      </div>
      <div className="welcome-content">
        <WorkbenchIcon name="resources" className="welcome-symbol" />
        <h1>新会话</h1>
        {!ready || !primaryPreferences ? (
          <p role={readError ? "alert" : "status"}>
            {readError ?? (!ready ? "等待当前主 Server 就绪…" : "正在读取当前主 Server 的默认设置…")}
          </p>
        ) : (
          <>
            <div className="welcome-setup">
              <p>{agent ? "选择默认 Agent 和目录，即可开始会话。" : "创建并绑定第一个 Agent，即可开始会话。"}</p>
              {primaryPreferences.defaultCwd && (
                <p className="field-hint">默认工作目录 · {primaryPreferences.defaultCwd}</p>
              )}
              <Button type="button" onClick={() => (agent ? page("preferences") : beginAgentSetup())}>
                {agent ? "设置会话默认值" : "创建第一个 Agent"}
              </Button>
            </div>
            {agent && (
              <Button type="button" variant="ghost" onClick={() => beginConversation()}>
                新建会话
              </Button>
            )}
          </>
        )}
        <div className="welcome-search">
          <label htmlFor="welcome-search">查找工作</label>
          <Input
            id="welcome-search"
            type="search"
            placeholder="搜索项目与会话标题…"
            value={navigationSearch}
            onChange={(event) => setNavigationSearch(event.target.value)}
          />
          {search && (
            <div className="welcome-search-results" aria-label="标题搜索结果" role="region">
              {navigationProjects.map((value) => (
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
                <Button
                  key={value.id}
                  type="button"
                  variant="ghost"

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
      {ready && primaryPreferences && (
        <div className="composer welcome-composer">
          <label htmlFor={messageId} className="composer-label">
            第一条消息
          </label>
          <Textarea
            id={messageId}
            placeholder="描述你想完成的工作…"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            aria-describedby={`${messageId}-hint`}
          />
          <div className="composer-footer">
            <span id={`${messageId}-hint`}>完成设置后可发送此草稿。</span>
            <Button type="button" disabled>
              发送
            </Button>
          </div>
        </div>
      )}
      <div className="welcome-footer">
        <span>{desktop.ownership === "attached" ? "工作记录保存在主 Server" : "工作记录保存在本机"}</span>
        <span>{snapshot?.agents.length ?? 0} 个 Agent</span>
      </div>
    </section>
  );
}

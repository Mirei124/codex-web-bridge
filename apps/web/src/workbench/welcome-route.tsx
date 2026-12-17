import "./layout/welcome.css";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { useId } from "react";
import { ArrowUp, Sparkles } from "lucide-react";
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
    page,
    agent,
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
        <div className="welcome-brand" aria-hidden>
          <Sparkles size={19} />
        </div>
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
        {agent && (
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
                <span className="sr-only">{description}</span>
              </Button>
            ))}
          </nav>
        )}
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
              发送 <ArrowUp aria-hidden />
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

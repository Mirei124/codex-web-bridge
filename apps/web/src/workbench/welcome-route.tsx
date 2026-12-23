import { BrandMark } from "./components/ui/status";
import { InputGroupAddon, InputGroupText } from "./components/ui/input-group";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyContent } from "./components/ui/empty";
import { FieldDescription } from "./components/ui/field-description";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { useId } from "react";
import { Sparkles } from "lucide-react";
import { WorkbenchIcon } from "./components/workbench-icon";
import { ComposerField, ComposerSendButton, MessageComposer } from "./components/message-composer";
import { ConversationTranscript } from "./features/messages/transcript";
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
    <section className="welcome conversation-view @container flex min-h-0 min-w-0 flex-1 flex-col overflow-auto px-3 py-2">
      <div className="flex flex-none items-center justify-between gap-2">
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
      <ConversationTranscript active shown label="聊天记录" executions={[]} steering={[]}>
        <Empty className="w-full">
          <EmptyHeader>
            <BrandMark>
              <Sparkles className="size-[var(--brand-icon-large-size)]" />
            </BrandMark>
            <EmptyTitle asChild>
              <h1>新会话</h1>
            </EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            {!ready || !primaryPreferences ? (
              <EmptyDescription role={readError ? "alert" : "status"}>
                {readError ?? (!ready ? "等待当前主 Server 就绪…" : "正在读取当前主 Server 的默认设置…")}
              </EmptyDescription>
            ) : (
              <>
                <div className="flex flex-col items-center gap-2">
                  <EmptyDescription>
                    {agent ? "选择默认 Agent 和目录，即可开始会话。" : "创建并绑定第一个 Agent，即可开始会话。"}
                  </EmptyDescription>
                  {primaryPreferences.defaultCwd && (
                    <FieldDescription>默认工作目录 · {primaryPreferences.defaultCwd}</FieldDescription>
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
              <nav className="flex w-full flex-wrap justify-center gap-1" aria-label="快捷入口">
                {(
                  [
                    ["knowledge", "知识库", "浏览工作资料"],
                    ["resources", "资源库", "管理 Skills 与 MCP"],
                    ["browser", "浏览器状态", "查看执行设备能力"],
                  ] as const
                ).map(([target, label, description]) => (
                  <Button
                    key={target}
                    type="button"
                    variant="ghost"
                    size="sm"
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
          </EmptyContent>
        </Empty>
      </ConversationTranscript>
      {ready && primaryPreferences && (
        <MessageComposer aria-label="开始新会话" onSubmit={(event) => event.preventDefault()}>
          <ComposerField
            id={messageId}
            label="第一条消息"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            aria-describedby={`${messageId}-hint`}
          />
          <InputGroupAddon align="block-end">
            <InputGroupText id={`${messageId}-hint`}>完成设置后可发送此草稿。</InputGroupText>
            <ComposerSendButton label="发送" type="button" disabled />
          </InputGroupAddon>
        </MessageComposer>
      )}
      <div className="flex flex-none flex-wrap justify-between gap-2">
        <FieldDescription>
          {desktop.ownership === "attached" ? "工作记录保存在主 Server" : "工作记录保存在本机"}
        </FieldDescription>
        <FieldDescription>{snapshot?.agents.length ?? 0} 个 Agent</FieldDescription>
      </div>
    </section>
  );
}

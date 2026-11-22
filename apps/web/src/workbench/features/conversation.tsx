import { WorkbenchIcon } from "../components/workbench-icon";
import { MessageActions } from "./traces/message-actions";
import { Effort, TraceDetails, TraceTimeline, useConversationTraces } from "./traces/view";
import type { TraceSource } from "./traces/client";
import { randomId } from "../random-id";
import { useEffect, useRef, useState, useId, type Dispatch, type SetStateAction, type ReactNode } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { Agent, Conversation, StoredExecution, StoredSteering, StoredPendingRequest } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Textarea } from "../components/ui/textarea";
import { Label } from "../components/ui/label";
import { useAction } from "../use-workbench";

export const executionLabels: Record<StoredExecution["status"], string> = {
  queued: "等待执行",
  running: "正在执行",
  retrying: "正在重试",
  completed: "已完成",
  failed: "执行失败",
  cancelled: "已取消",
  unknown: "需要核对",
  paused: "已暂停",
};
export function ConversationView({
  bridge,
  agent,
  conversation,
  executions,
  canSend,
  canChangeDirectory,
  canSteer = agent.engine === "codex",
  canReconcile = agent.engine === "codex",
  agentBlocked,
  executionOptionsControl,
  executionOptionsBlocked = false,
  steering = [],
  onChangeDirectory,
  draft,
  headingLevel = 1,
  steeringDraft,
  sendErrorResetKey,
  workspaceControl,
  traceSource,
  traceReady = true,
  pending = [],
}: {
  bridge: Pick<DesktopBridge, "steerMessage" | "snapshot"> & {
    sendMessage: (input: Parameters<DesktopBridge["sendMessage"]>[0]) => Promise<unknown>;
  } & Partial<Pick<DesktopBridge, "chooseDirectory" | "changeDirectory">>;
  agent: Agent;
  conversation: Conversation;
  executions: StoredExecution[];
  canSend: boolean;
  canChangeDirectory: boolean;
  canSteer?: boolean;
  canReconcile?: boolean;
  agentBlocked: boolean;
  executionOptionsControl?: ReactNode;
  executionOptionsBlocked?: boolean;
  steering?: StoredSteering[];
  sendErrorResetKey?: number;
  onChangeDirectory?: () => Promise<void>;
  headingLevel?: 1 | 2;
  workspaceControl?: ReactNode;
  traceSource?: TraceSource;
  traceReady?: boolean;
  pending?: StoredPendingRequest[];
  draft?: { text: string; set: Dispatch<SetStateAction<string>> };
  steeringDraft?: {
    value?: { id: string; input: string };
    set: Dispatch<SetStateAction<{ id: string; input: string } | undefined>>;
  };
}) {
  const fieldId = useId();
  const [tab, setTab] = useState<"messages" | "traces">("messages");
  const composer = useRef<HTMLTextAreaElement>(null);
  const { state: traceState, client: traceClient } = useConversationTraces(traceSource, conversation.id, traceReady);
  const quote = (text: string) => {
    setMessage(
      (current) =>
        `${current ? current + "\n\n" : ""}${text
          .split("\n")
          .map((line) => "> " + line)
          .join("\n")}\n\n`,
    );
    composer.current?.focus();
  };

  const [localMessage, setLocalMessage] = useState("");
  const message = draft?.text ?? localMessage;
  const setMessage = draft?.set ?? setLocalMessage;
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const { run, busy, error, clearError } = useAction();
  useEffect(() => {
    clearError();
  }, [sendErrorResetKey, clearError]);
  const blocked = agentBlocked;
  const directoryAction = useAction();
  const steerAction = useAction();
  const [localSteer, setLocalSteer] = useState<{ id: string; input: string }>();
  const unconfirmedSteer = steeringDraft ? steeringDraft.value : localSteer;
  const setUnconfirmedSteer = steeringDraft?.set ?? setLocalSteer;
  const namingOwnsSlot = !!conversation.titleGeneration && !conversation.titleGeneration.stopConfirmed;
  const target = namingOwnsSlot ? undefined : executions.find((item) => item.status === "running" && item.nativeTurnId);
  const unfinished = executions.some((item) => !["completed", "failed", "cancelled"].includes(item.status));
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    const element = scroll.current;
    if (element && follow.current) element.scrollTop = element.scrollHeight;
  }, [executions]);
  return (
    <section className="conversation-view">
      <header className="workspace-header">
        <div>
          <Heading>{conversation.title ?? "会话"}</Heading>
          <p title={conversation.cwd}>{conversation.cwd}</p>
          {conversation.titleGeneration?.state === "running" && <p role="status">正在整理名称（独立辅助调用）</p>}
          {conversation.titleGeneration?.state === "unknown" && !conversation.titleGeneration.stopConfirmed && (
            <p role="status">名称辅助进程收尾待核对</p>
          )}
          {conversation.titleGeneration?.stopConfirmed &&
            ["failed", "unknown", "cancelled"].includes(conversation.titleGeneration.state) && (
              <p className="muted">自动名称未更新，可手动改名。</p>
            )}
        </div>
        <div className="conversation-header-actions">
          <Button
            type="button"
            variant="ghost"
            aria-label={directoryAction.busy ? "选择目录中…" : "切换目录"}
            disabled={!canChangeDirectory || unfinished || directoryAction.busy}
            title={unfinished ? "请等待未完成的执行结束后切换" : "保留当前会话并切换工作目录"}
            onClick={() =>
              void directoryAction.run(async () => {
                if (onChangeDirectory) return onChangeDirectory();
                const cwd = await bridge.chooseDirectory?.();
                if (cwd) await bridge.changeDirectory?.({ conversationId: conversation.id, cwd });
              })
            }
          >
            <WorkbenchIcon name="folder" />
            <span className="rail-label">{directoryAction.busy ? "选择目录中…" : "切换目录"}</span>
          </Button>
          {workspaceControl}
        </div>
      </header>
      {unconfirmedSteer && (
        <div role="alert" className="form-error">
          <p>追加确认中断，请先核对记录，不要重复追加：{unconfirmedSteer.input}</p>
          <p>继续会话不会取消原生操作，也不表示追加成功；已记录的未知结果仍保留供核对。</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={steerAction.busy}
            onClick={() => {
              const abandoned = unconfirmedSteer.input;
              setMessage((current) => (current === abandoned ? "" : current));
              setUnconfirmedSteer(undefined);
            }}
          >
            不再重发此条，继续会话
          </Button>
        </div>
      )}
      {directoryAction.error && (
        <p role="alert" className="execution-error">
          {directoryAction.error}
        </p>
      )}
      {unfinished && <p className="muted">执行结束后可切换目录，会话记录将保留。</p>}
      <div className="conversation-tabs" role="tablist" aria-label="会话视图">
        {(["messages", "traces"] as const).map((value) => (
          <button
            type="button"
            role="tab"
            key={value}
            id={`${fieldId}-${value}-tab`}
            aria-selected={tab === value}
            tabIndex={tab === value ? 0 : -1}
            onClick={() => setTab(value)}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? "messages"
                  : event.key === "End"
                    ? "traces"
                    : value === "messages"
                      ? "traces"
                      : "messages";
              setTab(next);
              document.getElementById(`${fieldId}-${next}-tab`)?.focus();
            }}
          >
            {value === "messages" ? "对话" : "轨迹"}
          </button>
        ))}
      </div>
      {tab === "traces" ? (
        <div className="message-scroll" role="tabpanel" tabIndex={0} aria-labelledby={`${fieldId}-traces-tab`}>
          <TraceTimeline
            executions={executions}
            agent={agent}
            state={traceState}
            pending={pending}
            title={conversation.titleGeneration}
            refresh={() => void traceClient?.refresh()}
            more={() => void traceClient?.loadMore()}
          />
        </div>
      ) : (
        <div className="conversation-message-panel" role="tabpanel" aria-labelledby={`${fieldId}-messages-tab`}>
          <div
            className="message-scroll"
            role="region"
            tabIndex={0}
            ref={scroll}
            onScroll={() => {
              const element = scroll.current;
              if (element) follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 90;
            }}
            aria-label="会话消息"
          >
            {traceState.error && (
              <p className="form-error" role="alert">
                {traceState.error}
              </p>
            )}
            {traceState.limited && <p className="muted">部分轨迹已省略，可在轨迹页只读核对。</p>}
            {executions.length === 0 && (
              <div className="conversation-empty">
                <div className="agent-mark">{(agent.name ?? "A").slice(0, 1)}</div>
                <h2>与 {agent.name ?? "Agent"} 开始工作</h2>
                <p>发送消息，工作记录会保存在这个会话中。</p>
              </div>
            )}
            {executions.map((execution, round) => (
              <article className="exchange" key={execution.id}>
                <div
                  className={`message ${execution.origin?.kind === "browser-continuation" ? "system-message" : "user-message"}`}
                >
                  <span className="speaker">
                    {execution.origin?.kind === "browser-continuation" ? "系统通知" : "你"}
                  </span>
                  <div className="message-text">
                    {execution.origin?.kind === "browser-continuation" ? "人工接管已完成，继续原任务" : execution.input}
                  </div>
                  {!execution.origin && (
                    <MessageActions text={execution.input} label={`第${round + 1}轮用户消息`} quote={quote} />
                  )}
                </div>
                <div className="message agent-message">
                  <div className="speaker-row">
                    <span className="speaker">{agent.name ?? "Agent"}</span>
                    <span className={`execution-status status-${execution.status}`}>
                      {executionLabels[execution.status]}
                    </span>
                  </div>
                  <Effort agent={agent} execution={execution} />
                  {execution.output && (
                    <MessageActions text={execution.output} label={`第${round + 1}轮助手消息`} quote={quote} />
                  )}
                  {execution.output ? (
                    <div className="message-text">{execution.output}</div>
                  ) : ["running", "retrying"].includes(execution.status) ? (
                    <p className="muted" role="status">
                      正在处理…
                    </p>
                  ) : null}
                  <TraceDetails
                    items={traceState.items
                      .filter((row) => row.item.executionId === execution.id)
                      .map((row) => row.item)}
                  />
                  {steering
                    .filter((item) => item.executionId === execution.id)
                    .map((item) => (
                      <div className="message steering-message" key={item.id}>
                        <span className="speaker">你 · 追加到当前回合</span>
                        <div className="message-text">{item.input}</div>
                        <MessageActions text={item.input} label={`第${round + 1}轮追加消息`} quote={quote} />
                        <p className="muted">
                          {
                            {
                              sending: "正在追加…",
                              accepted: "引擎已接受，按原生时机处理",
                              rejected: "未追加",
                              unknown: "追加结果未知，请勿自动重发",
                            }[item.state]
                          }
                        </p>
                        {item.error && <p className="execution-error">{item.error}</p>}
                      </div>
                    ))}
                  {execution.error && <p className="execution-error">{execution.error}</p>}
                </div>
              </article>
            ))}
          </div>
        </div>
      )}
      <form
        className="composer"
        aria-label="发送消息"
        onSubmit={(event) => {
          event.preventDefault();
          if (!message.trim() || !canSend || blocked || executionOptionsBlocked || unconfirmedSteer) return;
          const text = message;
          follow.current = true;
          void run(async () => {
            await bridge.sendMessage({ id: randomId(), conversationId: conversation.id, input: text });
            setMessage((current) => (current === text ? "" : current));
          });
        }}
      >
        <Label className="composer-label" htmlFor={`${fieldId}-message`}>
          消息
        </Label>
        <Textarea
          ref={composer}
          id={`${fieldId}-message`}
          name="message"
          rows={2}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          placeholder="描述你想完成的工作…"
          maxLength={1_000_000}
          required
          aria-describedby={`${fieldId}-hint`}
          disabled={!canSend || blocked}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        {steerAction.error && (
          <p role="alert" className="form-error">
            {steerAction.error}
          </p>
        )}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {!canSteer && agent.engine === "claude" && (
          <p className="field-hint">Claude 暂不支持在运行回合中追加消息。普通消息仍按顺序执行。</p>
        )}
        <div className="composer-footer">
          <span id={`${fieldId}-hint`}>
            {blocked
              ? namingOwnsSlot
                ? conversation.titleGeneration?.canRetryStop
                  ? "名称辅助调用收尾未确认，请在右侧重试停止。"
                  : "名称辅助调用缺少停止证明，Agent 保持待核对。"
                : canReconcile
                  ? "先在右侧核对未确认的执行，再继续工作。"
                  : "当前引擎暂不能核对未知执行，Agent 仍保持暂停。"
              : "Enter 发送，Shift+Enter 换行"}
          </span>
          {target && canSteer && (
            <Button
              type="button"
              variant="outline"
              disabled={
                !!unconfirmedSteer ||
                steerAction.busy ||
                busy ||
                !canSend ||
                blocked ||
                executionOptionsBlocked ||
                !message.trim()
              }
              onClick={() =>
                void steerAction.run(async () => {
                  const text = message;
                  const id = randomId();
                  let result: StoredSteering | undefined;
                  let uncertainFailure: unknown;
                  try {
                    result = await bridge.steerMessage({
                      id,
                      conversationId: conversation.id,
                      executionId: target.id,
                      attempt: target.attempts,
                      nativeTurnId: target.nativeTurnId!,
                      input: text,
                    });
                  } catch (failure) {
                    const status =
                      failure && typeof failure === "object" && "statusCode" in failure
                        ? failure.statusCode
                        : undefined;
                    if (typeof status === "number" && status >= 400 && status < 500) throw failure;
                    uncertainFailure = failure;
                    setUnconfirmedSteer({ id, input: text });
                    try {
                      result = (await bridge.snapshot()).steering.find((item) => item.id === id);
                    } catch {
                      /* Keep this precise intent blocked until its recorded result can be inspected. */
                    }
                  }
                  if (result?.state === "accepted") {
                    setUnconfirmedSteer(undefined);
                    setMessage((current) => (current === text ? "" : current));
                  } else if (result?.state === "rejected") {
                    setUnconfirmedSteer(undefined);
                    throw new Error(result.error ?? "引擎未接受追加，请修改后再试。");
                  } else {
                    setUnconfirmedSteer({ id, input: text });
                    throw (
                      uncertainFailure ?? new Error(result?.error ?? "追加结果尚未确认，请先核对记录，不要重复发送。")
                    );
                  }
                })
              }
            >
              追加到当前回合
            </Button>
          )}
          {executionOptionsControl}
          <Button
            type="submit"
            disabled={!!unconfirmedSteer || busy || steerAction.busy || !canSend || blocked || executionOptionsBlocked}
          >
            {busy ? "正在提交…" : "发送"}
          </Button>
        </div>
      </form>
    </section>
  );
}

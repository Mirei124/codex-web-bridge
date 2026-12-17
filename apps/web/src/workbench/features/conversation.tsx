import "../components/message-composer.css";
import { ArrowUp, FolderPlus, Paperclip, Square } from "lucide-react";
import { IconButton } from "../components/ui/icon-button";
import { PanelHeader } from "../components/panel";
import "./conversation.css";
import type { PreviewAddressSource } from "./messages/preview-addresses";
import { acceptClientImages, ComposerImages, type ComposerImageControls } from "./conversation-images/view";
import { PathMentionResults, PathReferenceBlocks, usePathMention, type PathSearch } from "./path-references/mention";
import { PinnedKnowledgePicker, type ReadPinnedKnowledge } from "./knowledge/pinned-picker";
import type { ReadKnowledgeReference } from "./knowledge/conversation-references";
import type { PathReference } from "./path-references/paths";
import { BrowserTakeoverCards } from "./pending/takeover-card";
import { useSyncExternalStore } from "react";
import type { ConversationPaneClient } from "./conversation/pane-client";
import { ConversationIntentStatus } from "./conversation/intent-status";
import { ConversationTranscript } from "./messages/transcript";
import { PendingRequest } from "./requests";
import { requestKey } from "./pending/target";
import { ConfigurationConflictCard } from "./pending/conflict-card";
import { TraceTimeline, useConversationTraces } from "./traces/view";
import type { TraceSource } from "./traces/client";
import { randomId } from "../random-id";
import { useEffect, useRef, useState, useId, type Dispatch, type SetStateAction, type ReactNode } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { Agent, Conversation, StoredExecution, StoredSteering, StoredPendingRequest } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Textarea as NativeTextarea } from "../components/ui/textarea";
import { Label } from "../components/ui/label";
import { useAction } from "../use-workbench";

const noSubmission = () => undefined;
const noSubmissionSubscription = () => () => {};

export { executionLabels } from "./execution-labels";
export function ConversationView({
  bridge,
  agent,
  conversation,
  projectLabel,
  executions,
  canSend,
  offline = false,
  canStartInOtherDirectory,
  canSteer = agent.engine === "codex",
  canReconcile = agent.engine === "codex",
  agentBlocked,
  executionOptionsControl,
  intentClient,
  accessibleName,
  readingActive = true,
  previewAddresses,
  markRead,
  requestSource,
  responseOwner,
  respondRequest,
  requestReady = true,
  executionOptionsBlocked = false,
  steering = [],
  onStartInOtherDirectory,
  onContinueConfiguration,
  onCancelExecution,
  draft,
  pathReferences,
  knowledgeReferences,
  images,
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
  };
  agent: Agent;
  conversation: Conversation;
  projectLabel?: { name: string; archived?: boolean; open(): void };
  executions: StoredExecution[];
  canSend: boolean;
  offline?: boolean;
  canStartInOtherDirectory: boolean;
  canSteer?: boolean;
  canReconcile?: boolean;
  agentBlocked: boolean;
  intentClient?: ConversationPaneClient;
  accessibleName?: string;
  readingActive?: boolean;
  previewAddresses?: PreviewAddressSource;
  markRead?(through: number): Promise<void>;
  requestSource?: string;
  responseOwner?: object;
  respondRequest?: DesktopBridge["respond"];
  requestReady?: boolean;
  executionOptionsControl?: ReactNode;
  executionOptionsBlocked?: boolean;
  steering?: StoredSteering[];
  sendErrorResetKey?: number;
  onContinueConfiguration?: (id: string) => Promise<void>;
  onCancelExecution?(execution: StoredExecution): Promise<unknown>;
  onStartInOtherDirectory?: () => Promise<void>;
  headingLevel?: 1 | 2;
  workspaceControl?: ReactNode;
  traceSource?: TraceSource;
  traceReady?: boolean;
  pending?: StoredPendingRequest[];
  images?: ComposerImageControls;
  knowledgeReferences?: {
    values: readonly string[];
    remove(path: string): void;
    read?: ReadKnowledgeReference;
    pinned?: ReadPinnedKnowledge;
    addPinned?(path: string): boolean;
  };
  pathReferences?: {
    search?: PathSearch;
    values: readonly PathReference[];
    add(reference: PathReference, text: string): void;
    remove(path: string): void;
  };
  draft?: { text: string; set: Dispatch<SetStateAction<string>> };
  steeringDraft?: {
    value?: { id: string; input: string };
    set: Dispatch<SetStateAction<{ id: string; input: string } | undefined>>;
  };
}) {
  const fieldId = useId();
  const [traceFocus, setTraceFocus] = useState<string>();
  const [tab, setTab] = useState<"messages" | "traces">("messages");
  const composer = useRef<HTMLTextAreaElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const { state: traceState, client: traceClient } = useConversationTraces(traceSource, conversation.id, traceReady);
  const quote = (text: string) => {
    setMessage(
      (current) =>
        `${current ? current + "\n\n" : ""}${text
          .split("\n")
          .map((line) => "> " + line)
          .join("\n")}\n\n`,
    );
    composer.current?.focus({ preventScroll: true });
  };

  const [localMessage, setLocalMessage] = useState("");
  const message = draft?.text ?? localMessage;
  const setMessage = draft?.set ?? setLocalMessage;
  const pathPicker = usePathMention(pathReferences?.search);
  const hasImages = !!images?.values.length;
  const hasKnowledge = !!knowledgeReferences?.values.length;
  const hasMessage = !!message.trim() || !!pathReferences?.values.length || hasImages || hasKnowledge;
  const [imageError, setImageError] = useState<string>();
  const imageRecovery = useAction();
  const addImages = (files: Iterable<File>) => {
    if (images) setImageError(acceptClientImages(files, images.add));
  };
  const closePathPicker = () => {
    pathPicker.close();
    composer.current?.focus({ preventScroll: true });
  };
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const { run, busy: localBusy, error: localError, clearError } = useAction();
  const submission = useSyncExternalStore(
    intentClient?.subscribe ?? noSubmissionSubscription,
    intentClient?.getSnapshot ?? noSubmission,
  );
  const submissionBlocked = !!submission?.pending || !!submission?.busy;
  const busy = intentClient ? !!submission?.busy : localBusy;
  const error = intentClient ? submission?.error : localError;
  useEffect(() => {
    clearError();
  }, [sendErrorResetKey, clearError]);
  const blocked = agentBlocked;
  const directoryAction = useAction();
  const steerAction = useAction();
  const cancelAction = useAction();
  const [localSteer, setLocalSteer] = useState<{ id: string; input: string }>();
  const unconfirmedSteer = steeringDraft ? steeringDraft.value : localSteer;
  const setUnconfirmedSteer = steeringDraft?.set ?? setLocalSteer;
  const namingOwnsSlot = !!conversation.titleGeneration && !conversation.titleGeneration.stopConfirmed;
  const target = namingOwnsSlot ? undefined : executions.find((item) => item.status === "running" && item.nativeTurnId);
  const running = namingOwnsSlot ? undefined : executions.find((item) => item.status === "running");
  const queue = executions.filter((item) => item.status === "queued");
  const canCancel = !!onCancelExecution && readingActive && requestReady && !offline && !cancelAction.busy;
  const cancel = (execution: StoredExecution) =>
    void cancelAction.run(async () => {
      await onCancelExecution?.(execution);
    });
  const viewTabs = (
    <div className="segmented-control" role="tablist" aria-label="会话视图">
      {(["messages", "traces"] as const).map((value) => (
        <button
          type="button"
          role="tab"
          key={value}
          id={`${fieldId}-${value}-tab`}
          aria-selected={tab === value}
          tabIndex={tab === value ? 0 : -1}
          onClick={() => {
            setTraceFocus(undefined);
            setTab(value);
          }}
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
            setTraceFocus(undefined);
            setTab(next);
            event.currentTarget.ownerDocument.getElementById(`${fieldId}-${next}-tab`)?.focus();
          }}
        >
          {value === "messages" ? "对话" : "轨迹"}
        </button>
      ))}
    </div>
  );
  return (
    <section className="conversation-view">
      <PanelHeader
        className="conversation-header"
        actions={
          <div className="conversation-header-actions">
            {viewTabs}
            <IconButton
              label="在其他目录新建会话"
              icon={<FolderPlus />}
              disabled={!canStartInOtherDirectory || !onStartInOtherDirectory || directoryAction.busy}
              onClick={() => onStartInOtherDirectory && void directoryAction.run(onStartInOtherDirectory)}
            />
            {workspaceControl}
          </div>
        }
      >
        <Heading>{conversation.title ?? "会话"}</Heading>
        <div className="conversation-identity">
          {projectLabel && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="项目概览"
              title={projectLabel.name}
              onClick={projectLabel.open}
            >
              {projectLabel.name}
              {projectLabel.archived ? " · 已归档" : ""}
            </Button>
          )}
          <span title={conversation.cwd}>
            工作目录 · {conversation.cwd.split("/").filter(Boolean).slice(-2).join("/") || conversation.cwd}
          </span>
        </div>
        {conversation.titleGeneration?.state === "running" && <p role="status">正在整理名称（独立辅助调用）</p>}
        {conversation.titleGeneration?.state === "unknown" && !conversation.titleGeneration.stopConfirmed && (
          <p role="status">名称辅助进程收尾待核对</p>
        )}
        {conversation.titleGeneration?.stopConfirmed &&
          ["failed", "unknown", "cancelled"].includes(conversation.titleGeneration.state) && (
            <p className="muted">
              {conversation.titleGeneration.state === "failed" && conversation.titleSource === "automatic"
                ? "已按首条成功回复对应的请求生成简短名称。"
                : "自动名称未更新，可手动改名。"}
              {conversation.titleGeneration.error && ` ${conversation.titleGeneration.error}`}
            </p>
          )}
      </PanelHeader>
      <BrowserTakeoverCards source={requestSource} active={readingActive} conversationId={conversation.id} />
      {executions
        .filter((item) => item.status === "configuration-blocked")
        .map((item) => (
          <ConfigurationConflictCard
            key={item.id}
            execution={item}
            source={requestSource}
            active={readingActive}
            offline={offline}
            onContinue={onContinueConfiguration}
            onEditImages={
              item.configurationConflict === "unsupported-images" && images?.recover && readingActive && !offline
                ? () => images.recover!(item)
                : undefined
            }
          />
        ))}
      {respondRequest && pending.some((request) => request.state !== "resolved") && (
        <section
          className="conversation-native-requests"
          aria-label={accessibleName ? `待处理请求 · ${accessibleName}` : "本会话待处理请求"}
        >
          {pending
            .filter((request) => request.state !== "resolved")
            .map((request) => (
              <PendingRequest
                key={requestKey(request)}
                bridge={{ respond: respondRequest }}
                request={request}
                disabled={!readingActive || !requestReady || offline}
                agent={agent}
                conversation={conversation}
                source={requestSource}
                responseOwner={responseOwner}
                focusRequest={readingActive}
                offline={offline}
              />
            ))}
        </section>
      )}
      {intentClient && <ConversationIntentStatus client={intentClient} />}
      {!intentClient && unconfirmedSteer && (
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
      {tab === "traces" && (
        <div
          className="conversation-trace-panel"
          role="tabpanel"
          tabIndex={0}
          aria-labelledby={`${fieldId}-traces-tab`}
        >
          <TraceTimeline
            executions={executions}
            agent={agent}
            label={accessibleName ? `调用轨迹 · ${accessibleName}` : "调用轨迹"}
            state={traceState}
            pending={pending}
            steering={steering}
            title={conversation.titleGeneration}
            focusedEvent={traceFocus}
            refresh={() => void traceClient?.refresh()}
            more={() => void traceClient?.loadMore()}
          />
        </div>
      )}
      <ConversationTranscript
        active={readingActive}
        agent={agent}
        reading={conversation.reading}
        markRead={markRead}
        shown={tab === "messages"}
        label={accessibleName ? `会话消息 · ${accessibleName}` : "会话消息"}
        tabId={`${fieldId}-messages-tab`}
        executions={executions}
        traceItems={traceState.items}
        steering={steering}
        readImage={images?.read}
        previewAddresses={previewAddresses}
        readKnowledge={knowledgeReferences?.read}
        recoverImage={
          images?.recover && readingActive && !offline
            ? (execution) => void imageRecovery.run(() => images.recover!(execution))
            : undefined
        }
        quote={quote}
        onTrace={(key) => {
          setTraceFocus(key);
          setTab("traces");
        }}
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
      </ConversationTranscript>
      {tab === "messages" && (running || queue.length > 0) && (
        <section className="conversation-queue" aria-label="当前执行与排队">
          {running && (
            <div className="conversation-running">
              <span role="status">
                <i className="connection-dot connected" aria-hidden /> 执行中
              </span>
              <IconButton
                icon={<Square />}
                label="停止当前执行"
                disabled={!canCancel}
                onClick={() => cancel(running)}
              />
            </div>
          )}
          {queue.length > 0 && (
            <details>
              <summary>{queue.length} 条消息排队中</summary>
              <p className="field-hint">取消时若任务已经开始，也会停止该任务。</p>
              <ul>
                {queue.map((item) => (
                  <li key={item.id}>
                    <span>{item.input}</span>
                    <Button type="button" size="sm" variant="ghost" disabled={!canCancel} onClick={() => cancel(item)}>
                      取消任务
                    </Button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {cancelAction.error && (
            <p className="form-error" role="alert">
              {cancelAction.error}
            </p>
          )}
        </section>
      )}
      <form
        className="composer message-composer-card"
        hidden={tab !== "messages"}
        aria-label={accessibleName ? `发送消息 · ${accessibleName}` : "发送消息"}
        onDragOver={(event) => {
          if (images && event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDrop={(event) => {
          if (!images || !event.dataTransfer.files.length) return;
          event.preventDefault();
          addImages(event.dataTransfer.files);
        }}
        onPaste={(event) => {
          if (!images || !event.clipboardData.files.length) return;
          if (!event.clipboardData.getData("text/plain")) event.preventDefault();
          addImages(event.clipboardData.files);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!hasMessage || !canSend || blocked || executionOptionsBlocked || unconfirmedSteer || submissionBlocked)
            return;
          if (intentClient) {
            void intentClient.submit("send");
            return;
          }
          const text = message;
          void run(async () => {
            await bridge.sendMessage({ id: randomId(), conversationId: conversation.id, input: text });
            setMessage((current) => (current === text ? "" : current));
          });
        }}
      >
        <Label className="composer-label" htmlFor={`${fieldId}-message`}>
          消息
        </Label>
        <NativeTextarea
          ref={composer}
          id={`${fieldId}-message`}
          name="message"
          rows={2}
          value={message}
          onChange={(event) => {
            setMessage(event.target.value);
            pathPicker.update(event.target.value, event.target.selectionStart);
          }}
          placeholder="描述你想完成的工作…"
          maxLength={1_000_000}
          required={!pathReferences?.values.length && !hasImages && !hasKnowledge}
          aria-controls={pathPicker.match ? `${fieldId}-path-results` : undefined}
          aria-describedby={`${fieldId}-hint`}
          disabled={!offline && (!canSend || blocked)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (pathPicker.match && event.key === "Escape") {
              event.preventDefault();
              pathPicker.close();
              return;
            }
            if (pathPicker.match && (event.key === "ArrowDown" || (event.key === "Enter" && !event.shiftKey))) {
              event.preventDefault();
              pathPicker.focusFirst();
              return;
            }
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        {pathReferences && (
          <>
            <PathMentionResults
              id={`${fieldId}-path-results`}
              picker={pathPicker}
              select={(reference, match) => {
                pathReferences.add(reference, message.slice(0, match.start) + message.slice(match.end));
                closePathPicker();
                requestAnimationFrame(() => composer.current?.setSelectionRange(match.start, match.start));
              }}
              cancel={closePathPicker}
            />
            <PathReferenceBlocks references={pathReferences.values} remove={pathReferences.remove} />
          </>
        )}
        {hasKnowledge && (
          <ul className="path-reference-blocks" aria-label="草稿的知识库引用">
            {knowledgeReferences?.values.map((path) => (
              <li key={path}>
                <span>知识库 · {path}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"

                  aria-label={`移除知识库引用 ${path}`}
                  onClick={() => knowledgeReferences.remove(path)}
                >
                  移除
                </Button>
              </li>
            ))}
          </ul>
        )}
        {images && <ComposerImages controls={images} />}
        {imageRecovery.error && <p role="alert">{imageRecovery.error}</p>}
        {imageError && (
          <p className="form-error" role="alert">
            {imageError}
          </p>
        )}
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
          <div className="conversation-composer-tools">
            {images && (
              <>
                <input
                  ref={imageInput}
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp"
                  multiple
                  hidden
                  onChange={(event) => {
                    if (event.currentTarget.files) addImages(event.currentTarget.files);
                    event.currentTarget.value = "";
                  }}
                />
                <IconButton
                  className="composer-icon"
                  icon={<Paperclip />}
                  label="添加图片"
                  onClick={() => imageInput.current?.click()}
                />
              </>
            )}
            {knowledgeReferences?.pinned && knowledgeReferences.addPinned && (
              <PinnedKnowledgePicker
                key={JSON.stringify([conversation.id, conversation.projectId, agent.id])}
                read={knowledgeReferences.pinned}
                add={knowledgeReferences.addPinned}
              />
            )}
            {executionOptionsControl}
          </div>
          <div className="conversation-composer-actions">
            {target && canSteer && (
              <Button
                type="button"
                variant="outline"

                disabled={
                  submissionBlocked ||
                  !!unconfirmedSteer ||
                  steerAction.busy ||
                  busy ||
                  !canSend ||
                  blocked ||
                  executionOptionsBlocked ||
                  !hasMessage ||
                  hasImages ||
                  hasKnowledge
                }
                onClick={() => {
                  if (intentClient) {
                    void intentClient.submit("steer", {
                      executionId: target.id,
                      attempt: target.attempts,
                      nativeTurnId: target.nativeTurnId!,
                    });
                    return;
                  }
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
                  });
                }}
              >
                追加到当前回合
              </Button>
            )}
            <Button
              type="submit"
              size="sm"
              disabled={
                submissionBlocked ||
                !!unconfirmedSteer ||
                busy ||
                steerAction.busy ||
                !canSend ||
                blocked ||
                executionOptionsBlocked
              }
            >
              {busy
                ? "正在提交…"
                : images?.values.some((image) => image.kind === "upload" && image.error)
                  ? "重试图片并发送"
                  : "发送"}
              <ArrowUp aria-hidden />
            </Button>
          </div>
        </div>
        <span id={`${fieldId}-hint`}>
          {blocked
            ? namingOwnsSlot
              ? conversation.titleGeneration?.canRetryStop
                ? "名称辅助调用收尾未确认，请打开活动与审批重试停止。"
                : "名称辅助调用缺少停止证明，Agent 保持待核对。"
              : canReconcile
                ? "先打开活动与审批，核对未确认的执行，再继续工作。"
                : "当前引擎暂不能核对未知执行，Agent 仍保持暂停。"
            : offline
              ? "设备离线，草稿仅保留在当前工作台。重连后请手动发送。"
              : pathReferences?.search
                ? "Enter 发送，Shift+Enter 换行，@ 查找路径"
                : "Enter 发送，Shift+Enter 换行"}
        </span>
      </form>
    </section>
  );
}

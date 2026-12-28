import { TextComposerEditor } from "../components/text-composer-editor";
import type { ComposerEditorHandle } from "../components/composer-editor";
import { ComposerActivityList } from "../components/ui/composer-activity";
import { StatusDot } from "../components/ui/status";
import { AttachmentGroup, AttachmentShelf } from "../components/ui/attachment";
import { InputGroupAddon, InputGroupText } from "../components/ui/input-group";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../components/ui/tabs";
import { ActionTooltip } from "../components/ui/action-tooltip";
import { TruncatedButton } from "../components/ui/truncated-button";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from "../components/ui/empty";
import { FieldDescription } from "../components/ui/field-description";
import { MessageNotice } from "../components/ui/message";
import {
  Confirmation,
  ConfirmationActions,
  ConfirmationText,
  ConfirmationDisclosure,
  ConfirmationSummary,
} from "../components/ui/confirmation";
import { AgentAvatar } from "./agent-profile";
import { DropdownMenuItem } from "../components/ui/dropdown-menu";
import { ComposerSendButton, ComposerShortcutHint, MessageComposer } from "../components/message-composer";
import { CornerUpRight, FolderPlus, Square } from "lucide-react";
import { IconButton } from "../components/ui/icon-button";
import { PanelHeader } from "../components/ui/panel";
import type { PreviewAddressSource } from "./messages/preview-addresses";
import {
  acceptClientImages,
  ComposerImageButton,
  ComposerImages,
  type ComposerImageControls,
} from "./conversation-images/view";
import { ComposerMentionFloating } from "../components/composer-floating";
import {
  PathMentionResults,
  PathReferenceBlocks,
  ReferenceAttachment,
  usePathMention,
  type PathSearch,
} from "./path-references/mention";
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
import { traceDuration } from "./traces/details";
import type { TraceSource } from "./traces/client";
import { randomId } from "../random-id";
import { useEffect, useRef, useState, useId, type Dispatch, type SetStateAction, type ReactNode } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { Agent, Conversation, StoredExecution, StoredSteering, StoredPendingRequest } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { useAction } from "../use-workbench";

const noSubmission = () => undefined;
const noSubmissionSubscription = () => () => {};

function CurrentAttemptTime({ startedAt }: { startedAt: string }) {
  const start = Date.parse(startedAt);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!Number.isFinite(start)) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [start]);
  return Number.isFinite(start) ? (
    <FieldDescription>本轮已运行 {traceDuration(Math.max(0, now - start))}</FieldDescription>
  ) : null;
}

export { executionLabels } from "./execution-labels";
export function ConversationView({
  bridge,
  preparePresentation,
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
  renderTitleMenu,
  traceSource,
  traceReady = true,
  pending = [],
}: {
  bridge: Pick<DesktopBridge, "steerMessage" | "snapshot"> & {
    sendMessage: (input: Parameters<DesktopBridge["sendMessage"]>[0]) => Promise<unknown>;
  };
  preparePresentation?: () => Promise<() => void>;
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
  onStartInOtherDirectory?: (invoker?: HTMLElement) => Promise<void>;
  headingLevel?: 1 | 2;
  renderTitleMenu?: (directoryItem: ReactNode) => ReactNode;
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
  const composer = useRef<ComposerEditorHandle>(null);
  const titleActions = useRef<HTMLDivElement>(null);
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
  const pathPicker = usePathMention(readingActive && tab === "messages" ? pathReferences?.search : undefined);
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
    composer.current?.closeSuggestion();
    composer.current?.focus();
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
    <TabsList aria-label="会话视图">
      <TabsTrigger value="messages">对话</TabsTrigger>
      <TabsTrigger value="traces">轨迹</TabsTrigger>
    </TabsList>
  );
  const activity =
    readingActive && tab === "messages" && (running || queue.length > 0) ? (
      <section aria-label="当前执行与排队">
        <div className="px-2 py-1">
          {running && (
            <div className="flex items-center justify-between gap-2">
              <span role="status">
                <StatusDot connected /> 执行中
              </span>
              {!offline && running.attemptStartedAt && (
                <CurrentAttemptTime key={`${running.id}:${running.attempts}`} startedAt={running.attemptStartedAt} />
              )}
              <IconButton
                icon={<Square />}
                label="停止当前执行"
                size="icon-sm"
                tooltip
                disabled={!canCancel}
                onClick={() => cancel(running)}
              />
            </div>
          )}
          {queue.length > 0 && (
            <ConfirmationDisclosure>
              <ConfirmationSummary>{queue.length} 条消息排队中</ConfirmationSummary>
              <ConfirmationText>取消时若任务已经开始，也会停止该任务。</ConfirmationText>
              <ComposerActivityList>
                <ul>
                  {queue.map((item) => (
                    <li key={item.id} className="flex min-w-0 items-center justify-between gap-2">
                      <span className="min-w-0 wrap-anywhere">{item.input}</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="shrink-0"
                        disabled={!canCancel}
                        onClick={() => cancel(item)}
                      >
                        取消任务
                      </Button>
                    </li>
                  ))}
                </ul>
              </ComposerActivityList>
            </ConfirmationDisclosure>
          )}
          {cancelAction.error && <MessageNotice role="alert">{cancelAction.error}</MessageNotice>}
        </div>
      </section>
    ) : null;

  const content = (
    <section className="conversation-view @container flex min-h-0 min-w-0 flex-1 flex-col in-[.conversation-pane-content]:overflow-hidden max-remote-dock-narrow:in-[.remote-dock-region]:overflow-y-auto">
      <PanelHeader
        className="conversation-header @max-input-group-compact:items-start @max-conversation-compact:flex-wrap [&>.panel-heading]:basis-[var(--conversation-heading-basis)] [&>.panel-actions]:flex-[0_1_auto] @max-conversation-compact:[&>.panel-actions]:justify-start"
        actions={
          <div
            ref={titleActions}
            className="conversation-header-actions flex flex-wrap items-center justify-end gap-1 @max-conversation-compact:justify-start"
          >
            {viewTabs}
            {renderTitleMenu?.(
              <DropdownMenuItem
                disabled={!canStartInOtherDirectory || !onStartInOtherDirectory || directoryAction.busy}
                onSelect={() => {
                  const invoker =
                    titleActions.current?.querySelector<HTMLElement>("[data-source-invoker]") ?? undefined;
                  if (onStartInOtherDirectory) void directoryAction.run(() => onStartInOtherDirectory(invoker));
                }}
              >
                <FolderPlus aria-hidden />
                在其他目录新建会话
              </DropdownMenuItem>,
            )}
          </div>
        }
      >
        <ActionTooltip content={conversation.title ?? "会话"} disableHoverableContent>
          <Heading className="truncate" tabIndex={0}>
            {conversation.title ?? "会话"}
          </Heading>
        </ActionTooltip>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {projectLabel && (
            <TruncatedButton
              className="w-auto max-w-full"
              aria-label="项目概览"
              description={projectLabel.name}
              onClick={projectLabel.open}
            >
              {projectLabel.name}
              {projectLabel.archived ? " · 已归档" : ""}
            </TruncatedButton>
          )}
          <ActionTooltip content={conversation.cwd} disableHoverableContent>
            <FieldDescription tabIndex={0} title={conversation.cwd}>
              工作目录 · {conversation.cwd.split("/").filter(Boolean).slice(-2).join("/") || conversation.cwd}
            </FieldDescription>
          </ActionTooltip>
        </div>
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
          className="max-h-[var(--conversation-approval-max-height)] flex-none overflow-y-auto overscroll-contain px-3"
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
        <Confirmation>
          <MessageNotice role="alert">追加确认中断，请先核对记录，不要重复追加：{unconfirmedSteer.input}</MessageNotice>
          <ConfirmationText>
            继续会话不会取消原生操作，也不表示追加成功；已记录的未知结果仍保留供核对。
          </ConfirmationText>
          <ConfirmationActions>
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
          </ConfirmationActions>
        </Confirmation>
      )}
      {directoryAction.error && <MessageNotice role="alert">{directoryAction.error}</MessageNotice>}
      <TabsContent value="traces" className="conversation-trace-panel m-0 flex-1 overflow-auto">
        <TraceTimeline
          executions={executions}
          agent={agent}
          label={accessibleName ? `调用轨迹 · ${accessibleName}` : "调用轨迹"}
          state={traceState}
          pending={pending}
          steering={steering}
          title={conversation.titleGeneration}
          focusedEvent={traceFocus}
          readContext={traceReady ? traceClient?.readContext : undefined}
          refresh={() => void traceClient?.refresh()}
          more={() => void traceClient?.loadMore()}
        />
      </TabsContent>
      <TabsContent value="messages" forceMount hidden={tab !== "messages"} className="m-0 flex min-w-0 flex-1 flex-col">
        <ConversationTranscript
          active={readingActive}
          preparePresentation={preparePresentation}
          agent={agent}
          reading={conversation.reading}
          markRead={markRead}
          shown={tab === "messages"}
          label={accessibleName ? `会话消息 · ${accessibleName}` : "会话消息"}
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
          {traceState.error && <MessageNotice role="alert">{traceState.error}</MessageNotice>}
          {traceState.limited && <FieldDescription>部分轨迹已省略，可在轨迹页只读核对。</FieldDescription>}
          {executions.length === 0 && (
            <Empty>
              <EmptyHeader>
                <AgentAvatar agent={agent} />
                <EmptyTitle asChild>
                  <h2>与 {agent.name ?? "Agent"} 开始工作</h2>
                </EmptyTitle>
                <EmptyDescription>发送消息，工作记录会保存在这个会话中。</EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </ConversationTranscript>
        <MessageComposer
          activity={activity}
          aria-label={accessibleName ? `发送消息 · ${accessibleName}` : "发送消息"}
          onDragOver={(event) => {
            if (images && event.dataTransfer.types.includes("Files")) event.preventDefault();
          }}
          onDropCapture={(event) => {
            if (!images || !event.dataTransfer.files.length) return;
            event.preventDefault();
            addImages(event.dataTransfer.files);
          }}
          onPasteCapture={(event) => {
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
          <TextComposerEditor
            key={conversation.id}
            editorRef={composer}
            label="消息"
            placeholder="描述你想完成的工作…"
            describedBy={`${fieldId}-hint`}
            text={message}
            onText={setMessage}
            controls={pathPicker.match ? `${fieldId}-path-results` : undefined}
            disabled={!offline && (!canSend || blocked)}
            pathSuggestions
            onSuggestion={pathReferences ? pathPicker.update : undefined}
            onSuggestionKey={(event) => {
              if (!pathPicker.match) return false;
              if (event.key === "Escape") {
                closePathPicker();
                return true;
              }
              if (event.key === "ArrowDown" || (event.key === "Enter" && !event.shiftKey)) {
                pathPicker.focusFirst();
                return true;
              }
              return false;
            }}
          />
          {pathReferences && pathPicker.match && composer.current?.element() && readingActive && tab === "messages" && (
            <ComposerMentionFloating
              anchor={composer.current.element()!}
              preparePresentation={preparePresentation}
              close={(restore) => {
                if (restore) closePathPicker();
                else {
                  pathPicker.close();
                  composer.current?.closeSuggestion();
                }
              }}
            >
              <PathMentionResults
                id={`${fieldId}-path-results`}
                picker={pathPicker}
                select={(reference, match) => {
                  const text = composer.current?.removeSuggestion(match);
                  if (text !== undefined) pathReferences.add(reference, text);
                  closePathPicker();
                }}
                cancel={closePathPicker}
              />
            </ComposerMentionFloating>
          )}
          {(!!pathReferences?.values.length || hasKnowledge || hasImages) && (
            <AttachmentShelf>
              {pathReferences && (
                <PathReferenceBlocks references={pathReferences.values} remove={pathReferences.remove} />
              )}
              {hasKnowledge && (
                <AttachmentGroup asChild>
                  <ul aria-label="草稿的知识库引用">
                    {knowledgeReferences?.values.map((path) => (
                      <ReferenceAttachment
                        key={path}
                        label={`知识库 · ${path}`}
                        removeLabel={`移除知识库引用 ${path}`}
                        remove={() => knowledgeReferences.remove(path)}
                      />
                    ))}
                  </ul>
                </AttachmentGroup>
              )}
              {images && <ComposerImages controls={images} />}
            </AttachmentShelf>
          )}
          {imageRecovery.error && <p role="alert">{imageRecovery.error}</p>}
          {imageError && <MessageNotice role="alert">{imageError}</MessageNotice>}
          {steerAction.error && <MessageNotice role="alert">{steerAction.error}</MessageNotice>}
          {error && <MessageNotice role="alert">{error}</MessageNotice>}
          {!canSteer && agent.engine === "claude" && (
            <FieldDescription>Claude 暂不支持在运行回合中追加消息。普通消息仍按顺序执行。</FieldDescription>
          )}
          <InputGroupAddon align="block-end">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {images && <ComposerImageButton add={addImages} />}
              {knowledgeReferences?.pinned && knowledgeReferences.addPinned && (
                <PinnedKnowledgePicker
                  key={JSON.stringify([conversation.id, conversation.projectId, agent.id])}
                  preparePresentation={preparePresentation}
                  active={readingActive && tab === "messages"}
                  read={knowledgeReferences.pinned}
                  add={knowledgeReferences.addPinned}
                />
              )}
              {readingActive && tab === "messages" && executionOptionsControl}
              {!blocked && !offline && (
                <ComposerShortcutHint
                  id={`${fieldId}-hint`}
                  paths={!!pathReferences?.search}
                  hasAdditionalActions={!!target && canSteer}
                />
              )}
            </div>
            <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
              {target && canSteer && (
                <IconButton
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  label="追加到当前回合"
                  icon={<CornerUpRight />}
                  tooltip
                  className="scroll-my-1.5"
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
                          uncertainFailure ??
                          new Error(result?.error ?? "追加结果尚未确认，请先核对记录，不要重复发送。")
                        );
                      }
                    });
                  }}
                />
              )}
              <ComposerSendButton
                label="发送"
                disabled={
                  !hasMessage ||
                  submissionBlocked ||
                  !!unconfirmedSteer ||
                  busy ||
                  steerAction.busy ||
                  !canSend ||
                  blocked ||
                  executionOptionsBlocked
                }
                status={
                  busy
                    ? "正在提交…"
                    : images?.values.some((image) => image.kind === "upload" && image.error)
                      ? "重试图片并发送"
                      : undefined
                }
              />
            </div>
          </InputGroupAddon>
          {(blocked || offline) && (
            <InputGroupText id={`${fieldId}-hint`}>
              {blocked
                ? namingOwnsSlot
                  ? conversation.titleGeneration?.canRetryStop
                    ? "名称辅助调用收尾未确认，请打开活动与审批重试停止。"
                    : "名称辅助调用缺少停止证明，Agent 保持待核对。"
                  : canReconcile
                    ? "先打开活动与审批，核对未确认的执行，再继续工作。"
                    : "当前引擎暂不能核对未知执行，Agent 仍保持暂停。"
                : "设备离线，草稿仅保留在当前工作台。重连后请手动发送。"}
            </InputGroupText>
          )}
        </MessageComposer>
      </TabsContent>
    </section>
  );
  return (
    <Tabs
      asChild
      value={tab}
      onValueChange={(value) => {
        if (value === "messages" || value === "traces") {
          setTraceFocus(undefined);
          setTab(value);
        }
      }}
    >
      {content}
    </Tabs>
  );
}

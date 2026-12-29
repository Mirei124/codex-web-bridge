import { NewConversationMode } from "../native-sessions/mode";
import { ComposerMentionFloating } from "../../components/composer-floating";
import { PathMentionResults, PathReferenceBlocks, usePathMention } from "../path-references/mention";
import type { ComposerEditorHandle } from "../../components/composer-editor";
import { TextComposerEditor } from "../../components/text-composer-editor";
import { Ellipsis } from "lucide-react";
import { IconButton } from "../../components/ui/icon-button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "../../components/ui/dropdown-menu";
import { FieldDescription } from "../../components/ui/field-description";
import { AttachmentShelf } from "../../components/ui/attachment";
import { InputGroupAddon } from "../../components/ui/input-group";
import { Card, CardContent } from "../../components/ui/card";
import { MessageNotice } from "../../components/ui/message";
import { Confirmation, ConfirmationActions, ConfirmationText } from "../../components/ui/confirmation";
import { ComposerSendButton, ComposerShortcutHint, MessageComposer } from "../../components/message-composer";
import { ConversationTranscript } from "../messages/transcript";
import { PanelHeader } from "../../components/ui/panel";
import { usePresentationMenu } from "../../components/use-presentation-menu";
import { acceptClientImages, ComposerImageButton, ComposerImages } from "../conversation-images/view";
import { AgentAvatar } from "../agent-profile";
import { AgentPauseNotice } from "../agent-pause";
import { useAgentOptions } from "../execution-preferences/agent-options";
import type { ExecutionPreferencesClient } from "../execution-preferences/client";
import { ExecutionOptionsPopover } from "../execution-preferences/popover";
import { useWorkbenchClients } from "../../clients-context";
import { errorMessage } from "../../client";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { WorkbenchPreferences } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { QuickDirectoryControl } from "./directory-control";
import { AgentIdentityText, QuickAgentSelector } from "./agent-selector";
import { QuickConversationClient, type QuickCreated } from "./client";
export function QuickConversation({
  client,
  optionsClient,
  draftKey,
  snapshot,
  ready,
  onCreated,
  onCancel,
  onConfigure,
  onRepairEngine,
  onReloadDefaults,
  preparePresentation,
  active = true,
  executionDeviceLabel = "当前执行设备",
}: {
  client: QuickConversationClient;
  optionsClient?: ExecutionPreferencesClient;
  executionDeviceLabel?: string;
  active?: boolean;
  preparePresentation?: () => Promise<() => void>;
  draftKey: string;
  snapshot?: RuntimeSnapshot;
  ready: boolean;
  onCreated: QuickCreated;
  onCancel?: () => void;
  onConfigure: (id: string) => void;
  onRepairEngine?: () => void;
  onReloadDefaults: () => Promise<WorkbenchPreferences | undefined>;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getState),
    draft = state.drafts.get(draftKey),
    prefix = useId();
  const [imageError, setImageError] = useState<string>();
  const [bindingRead, setBindingRead] = useState(0);
  const discardMenu = usePresentationMenu({
    preparePresentation,
    active: active && !!onCancel,
    failureMessage: "无法确认网页隐藏，请重试丢弃草稿。",
  });
  const bridge = client.bridge;
  const targetAgent = snapshot?.agents.find(({ id }) => id === draft?.agentId);
  const targetAgentId = targetAgent?.id;
  const bulk = useAgentOptions(optionsClient, targetAgent);
  const agentRequest = draft?.agentOptionsRequestId;
  useEffect(() => {
    if (!agentRequest || !bulk.draft) return;
    if (optionsClient?.agentAccepted(agentRequest)) client.finishAgentOptions(draftKey, agentRequest, true);
    else if (!bulk.draft.pending && !bulk.draft.busy) client.finishAgentOptions(draftKey, agentRequest, false);
  }, [client, optionsClient, draftKey, agentRequest, bulk.draft]);

  // A response is usable only for the exact selection/connection/read that requested it.
  // This also makes switching A → B → A a fresh read before the effect runs.
  const bindingRequest = useMemo(
    () => ({ bridge, agentId: targetAgentId, ready }),
    [bridge, targetAgentId, ready, bindingRead, client.instanceId],
  );
  const [bindingResult, setBindingResult] = useState<
    | { request: typeof bindingRequest; binding: { agentId: string; configurationId: string | null } }
    | { request: typeof bindingRequest; error: string }
  >();
  const currentBinding = bindingResult?.request === bindingRequest ? bindingResult : undefined;
  const binding = currentBinding && "binding" in currentBinding ? currentBinding.binding : undefined;
  const bindingError = currentBinding && "error" in currentBinding ? currentBinding.error : undefined;
  useEffect(() => {
    let current = true;
    if (bindingRequest.ready && bindingRequest.agentId)
      void bindingRequest.bridge.agentEngineConfiguration(bindingRequest.agentId).then(
        (value) => {
          if (!current) return;
          if (value.agentId !== bindingRequest.agentId) {
            setBindingResult({ request: bindingRequest, error: "Agent 配置核对结果不匹配，请重新核对。" });
          } else setBindingResult({ request: bindingRequest, binding: value });
        },
        (error) => {
          if (current)
            setBindingResult({
              request: bindingRequest,
              error: errorMessage(error, "无法核对 Agent 的引擎配置，请重新核对。"),
            });
        },
      );
    return () => {
      current = false;
    };
  }, [bindingRequest]);
  useEffect(() => {
    if (active && draft?.receipt) onCreated(draft.receipt.conversation);
  }, [active, draft?.receipt]);
  const composer = useRef<ComposerEditorHandle>(null);
  const workingDirectory = draft?.cwd ?? draft?.defaultCwd;
  const searchPaths = useMemo(
    () =>
      active &&
      ready &&
      draft?.id &&
      !draft.picking &&
      !draft.pending &&
      !draft.busy &&
      workingDirectory?.trim() &&
      bridge.searchFirstConversationPaths
        ? (query: string, isCurrent: () => boolean) => client.searchPaths(draftKey, query, isCurrent)
        : undefined,
    [active, ready, draft?.id, draft?.picking, draft?.pending, draft?.busy, workingDirectory, bridge, client, draftKey],
  );
  const pathPicker = usePathMention(searchPaths);
  const closePathPicker = (restore = true) => {
    pathPicker.close();
    composer.current?.closeSuggestion();
    if (restore) composer.current?.focus();
  };
  useEffect(() => {
    pathPicker.close();
    composer.current?.closeSuggestion();
  }, [draft?.id, workingDirectory, active, ready]);
  if (!draft) return null;
  const agent = targetAgent,
    configured = ready && binding?.agentId === agent?.id && !!binding?.configurationId;
  const available = snapshot?.engines.some((engine) => engine.id === agent?.engine && engine.available);
  const archived = agent?.archived === true;
  const locked = draft.busy || !!draft.pending || bulk.blocked || !!draft.agentOptionsRequestId;
  const directoryReady = !!(draft.cwd ?? draft.defaultCwd).trim();
  const addImages = (files: Iterable<File>) => {
    if (!locked) setImageError(acceptClientImages(files, (images) => client.addFirstImages(draftKey, images)));
  };
  const project = snapshot?.projects?.find((value) => value.id === draft.projectId);
  return (
    <section className="conversation-view quick-conversation @container flex min-h-0 min-w-0 w-full flex-auto flex-col overflow-auto in-[.remote-workspace]:min-h-[var(--remote-initial-min-height)] in-[.remote-workspace]:flex-[1_0_auto] in-[.remote-workspace]:overflow-visible">
      <PanelHeader
        actions={
          onCancel && (
            <DropdownMenu
              modal={false}
              open={discardMenu.open}
              onOpenChange={(open) => void discardMenu.changeOpen(open)}
            >
              <DropdownMenuTrigger asChild>
                <IconButton label="新会话更多操作" icon={<Ellipsis />} disabled={discardMenu.opening} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  disabled={locked || draft.picking || !!draft.receipt}
                  onSelect={() => {
                    if (client.close(draftKey, () => window.confirm("确定丢弃这份新会话草稿吗？丢弃后无法恢复。"))) {
                      setImageError(undefined);
                      onCancel();
                    }
                  }}
                >
                  丢弃草稿
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      >
        <h1>新会话</h1>
      </PanelHeader>
      {discardMenu.error && <p role="alert">{discardMenu.error}</p>}
      <ConversationTranscript active={active} agent={agent} shown label="聊天记录" executions={[]} steering={[]}>
        <Card className="w-full">
          <CardContent className="flex flex-col gap-3" aria-busy={!!(ready && agent && !archived && !currentBinding)}>
            {draft.sourceConversationId && (
              <p>
                沿用原会话项目 · {project?.name ?? (draft.projectId || "未归项目")}
                {project?.archived ? " · 已归档" : ""}
              </p>
            )}
            {!draft.sourceConversationId && project?.archived && <p>{project.name} · 已归档</p>}
            {bindingError && (
              <Confirmation>
                <MessageNotice role="alert">{bindingError}</MessageNotice>
                <Button
                  type="button"
                  variant="outline"

                  disabled={!ready}
                  onClick={() => setBindingRead((value) => value + 1)}
                >
                  重新核对 Agent 配置
                </Button>
              </Confirmation>
            )}
            <QuickDirectoryControl
              path={draft.cwd ?? draft.defaultCwd}
              deviceLabel={executionDeviceLabel}
              disabled={!ready || locked}
              picking={draft.picking}
              change={(cwd) => client.changeDirectory(draftKey, cwd)}
              choose={() => {
                void client.chooseDirectory(draftKey);
              }}
              useDefaults={
                draft.sourceConversationId
                  ? undefined
                  : draft.projectId
                    ? draft.cwd !== undefined
                      ? () => client.restoreProjectDirectory(draftKey)
                      : undefined
                    : () => {
                        void client.reloadDefaults(draftKey, onReloadDefaults);
                      }
              }
            />
            {!directoryReady && <FieldDescription role="status">请输入工作目录后再发送。</FieldDescription>}
            {(!draft.sourceConversationId || archived || draft.archiveReselection) && (
              <QuickAgentSelector
                id={`${prefix}-agent`}
                value={draft.agentId}
                agents={snapshot?.agents ?? []}
                disabled={locked}
                active={active}
                onChange={(id) => client.change(draftKey, { agentId: id }, archived)}
              />
            )}
            {draft.sourceConversationId && !archived && !draft.archiveReselection && (
              <div className="flex min-w-0 flex-col gap-2">
                <FieldDescription>Agent（沿用原会话）</FieldDescription>
                <div className="flex min-w-0 items-center gap-2">
                  <AgentAvatar agent={agent ?? { name: draft.agentId }} />
                  {agent ? (
                    <AgentIdentityText agent={agent} />
                  ) : (
                    <span className="min-w-0 truncate">{draft.agentId}</span>
                  )}
                </div>
              </div>
            )}
            {archived && (
              <Confirmation role="status">
                {agent.name ?? agent.id} · 已归档。草稿仍可编辑，发送前请选择其他 Agent 或恢复此 Agent。
                <Button type="button" variant="outline" onClick={() => onConfigure(agent.id)}>
                  前往 Agent 详情
                </Button>
              </Confirmation>
            )}
            {!agent && draft.agentId && <p role="status">原 Agent 在此设备不可用，请重新选择。</p>}
            {agent && !archived && !configured && currentBinding && (
              <Confirmation>
                <ConfirmationText role="status">
                  {bindingError ? "Agent 配置核对失败，暂时不能发送。" : "请先为此 Agent 选择引擎配置。"}
                </ConfirmationText>
                {agent && (
                  <Button type="button" variant="outline" onClick={() => onConfigure(agent.id)}>
                    配置此 Agent
                  </Button>
                )}
              </Confirmation>
            )}
            <AgentPauseNotice agent={agent} onConfigure={onConfigure} />
            {agent && !available && (
              <Confirmation>
                <ConfirmationText role="status">此 Agent 的引擎当前不可用。</ConfirmationText>
                {onRepairEngine && (
                  <Button type="button" variant="outline" onClick={onRepairEngine}>
                    检查执行设备
                  </Button>
                )}
              </Confirmation>
            )}
            {draft.error && <MessageNotice role="alert">{draft.error}</MessageNotice>}
            {draft.pending && !draft.busy && (
              <Confirmation>
                <ConfirmationText>原首消息待核对：{draft.pending.input}</ConfirmationText>
                <ConfirmationActions>
                  <Button
                    type="button"
                    variant="outline"

                    disabled={!ready}
                    onClick={() => void client.check(draftKey)}
                  >
                    只读核对原首消息
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => client.abandon(draftKey)}>
                    放弃此首消息并开始新草稿（不撤销原提交）
                  </Button>
                </ConfirmationActions>
              </Confirmation>
            )}
          </CardContent>
        </Card>
      </ConversationTranscript>
      <MessageComposer
        aria-label="开始新会话"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDropCapture={(event) => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          addImages(event.dataTransfer.files);
        }}
        onPasteCapture={(event) => {
          if (!event.clipboardData.files.length) return;
          if (!event.clipboardData.getData("text/plain")) event.preventDefault();
          addImages(event.clipboardData.files);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && configured && available && !locked && !archived && !draft.picking && directoryReady)
            void client.submit(draftKey, agent?.engine);
        }}
      >
        <TextComposerEditor
          key={draft.id}
          editorRef={composer}
          label="第一条消息"
          placeholder="描述你想完成的工作…"
          describedBy={`${prefix}-hint`}
          autoFocus={active}
          text={draft.text}
          onText={(text) => client.change(draftKey, { text })}
          controls={pathPicker.match ? `${prefix}-path-results` : undefined}
          pathSuggestions
          onSuggestion={searchPaths ? pathPicker.update : undefined}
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
        {pathPicker.match && composer.current?.element() && (
          <ComposerMentionFloating
            anchor={composer.current.element()!}
            preparePresentation={preparePresentation}
            close={closePathPicker}
          >
            <PathMentionResults
              id={`${prefix}-path-results`}
              picker={pathPicker}
              select={(entry, match) => {
                client.addPath(draftKey, entry, () => composer.current?.removeSuggestion(match));
                closePathPicker();
              }}
              cancel={() => closePathPicker()}
            />
          </ComposerMentionFloating>
        )}
        {(!!draft.images?.length || !!draft.paths?.length) && (
          <AttachmentShelf>
            <PathReferenceBlocks
              references={draft.paths ?? []}
              remove={(path) => client.removePath(draftKey, path)}
              disabled={locked}
            />
            <ComposerImages
              controls={{
                values: draft.images ?? [],
                add: (images) => client.addFirstImages(draftKey, images),
                remove: (index) => client.removeFirstImage(draftKey, index),
                move: (index, direction) => client.moveFirstImage(draftKey, index, direction),
              }}
              disabled={locked}
            />
          </AttachmentShelf>
        )}
        {imageError && <p role="alert">{imageError}</p>}
        <InputGroupAddon align="block-end">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <ComposerImageButton add={addImages} disabled={locked} />
            {preparePresentation && agent && (
              <ExecutionOptionsPopover
                active={active}
                engine={agent.engine}
                candidate={
                  draft.candidateExecutionPreferences ??
                  draft.initialExecutionPreferences ?? { model: null, reasoningEffort: null }
                }
                models={bulk.models}
                inherited={bulk.effective}
                status={bulk.status}
                disabled={locked || !ready}
                canApply={!locked && ready}
                error={bulk.draft?.error || draft.error}
                preparePresentation={preparePresentation}
                onOpen={bulk.load}
                onChange={(patch) => client.changeInitialCandidate(draftKey, patch)}
                onUseCurrent={() => {
                  client.resetInitial(draftKey);
                  if (bulk.key) optionsClient?.useCurrent(bulk.key);
                }}
                onApplyAgent={
                  optionsClient
                    ? () => {
                        const candidate = draft.candidateExecutionPreferences ??
                          draft.initialExecutionPreferences ?? { model: null, reasoningEffort: null };
                        const requestId = bulk.apply(candidate);
                        if (requestId) client.markAgentOptions(draftKey, requestId);
                      }
                    : undefined
                }
                agentApplyDisabled={!bulk.draft?.loaded || bulk.blocked || bulk.draft.status === "conflict"}
                onApply={() => client.applyInitial(draftKey, agent.engine)}
                details={
                  bulk.draft?.pending && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={bulk.draft.busy || !ready}
                      onClick={() => void bulk.check()}
                    >
                      只读核对 Agent 设置回执
                    </Button>
                  )
                }
              />
            )}
            <ComposerShortcutHint id={`${prefix}-hint`} />
          </div>
          <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            <ComposerSendButton
              label="发送并开始会话"
              disabled={
                !ready ||
                locked ||
                draft.picking ||
                !configured ||
                !available ||
                archived ||
                !directoryReady ||
                (!draft.text.trim() && !draft.images?.length && !draft.paths?.length)
              }
              status={
                draft.busy ? "正在提交…" : draft.images?.some((image) => image.error) ? "重试图片并开始会话" : undefined
              }
            />
          </div>
        </InputGroupAddon>
      </MessageComposer>
      {[...state.drafts.values()]
        .filter((value) => value.originKey === draftKey)
        .map((old) => (
          <details key={old.key}>
            <summary>已放弃的首消息（仍可核对）</summary>
            <p>
              原请求 {old.id}：{old.pending?.input ?? old.receipt?.intent.input}
            </p>
            {old.error && <p role="alert">{old.error}</p>}
            {old.receipt ? (
              <Button
                type="button"
                variant="outline"

                onClick={() => onCreated(old.receipt!.conversation)}
              >
                打开原会话
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"

                disabled={!ready || old.busy}
                onClick={() => void client.check(old.key)}
              >
                只读核对已放弃的首消息
              </Button>
            )}
          </details>
        ))}
    </section>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedQuickConversation(
  props: Omit<import("react").ComponentProps<typeof QuickConversation>, "client">,
) {
  const { quickClient, devicesClient, browserClient, executionPreferencesSources } = useWorkbenchClients();
  const projectId = quickClient.getState().drafts.get(props.draftKey)?.projectId;
  const initialProject = props.snapshot?.projects?.find((project) => project.id === projectId);
  return (
    <NewConversationMode
      key={JSON.stringify([quickClient.instanceId, props.draftKey])}
      devices={devicesClient}
      initialProject={initialProject}
      bridge={devicesClient.bridge}
      active={props.active}
    >
      {(active) => (
        <QuickConversation
          {...props}
          active={active}
          client={quickClient}
          optionsClient={
            quickClient.instanceId
              ? executionPreferencesSources.get({
                  kind: "primary",
                  instanceId: quickClient.instanceId,
                  label: "主 Server",
                })
              : undefined
          }
          executionDeviceLabel="主 Server"
          preparePresentation={() => browserClient.coverPresentation()}
        />
      )}
    </NewConversationMode>
  );
}

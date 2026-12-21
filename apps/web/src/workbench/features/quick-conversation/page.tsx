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
import { colorClasses } from "../../components/ui/color-classes";
import { ComposerField, ComposerSendButton, MessageComposer } from "../../components/message-composer";
import { ConversationTranscript } from "../messages/transcript";
import { PanelHeader } from "../../components/panel";
import { usePresentationMenu } from "../../components/use-presentation-menu";
import "../conversation.css";
import { acceptClientImages, ComposerImageButton, ComposerImages } from "../conversation-images/view";
import { AgentAvatar } from "../agent-profile";
import { engineName } from "../engine-label";
import { AgentPauseNotice } from "../agent-pause";
import { ExecutionOptionsPopover } from "../execution-preferences/popover";
import { sameInitialExecutionPreferences } from "@cwb/runtime-core";
import { useWorkbenchClients } from "../../clients-context";
import { errorMessage } from "../../client";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { WorkbenchPreferences } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { QuickDirectoryControl } from "./directory-control";
import { QuickAgentSelector } from "./agent-selector";
import { QuickConversationClient, type QuickCreated } from "./client";
export function QuickConversation({
  client,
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
  const [binding, setBinding] = useState<{ agentId: string; configurationId: string | null }>();
  const [imageError, setImageError] = useState<string>();
  const [bindingError, setBindingError] = useState<string>();
  const [bindingRead, setBindingRead] = useState(0);
  const discardMenu = usePresentationMenu({
    preparePresentation,
    active: active && !!onCancel,
    failureMessage: "无法确认网页隐藏，请重试丢弃草稿。",
  });
  const bridge = client.bridge;
  const targetAgent = snapshot?.agents.find(({ id }) => id === draft?.agentId);
  const targetAgentId = targetAgent?.id;
  useEffect(() => {
    let current = true;
    setBinding(undefined);
    setBindingError(undefined);
    if (ready && targetAgentId)
      void bridge.agentEngineConfiguration(targetAgentId).then(
        (value) => {
          if (current) setBinding(value);
        },
        (error) => {
          if (current) setBindingError(errorMessage(error, "无法核对 Agent 的引擎配置，请重新核对。"));
        },
      );
    return () => {
      current = false;
    };
  }, [bridge, ready, targetAgentId, bindingRead]);
  useEffect(() => {
    if (active && draft?.receipt) onCreated(draft.receipt.conversation);
  }, [active, draft?.receipt]);
  if (!draft) return null;
  const agent = targetAgent,
    configured = binding?.agentId === agent?.id && !!binding?.configurationId;
  const available = snapshot?.engines.some((engine) => engine.id === agent?.engine && engine.available);
  const archived = agent?.archived === true;
  const locked = draft.busy || !!draft.pending;
  const directoryReady = !!(draft.cwd ?? draft.defaultCwd).trim();
  const addImages = (files: Iterable<File>) => {
    if (!locked) setImageError(acceptClientImages(files, (images) => client.addFirstImages(draftKey, images)));
  };
  const project = snapshot?.projects?.find((value) => value.id === draft.projectId);
  return (
    <section className="conversation-view quick-conversation">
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
        <div className="quick-conversation-settings">
          {draft.sourceConversationId && (
            <p>
              沿用原会话项目 · {project?.name ?? (draft.projectId || "未归项目")}
              {project?.archived ? " · 已归档" : ""}
            </p>
          )}
          {!draft.sourceConversationId && project?.archived && <p>{project.name} · 已归档</p>}
          {bindingError && (
            <div role="alert" className="form-error">
              {bindingError}
              <Button
                type="button"
                variant="outline"

                disabled={!ready}
                onClick={() => setBindingRead((value) => value + 1)}
              >
                重新核对 Agent 配置
              </Button>
            </div>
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
          {!directoryReady && (
            <p role="status" className="field-hint">
              请输入工作目录后再发送。
            </p>
          )}
          {(!draft.sourceConversationId || archived || draft.archiveReselection) && (
            <QuickAgentSelector
              id={`${prefix}-agent`}
              value={draft.agentId}
              agents={snapshot?.agents ?? []}
              disabled={locked}
              active={active}
              preparePresentation={preparePresentation}
              onChange={(id) => client.change(draftKey, { agentId: id }, archived)}
            />
          )}
          {draft.sourceConversationId && !archived && !draft.archiveReselection && (
            <div className="quick-agent-field">
              <span className="quick-directory-label">Agent（沿用原会话）</span>
              <div className="quick-agent-row">
                <AgentAvatar agent={agent ?? { name: draft.agentId }} />
                <span>
                  {agent?.name ?? draft.agentId}
                  {agent && ` · ${engineName(agent.engine)}`}
                </span>
              </div>
            </div>
          )}
          {archived && (
            <div role="status" className={`connection-banner ${colorClasses.muted}`}>
              {agent.name ?? agent.id} · 已归档。草稿仍可编辑，发送前请选择其他 Agent 或恢复此 Agent。
              <Button type="button" variant="outline" onClick={() => onConfigure(agent.id)}>
                前往 Agent 详情
              </Button>
            </div>
          )}
          {!agent && draft.agentId && <p role="status">原 Agent 在此设备不可用，请重新选择。</p>}
          {agent && !archived && !configured && (
            <p role="status">
              {bindingError
                ? "Agent 配置核对失败，暂时不能发送。"
                : binding
                  ? "请先为此 Agent 选择引擎配置。"
                  : "正在核对 Agent 配置。"}
              {agent && (
                <Button type="button" variant="outline" onClick={() => onConfigure(agent.id)}>
                  配置此 Agent
                </Button>
              )}
            </p>
          )}
          <AgentPauseNotice agent={agent} onConfigure={onConfigure} />
          {agent && !available && (
            <div role="status">
              <p>此 Agent 的引擎当前不可用。</p>
              {onRepairEngine && (
                <Button type="button" variant="outline" onClick={onRepairEngine}>
                  检查执行设备
                </Button>
              )}
            </div>
          )}
          {draft.error && (
            <p role="alert" className="form-error">
              {draft.error}
            </p>
          )}
          {draft.pending && !draft.busy && (
            <div>
              <p>原首消息待核对：{draft.pending.input}</p>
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
            </div>
          )}
        </div>
      </ConversationTranscript>
      <MessageComposer
        aria-label="开始新会话"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          addImages(event.dataTransfer.files);
        }}
        onPaste={(event) => {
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
        <ComposerField
          id={`${prefix}-message`}
          label="第一条消息"
          required={!draft.images?.length}
          autoFocus
          value={draft.text}
          onChange={(event) => client.change(draftKey, { text: event.target.value })}
        />
        {!!draft.images?.length && (
          <AttachmentShelf>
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
          <div className="conversation-composer-tools">
            <ComposerImageButton add={addImages} disabled={locked} />
            {preparePresentation && agent && (
              <ExecutionOptionsPopover
                active={active}
                engine={agent.engine}
                candidate={
                  draft.candidateExecutionPreferences ??
                  draft.initialExecutionPreferences ?? { model: null, reasoningEffort: null }
                }
                status={
                  sameInitialExecutionPreferences(
                    draft.candidateExecutionPreferences,
                    draft.initialExecutionPreferences,
                  )
                    ? "首发设置已准备；发送时一并创建。"
                    : "候选尚未应用于首发。"
                }
                disabled={locked || !ready}
                canApply={!locked && ready}
                error={draft.error}
                preparePresentation={preparePresentation}
                onChange={(patch) => client.changeInitialCandidate(draftKey, patch)}
                onApply={() => client.applyInitial(draftKey, agent.engine)}
                details={
                  <FieldDescription>
                    首次发送前可选择 Agent 和工作目录。创建后两者固定，首轮成功回复后自动生成名称。
                  </FieldDescription>
                }
              />
            )}
          </div>
          <div className="conversation-composer-actions">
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
                (!draft.text.trim() && !draft.images?.length)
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
  const { quickClient, browserClient } = useWorkbenchClients();
  return (
    <QuickConversation
      {...props}
      client={quickClient}
      executionDeviceLabel="主 Server"
      preparePresentation={() => browserClient.coverPresentation()}
    />
  );
}

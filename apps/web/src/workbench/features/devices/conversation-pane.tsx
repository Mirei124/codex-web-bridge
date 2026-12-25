import { Confirmation, ConfirmationText } from "../../components/ui/confirmation";
import type { ReadPinnedKnowledge } from "../knowledge/pinned-picker";
import { sourceImageControls } from "../conversation-images/source";
import { searchPathReferences } from "../path-references/paths";
import { ConversationProjectMenu } from "../projects/conversation-project-menu";
import { randomId } from "../../random-id";
import { continueRemoteConfiguration } from "../pending/remote-continue";
import { workerPendingSource } from "../pending/target";
import { respondToRemoteRequest } from "../pending/remote-response";
import { AgentPauseNotice } from "../agent-pause";
import { assertRemoteSnapshot, beforeRemoteDispatch } from "./source-scope";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "../../components/ui/button";
import { ConversationView } from "../conversation";
import { ConversationExecutionOptions, useExecutionOptions } from "../execution-preferences/control";
import { RenameConversation } from "../quick-conversation/titles";
import { remoteTraceSource } from "../traces/sources";
import { remotePaneAvailability, type RemotePaneSource } from "./pane-source";
export function RemoteConversationPane({
  source,
  conversationId,
  active,
}: {
  source: RemotePaneSource;
  conversationId: string;
  active: boolean;
}) {
  const { client, registry, origin, workspace } = source;
  const liveSource = useRef(source);
  liveSource.current = source;
  useEffect(() => {
    if (!active) liveSource.current.cancelDirectory(conversationId);
    return () => liveSource.current.cancelDirectory(conversationId);
  }, [active, conversationId]);
  const target = useMemo(() => ({ hostId: origin.hostId, instanceId: origin.instanceId }), [origin]);
  const adapter = client.quickAdapter(target, undefined, origin.primaryInstanceId);
  useSyncExternalStore(adapter.quick.subscribe, adapter.quick.getSnapshot);
  const conversation = workspace.snapshot.conversations.find((value) => value.id === conversationId && !value.purpose);
  const agent = workspace.snapshot.agents.find((value) => value.id === conversation?.agentId);
  const engine = workspace.snapshot.engines.find((value) => value.id === agent?.engine);
  const availability = remotePaneAvailability(source);
  const observedBinding = agent ? workspace.bindings[agent.id] : undefined;
  const [binding, setBinding] = useState<{ observed: typeof observedBinding; configurationId: string | null }>();
  const [bindingError, setBindingError] = useState<string>();
  useEffect(() => {
    let live = true;
    setBindingError(undefined);
    setBinding(undefined);
    if (active && availability.ready && agent?.id) {
      void registry
        .read(origin, () => client.bridge.remoteAgentEngineConfiguration({ ...target, agentId: agent.id }))
        .then(
          (value) => {
            if (live) {
              if (value.agentId !== agent.id) {
                setBindingError("配置绑定不属于当前Agent。");
                return;
              }
              setBinding({ observed: observedBinding, configurationId: value.configurationId });
            }
          },
          () => {
            if (live) setBindingError("无法核对当前Agent绑定，请稍后重开标签重试。");
          },
        );
    }
    return () => {
      live = false;
    };
  }, [client, registry, origin, target, agent?.id, observedBinding, active, availability.ready, source.epoch]);
  const read = useMemo(
    () =>
      <T,>(work: () => Promise<T>) =>
        registry.read(origin, work),
    [registry, origin],
  );
  const readImage = useCallback(
    (executionId: string, id: string) =>
      read(() => client.bridge.conversationImage({ conversationId, executionId, id, remote: target })),
    [client, conversationId, read, target],
  );
  const readPinned = useCallback<ReadPinnedKnowledge>(
    (query) => read(() => client.bridge.remoteKnowledgeList({ ...target, ...query, conversationId })),
    [client, target, read, conversationId],
  );
  const searchPaths = useCallback(
    (query: string, current: () => boolean) =>
      read(() => searchPathReferences(client.bridge, { conversationId, remote: target }, query, current)),
    [client, read, conversationId, target, source.epoch],
  );
  const traceSource = useMemo(
    () =>
      remoteTraceSource(
        client.bridge,
        target,
        () => client.sources.owner === origin.primaryInstanceId && client.sources.ownerAvailable,
        read,
      ),
    [client, target, origin, read],
  );
  const optionsClient = source.options?.get({
    kind: "remote",
    ...target,
    primaryInstanceId: origin.primaryInstanceId,
    label: source.label,
  });
  const options = useExecutionOptions(
    optionsClient,
    conversation?.id,
    agent?.engine,
    conversation?.executionPreferences,
    agent?.id,
  );
  const bridge = useMemo(
    () => ({
      snapshot: () =>
        read(async () => {
          const result = await client.bridge.remoteSnapshot(target);
          assertRemoteSnapshot(result, target);
          return result.snapshot;
        }),
      sendMessage: async () => {
        throw Error("普通发送须使用驻留意图。");
      },
      steerMessage: async () => {
        throw Error("追加须使用驻留意图。");
      },
    }),
    [read, client, target],
  );
  if (!conversation || !agent) return <p role="status">此设备的普通会话尚未读取或已不可用。</p>;
  const bindingRead = !!binding && binding.observed === observedBinding;
  const bound = bindingRead && !!binding.configurationId;
  return (
    <div className="source-conversation-pane flex h-full min-h-0 min-w-0 flex-col overflow-hidden max-remote-dock-narrow:in-[.remote-dock-region]:overflow-y-auto">
      <AgentPauseNotice agent={agent} onConfigure={source.configure} />
      <div className="px-3 py-1">
        <ConfirmationText title={`执行实例 ${origin.instanceId}`}>{source.label}</ConfirmationText>
      </div>
      {!availability.ready && <Confirmation role="status">原执行设备未连接；保留此前记录，不重发消息。</Confirmation>}
      {(!bound || !bindingRead) && (
        <Confirmation role="status">
          {bindingError ?? (!bindingRead ? "正在核对当前Agent的配置绑定。" : "此Agent尚未选择连接配置。")}
          <Button
            type="button"

            variant="outline"
            disabled={!availability.ready}
            onClick={() => source.configure(agent.id)}
          >
            配置 Agent
          </Button>
        </Confirmation>
      )}
      {!engine?.available && <Confirmation role="status">此执行设备上的引擎未安装或不可用。</Confirmation>}
      <div className="conversation-pane-content flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden [container:conversation-pane/size] max-remote-dock-narrow:in-[.remote-dock-region]:min-h-[var(--remote-pane-min-height)]">
        <ConversationView
          preparePresentation={source.preparePresentation}
          readingActive={active}
          projectLabel={
            conversation.projectId
              ? {
                  name:
                    workspace.snapshot.projects?.find((value) => value.id === conversation.projectId)?.name ??
                    "项目会话",
                  open: () => source.project(conversation.projectId!),
                }
              : undefined
          }
          previewAddresses={{ label: source.label, open: client.bridge.openPreviewAddress }}
          requestSource={workerPendingSource(origin.primaryInstanceId, origin.hostId, origin.instanceId)}
          responseOwner={client}
          requestReady={availability.writable}
          onCancelExecution={(execution) => registry.actions.run(origin, source.label, execution, "cancelExecution")}
          respondRequest={(response) =>
            respondToRemoteRequest(registry, origin, source.label, workspace.snapshot, conversation.id, response)
          }
          markRead={
            availability.ready
              ? (through) =>
                  read(async () => {
                    if (!client.sources.primaryReady) throw Error("当前设备不可更新已读位置。");
                    await client.bridge.markConversationRead({ target, conversationId, through });
                  })
              : undefined
          }
          bridge={bridge}
          accessibleName={`${source.label} · ${conversation.title ?? "会话"} · ${conversation.id}`}
          headingLevel={2}
          intentClient={registry.get(origin, conversation.id, agent.id, source.label)}
          agent={agent}
          conversation={conversation}
          executions={workspace.snapshot.executions.filter((value) => value.conversationId === conversation.id)}
          steering={workspace.snapshot.steering.filter((value) => value.conversationId === conversation.id)}
          pending={workspace.snapshot.pending.filter((value) => value.conversationId === conversation.id)}
          traceSource={traceSource}
          traceReady={active && availability.ready}
          executionOptionsBlocked={options.blocked}
          executionOptionsControl={
            optionsClient &&
            source.preparePresentation && (
              <ConversationExecutionOptions
                client={optionsClient}
                agent={agent}
                conversationId={conversation.id}
                active={active}
                preparePresentation={source.preparePresentation}
              />
            )
          }
          images={sourceImageControls(
            adapter.quick,
            adapter.draftInstanceId,
            conversation,
            active && availability.ready ? readImage : undefined,
            (execution) => registry.actions.run(origin, source.label, execution, "cancelExecution"),
          )}
          knowledgeReferences={{
            pinned: active && availability.ready ? readPinned : undefined,
            addPinned: (path) => adapter.quick.addKnowledgeReference(adapter.draftInstanceId, conversation.id, path),
            values: adapter.quick.messageDraft(adapter.draftInstanceId, conversation.id).knowledgeReferences,
            remove: (path) => adapter.quick.removeKnowledgeReference(adapter.draftInstanceId, conversation.id, path),
            read:
              active && availability.ready
                ? (path) =>
                    read(() => client.bridge.remoteKnowledgeDocument({ ...target, documentId: path.slice(0, -3) }))
                : undefined,
          }}
          pathReferences={{
            search: active && availability.ready ? searchPaths : undefined,
            values: adapter.quick.messageDraft(adapter.draftInstanceId, conversation.id).references,
            add: (reference, text) =>
              adapter.quick.addSourceReference(adapter.draftInstanceId, conversation.id, reference, text),
            remove: (path) => adapter.quick.removeSourceReference(adapter.draftInstanceId, conversation.id, path),
          }}
          draft={{
            text: adapter.quick.messageDraft(adapter.draftInstanceId, conversation.id).text,
            set: (value) => {
              const previous = adapter.quick.messageDraft(adapter.draftInstanceId, conversation.id).text;
              adapter.quick.setSourceMessage(
                adapter.draftInstanceId,
                conversation.id,
                typeof value === "function" ? value(previous) : value,
              );
            },
          }}
          offline={!availability.ready}
          canSend={active && availability.writable && !!engine?.available && bound && bindingRead}
          onContinueConfiguration={
            active && availability.writable ? (id) => continueRemoteConfiguration(client, origin, id) : undefined
          }
          canStartInOtherDirectory={active && availability.writable}
          canSteer={!!engine?.nativeSteering && !agent.manuallyPaused}
          canReconcile={!!engine?.readOnlyReconciliation}
          agentBlocked={workspace.snapshot.executions.some(
            (value) => value.agentId === agent.id && value.status === "unknown",
          )}
          onStartInOtherDirectory={(invoker) => source.chooseDirectory(conversation.id, invoker)}
          renderTitleMenu={(directoryItem) => (
            <ConversationProjectMenu
              conversation={conversation}
              projects={workspace.snapshot.projects ?? []}
              ready={active && availability.writable}
              read={async () => {
                if (client.sources.owner !== origin.primaryInstanceId) return;
                const scope = client.sources.capture(target);
                const result = await client.refreshPendingSnapshot(target, true);
                client.sources.assert(scope);
                return result?.conversations.find(({ id }) => id === conversation.id);
              }}
              move={async (input) => {
                if (client.sources.owner !== origin.primaryInstanceId)
                  throw beforeRemoteDispatch("原会话属于其他主 Server。");
                const scope = client.sources.capture(target, true);
                const requestId = randomId();
                const value = await client.mutation(
                  target,
                  () => client.bridge.moveRemoteConversationProject({ ...target, ...input, requestId }),
                  { requestId, action: "moveConversationProject" },
                  scope,
                );
                if (!value) throw Error("原项目归属回执缺失，请只读核对。");
                return value;
              }}
            >
              {(projectItems) => (
                <RenameConversation
                  active={active}
                  preparePresentation={source.preparePresentation}
                  client={adapter.titles}
                  conversation={conversation}
                  ready={active && availability.writable}
                  menuItems={
                    <>
                      {directoryItem}
                      {projectItems}
                    </>
                  }
                />
              )}
            </ConversationProjectMenu>
          )}
        />
      </div>
    </div>
  );
}

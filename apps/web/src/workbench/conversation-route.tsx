import { PrimarySourceChooserContext } from "./features/primary-sources";
import { Confirmation, ConfirmationText, ConfirmationActions } from "./components/ui/confirmation";
import type { ReadPinnedKnowledge } from "./features/knowledge/pinned-picker";
import { sourceImageControls } from "./features/conversation-images/source";
import { searchPathReferences } from "./features/path-references/paths";
import { ConversationProjectMenu } from "./features/projects/conversation-project-menu";
import { primaryPendingSource } from "./features/pending/target";
import { AgentPauseNotice } from "./features/agent-pause";
import { knownIntentRejection } from "./store/intent-store";
import { ConversationExecutionOptions, useExecutionOptions } from "./features/execution-preferences/control";
import { useCallback, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useAgentBinding } from "./use-workbench-session";
import { hasLocalPrimaryServer, type DesktopBridge } from "@cwb/desktop-contracts";
import { Button } from "./components/ui/button";
import { ConversationView } from "./features/conversation";
import { engineName } from "./features/engine-label";
import { ConnectedRenameConversation as RenameConversation } from "./features/quick-conversation/titles";

import { useWorkbenchClients } from "./clients-context";
import type { WorkbenchShell } from "./use-workbench-shell";

export function PrimaryConversationPane({
  shell,
  bridge,
  instanceId,
  conversationId,
  active,
}: {
  shell: WorkbenchShell;
  bridge: DesktopBridge;
  instanceId: string;
  conversationId: string;
  active: boolean;
}) {
  const sourceChooser = useContext(PrimarySourceChooserContext);
  const { quickClient, conversationPanes, executionPreferencesSources, browserClient } = useWorkbenchClients();
  useSyncExternalStore(quickClient.subscribe, quickClient.getSnapshot);
  const paneBridge = useMemo(
    () => ({
      sendMessage: (...args: Parameters<DesktopBridge["sendMessage"]>) =>
        conversationPanes.runPrimary(instanceId, () => bridge.sendMessage(...args)),
      steerMessage: (...args: Parameters<DesktopBridge["steerMessage"]>) =>
        conversationPanes.runPrimary(instanceId, () => bridge.steerMessage(...args)),
      snapshot: () => conversationPanes.runPrimary(instanceId, () => bridge.snapshot()),
    }),
    [bridge, conversationPanes, instanceId],
  );
  const sameSource = shell.desktop.instanceId === instanceId;
  const snapshot = sameSource ? shell.snapshot : undefined;
  const conversation = snapshot?.conversations.find((value) => value.id === conversationId && !value.purpose);
  const agent = snapshot?.agents.find((value) => value.id === conversation?.agentId);
  const project = snapshot?.projects?.find((value) => value.id === conversation?.projectId);
  const ready = sameSource && shell.ready;
  const { agentBinding } = useAgentBinding(bridge, ready && active, agent?.id);
  const agentEngine = snapshot?.engines.find((value) => value.id === agent?.engine);
  const executions = snapshot?.executions.filter((value) => value.conversationId === conversationId) ?? [];
  const requests = snapshot?.pending.filter((value) => value.conversationId === conversationId) ?? [];
  const unresolvedContinuations = useRef(new Set<string>());
  useEffect(() => {
    if (!snapshot) return;
    for (const id of unresolvedContinuations.current)
      if (snapshot.executions.some((item) => item.id === id && item.status !== "configuration-blocked"))
        unresolvedContinuations.current.delete(id);
  }, [snapshot]);

  const { navigate, traceSource } = shell;
  const selectedAgent = agent?.id;
  const selectedProject = project?.id;
  const optionsClient = executionPreferencesSources.get({ kind: "primary", instanceId, label: "主 Server" });
  const options = useExecutionOptions(
    optionsClient,
    conversation?.id,
    agent?.engine,
    conversation?.executionPreferences,
    agent?.id,
  );
  const readImage = useCallback(
    (executionId: string, id: string) =>
      conversationPanes.runPrimary(instanceId, () => bridge.conversationImage({ conversationId, executionId, id })),
    [bridge, conversationId, conversationPanes, instanceId],
  );
  const readPinned = useCallback<ReadPinnedKnowledge>(
    (query) => conversationPanes.runPrimary(instanceId, () => bridge.knowledgeList({ ...query, conversationId })),
    [bridge, conversationPanes, instanceId, conversationId],
  );
  const searchPaths = useCallback(
    (query: string, current: () => boolean) =>
      conversationPanes.runPrimary(instanceId, () => searchPathReferences(bridge, { conversationId }, query, current)),
    [bridge, conversationPanes, instanceId, conversationId],
  );
  if (!agent || !conversation)
    return <p role="status">{ready ? "此普通会话不可用。" : "原执行来源尚未连接，保留此标签。"}</p>;
  return (
    <div className="source-conversation-pane flex h-full min-h-0 min-w-0 flex-col overflow-hidden max-remote-dock-narrow:in-[.remote-dock-region]:overflow-y-auto">
      <AgentPauseNotice agent={agent} onConfigure={(agentId) => navigate({ kind: "agent-configuration", agentId })} />
      {!agentEngine?.available && (
        <Confirmation role="status">
          {engineName(agent.engine)} 当前未安装或不可用。配置和文档仍可编辑，发送与原生操作暂不可用。
        </Confirmation>
      )}
      {!agentBinding?.configurationId && (
        <Confirmation role="status">
          {agentBinding ? "此 Agent 还未选择连接配置，暂时不能发送消息。" : "正在核对 Agent 的连接配置。"}
          <ConfirmationActions>
            <Button
              type="button"
              size="sm"
              variant="outline"

              onClick={() => selectedAgent && navigate({ kind: "agent-configuration", agentId: selectedAgent })}
            >
              配置 Agent
            </Button>
          </ConfirmationActions>
        </Confirmation>
      )}
      <div className="conversation-pane-content flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden [container:conversation-pane/size] max-remote-dock-narrow:in-[.remote-dock-region]:min-h-[var(--remote-pane-min-height)]">
        <ConversationView
          preparePresentation={() => browserClient.coverPresentation()}
          readingActive={active}
          projectLabel={
            project
              ? {
                  name: project.name,
                  archived: project.archived,
                  open: () => navigate({ kind: "project", projectId: project.id, agentId: selectedAgent }),
                }
              : undefined
          }
          previewAddresses={{
            label: "主 Server",
            open: bridge.openPreviewAddress,
            localPrimaryId: sameSource && hasLocalPrimaryServer(shell.desktop) ? instanceId : undefined,
          }}
          requestSource={primaryPendingSource(instanceId)}
          responseOwner={bridge}
          requestReady={ready}
          onCancelExecution={(execution) =>
            conversationPanes.runPrimary(instanceId, () => bridge.cancelExecution(execution.id))
          }
          respondRequest={(response) => conversationPanes.runPrimary(instanceId, () => bridge.respond(response))}
          markRead={
            ready
              ? (through) =>
                  conversationPanes.runPrimary(instanceId, () =>
                    bridge.markConversationRead({ conversationId, through }),
                  )
              : undefined
          }
          key={conversation.id}
          accessibleName={`${conversation.title ?? "会话"} · ${conversation.id}`}
          intentClient={conversationPanes.getPrimary(instanceId, conversation.id, agent.id)}
          executionOptionsBlocked={options.blocked}
          executionOptionsControl={
            optionsClient && (
              <ConversationExecutionOptions
                active={active}
                client={optionsClient}
                agent={agent}
                conversationId={conversation.id}
                preparePresentation={() => browserClient.coverPresentation()}
              />
            )
          }
          traceSource={traceSource}
          traceReady={ready && active}
          pending={requests}
          images={sourceImageControls(
            quickClient,
            instanceId,
            conversation,
            ready && active ? readImage : undefined,
            (execution) => conversationPanes.runPrimary(instanceId, () => bridge.cancelExecution(execution.id)),
          )}
          knowledgeReferences={{
            pinned: ready && active ? readPinned : undefined,
            addPinned: (path) => quickClient.addKnowledgeReference(instanceId, conversation.id, path),
            values: quickClient.messageDraft(instanceId, conversation.id).knowledgeReferences,
            remove: (path) => quickClient.removeKnowledgeReference(instanceId, conversation.id, path),
            read:
              ready && active
                ? (path) => conversationPanes.runPrimary(instanceId, () => bridge.knowledgeDocument(path.slice(0, -3)))
                : undefined,
          }}
          pathReferences={{
            search: ready && active ? searchPaths : undefined,
            values: quickClient.messageDraft(instanceId, conversation.id).references,
            add: (reference, text) => quickClient.addSourceReference(instanceId, conversation.id, reference, text),
            remove: (path) => quickClient.removeSourceReference(instanceId, conversation.id, path),
          }}
          draft={{
            text: quickClient.messageDraft(instanceId, conversation.id).text,
            set: (value) => {
              const previous = quickClient.messageDraft(instanceId, conversation.id).text;
              quickClient.setSourceMessage(
                instanceId,
                conversation.id,
                typeof value === "function" ? value(previous) : value,
              );
            },
          }}
          renderTitleMenu={(directoryItem) => (
            <ConversationProjectMenu
              conversation={conversation}
              projects={snapshot?.projects ?? []}
              ready={active && ready}
              read={async () =>
                (await shell.readLatest(instanceId))?.conversations.find(({ id }) => id === conversation.id)
              }
              move={async (input) => {
                const value = await conversationPanes.runPrimary(instanceId, () =>
                  bridge.moveConversationProject(input),
                );
                await shell.refresh();
                return value;
              }}
            >
              {(projectItems) => (
                <RenameConversation
                  active={active}
                  preparePresentation={() => browserClient.coverPresentation()}
                  conversation={conversation}
                  ready={ready}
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

          bridge={paneBridge}
          agent={agent}
          conversation={conversation}
          executions={executions}
          offline={shell.desktop.status === "failed"}
          canSend={
            ready &&
            active &&
            !!agentEngine?.available &&
            agentBinding?.agentId === agent.id &&
            !!agentBinding.configurationId
          }
          onContinueConfiguration={
            active && ready
              ? async (id) => {
                  if (unresolvedContinuations.current.has(id)) {
                    await shell.refresh();
                    throw Error("原继续结果待核对，已只读刷新，未重复提交。");
                  }
                  try {
                    await conversationPanes.runPrimary(instanceId, () => bridge.continueConfigurationConflict(id));
                  } catch (error) {
                    if (!knownIntentRejection(error)) unresolvedContinuations.current.add(id);
                    throw error;
                  }
                  await shell.refresh();
                }
              : undefined
          }
          canStartInOtherDirectory={active && ready}
          onStartInOtherDirectory={async (invoker) => {
            const current = shell.capture();
            const cwd = await conversationPanes.runPrimary(instanceId, () =>
              invoker && sourceChooser ? sourceChooser.chooseDirectoryFrom(invoker) : bridge.chooseDirectory(),
            );
            if (cwd && current()) shell.beginDirectoryConversation(conversation, cwd);
          }}
          canSteer={!!agentEngine?.nativeSteering && !agent.manuallyPaused}
          canReconcile={!!agentEngine?.readOnlyReconciliation}
          steering={snapshot?.steering.filter((item) => item.conversationId === conversation.id) ?? []}
          agentBlocked={
            snapshot?.executions.some((value) => value.agentId === agent.id && value.status === "unknown") ?? false
          }
        />
      </div>
    </div>
  );
}

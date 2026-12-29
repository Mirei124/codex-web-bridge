import { NativeDockNavigation } from "../native-sessions/dock-navigation";
import { useNativeDirectory } from "../native-sessions/directory";
import { filterNativeEntries, NativeNavigationRow } from "../native-sessions/navigation";
import { NativeWorkspace } from "../native-sessions/workspace";
import type { NativeSessionDirectoryEntry } from "@cwb/runtime-core";
import { NativeEntryContext } from "../native-sessions/entry";
import { WorkerSidebarRegistration, type PageSidebar } from "../../components/ui/page-sidebar";
import { remoteSourceKey } from "./source-scope";
import { FieldDescription } from "../../components/ui/field-description";
import { FormError, ConnectionNotice } from "../../components/ui/status";
import { NativeSelect } from "../../components/ui/native-select";
import { CronSourceNavigation } from "../cron/source";
import { continueRemoteConfiguration } from "../pending/remote-continue";
import { workerPendingSource } from "../pending/target";
import { conversationStatus, pendingConversationIds } from "../../navigation/conversation-status";
import { RemoteConversationDock } from "./dock";
import type { RemotePaneSource } from "./pane-source";
import { useContext, useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { Input } from "../../components/ui/input";
import { NavigationFilterBar } from "../../navigation/filter-bar";
import { NavigationFilterSummary } from "../../navigation/filter-summary";
import { errorMessage } from "../../client";
import { Button } from "../../components/ui/button";
import { AgentSettingsDirectory, agentSettingsDeviceLabel } from "../agent-settings-directory";
import { CreateAgent } from "../create-forms";
import { Label } from "../../components/ui/label";
import { randomId } from "../../random-id";
import { AgentConfiguration } from "../agent-configuration";
import { RemoteCron } from "../cron/remote-page";
import { RemoteEngineConfigurationsAdapter } from "../engine-configurations/remote";
import { RemoteEngineConfigurations } from "../engine-configurations/remote-page";
import { engineName } from "../engine-label";
import { RemoteKnowledge } from "../knowledge/remote-page";
import { PreferencesPage } from "../preferences/page";
import { RemoteProjects } from "../projects/remote-page";
import { QuickConversation } from "../quick-conversation/page";
import { ActivityPanel } from "../requests";
import { RemoteResources } from "../resources/remote-page";
import { DirectoryPicker } from "./directory-picker";
import { useRemoteWorkspaceModel } from "./workspace-model";
import { knownRejection } from "./client";
export function RemoteWorkspace(props: Parameters<typeof useRemoteWorkspaceModel>[0]) {
  const owner = props.primaryInstanceId ?? props.client.sources.owner;
  if (!owner) return <p role="status">正在核对远端所属主 Server。</p>;
  return (
    <ScopedRemoteWorkspace
      key={JSON.stringify([owner, props.workspace.target.hostId, props.workspace.target.instanceId])}
      {...props}
      primaryInstanceId={owner}
    />
  );
}
function ScopedRemoteWorkspace(props: Parameters<typeof useRemoteWorkspaceModel>[0]) {
  return <RemoteWorkspaceView model={useRemoteWorkspaceModel(props)} />;
}

function RemoteWorkspaceView({ model }: { model: ReturnType<typeof useRemoteWorkspaceModel> }) {
  const [knowledgeDocumentId, setKnowledgeDocumentId] = useState<string>();
  const [engineBack, setEngineBack] = useState<
    "new-agent" | "agent" | "preferences" | "conversation" | "agent-settings"
  >("conversation");
  const [agentBack, setAgentBack] = useState<"agent-settings" | "conversation">("conversation");
  const [newAgentBack, setNewAgentBack] = useState<"agent-settings" | "conversation">("agent-settings");
  const [focusedCronRun, setFocusedCronRun] = useState<string>();
  const {
    origin,
    registry,
    ioEpoch,
    dockRequest,
    chooseDirectory,
    cancelDirectory,
    selectDirectory,
    dark,
    navigationScope,
    navigation,
    navigationLists,
    preparePresentation,
    executionPreferencesSources,
    client,
    workspace,
    connected,
    connectionGeneration,
    writable,
    busy,
    requestedGroup,
    onOpenGroup,
    onAgentDevice,
    visible,
    groupActivity,
    projectRequest,
    setProjectRequest,
    setProjectPicking,
    setResourcePicking,
    setEnginePicking,
    projectNonce,
    target,
    snapshot,
    directoryChoice,
    quickPicking,
    setQuickPicking,
    quickAdapter,
    preferenceState,
    quickState,
    agentDocumentsAdapter,
    resourcesAdapter,
    leaveRegistration,
    agentId,
    setAgentId,
    conversationId,
    setConversationId,
    quickDraftKey,
    setQuickDraftKey,
    panel,
    setPanel,
    agentSetup,
    bindingDrafts,
    setBindingDrafts,
    formReviewed,
    setFormReviewed,
    uncertainActions,
    unknownForm,
    unknownBinding,
    setUnknownBinding,
    formBusy,
    setFormBusy,
    error,
    setError,
    directoryFor,
    agent,
    conversation,
    engineInfo,
    canWrite,
    selectAgent,
    begin,
    activityBridge,
  } = model;
  useEffect(() => {
    if (requestedGroup?.agentId) setAgentBack("conversation");
  }, [requestedGroup?.agentId]);
  useEffect(() => {
    if (requestedGroup?.documentId) setKnowledgeDocumentId(requestedGroup.documentId);
  }, [requestedGroup?.documentId, requestedGroup?.nonce]);
  const engineAdapter = useMemo(
    () => new RemoteEngineConfigurationsAdapter(client, target),
    [client, target.hostId, target.instanceId],
  );
  useSyncExternalStore(engineAdapter.configurations.subscribe, engineAdapter.configurations.getState);
  const workspaceId = useId();
  const deviceLabel =
    client.sources.owner === origin.primaryInstanceId
      ? (client.getSnapshot().hosts.find((host) => host.id === target.hostId)?.name ?? quickAdapter.deviceLabel)
      : quickAdapter.deviceLabel;
  const source = useMemo<RemotePaneSource>(
    () => ({
      origin,
      registry,
      client,
      workspace,
      label: deviceLabel,
      connected,
      writable: canWrite && !busy && !formBusy && !unknownForm,
      epoch: ioEpoch,
      options: executionPreferencesSources,
      preparePresentation,
      resources: resourcesAdapter.resources,
      manageResources: () => {
        setPanel("resources");
      },
      configure: (id) => {
        if (formBusy || unknownForm) return;
        setAgentBack("conversation");
        setAgentId(id);
        begin("agent");
      },
      project: (id) => {
        setProjectRequest({ projectId: id, nonce: ++projectNonce.current });
        setPanel("projects");
      },
      chooseDirectory,
      cancelDirectory,
    }),
    [
      origin,
      registry,
      client,
      workspace,
      deviceLabel,
      connected,
      canWrite,
      busy,
      formBusy,
      unknownForm,
      ioEpoch,
      executionPreferencesSources,
      preparePresentation,
      resourcesAdapter,
      panel,
      chooseDirectory,
      cancelDirectory,
    ],
  );
  const nativeEntry = useContext(NativeEntryContext);
  const management = ["agent-settings", "agent", "new-agent", "engine-configurations"].includes(panel);
  const host = client.getSnapshot().hosts.find((value) => value.id === target.hostId);
  const managementLabel = host ? agentSettingsDeviceLabel(host) : deviceLabel;
  const [nativeOpen, setNativeOpen] = useState<NativeSessionDirectoryEntry>();
  const nativeEntries = useNativeDirectory(client.bridge, visible, target.instanceId, target.hostId);
  const visibleNative = filterNativeEntries(nativeEntries, navigation.filters);
  const dockOpen = useContext(NativeDockNavigation);
  const openNative = (entry: NativeSessionDirectoryEntry) => {
    if (dockOpen) {
      dockOpen({
        kind: "native-conversation",
        associationId: entry.id,
        nativeDeviceId: entry.deviceId,
        hostId: target.hostId,
        remoteInstanceId: target.instanceId,
      });
      return;
    }
    if (panel === "projects" && entry.projectId)
      setProjectRequest({ projectId: entry.projectId, nonce: ++projectNonce.current });
    setNativeOpen(entry);
  };
  const selectedHidden = !!conversation && !navigationLists.conversations.some((value) => value.id === conversation.id);
  const pendingIds = pendingConversationIds(snapshot.pending, snapshot.executions);
  const conversationLabel = (value: (typeof navigationLists.conversations)[number]) => {
    const status = conversationStatus(value, pendingIds);
    return `${value.title ?? "会话"}${status.unread ? " · 未读" : ""}${status.pending ? " · 待处理" : ""}`;
  };

  const conversationsByAgent = new Map<string, typeof navigationLists.conversations>();
  for (const value of navigationLists.conversations) {
    const group = conversationsByAgent.get(value.agentId) ?? [];
    group.push(value);
    conversationsByAgent.set(value.agentId, group);
  }
  const owners = new Map(snapshot.agents.map((value) => [value.id, value]));
  const beginOrdinaryConversation = () => {
    setQuickDraftKey("private");
    if (preferenceState.value)
      quickAdapter.quick.begin(
        "private",
        snapshot.agents.find((item) => item.id === agentId && !item.archived)?.id ??
          snapshot.agents.find((item) => item.id === preferenceState.value?.defaultAgentId && !item.archived)?.id ??
          "",
        preferenceState.value,
      );
    else void quickAdapter.preferences.refresh();
    setPanel("new-conversation");
  };
  const agentDirectory = panel === "agent-settings" || (panel === "agent" && agentBack === "agent-settings");
  const reportSidebar = useContext(WorkerSidebarRegistration);
  const workerSidebar: PageSidebar | undefined = agentDirectory
    ? "agent-settings"
    : panel === "resources" || panel === "knowledge" || panel === "engine-configurations"
      ? panel
      : undefined;
  useEffect(() => {
    if (visible && reportSidebar) return reportSidebar(workspaceId, workerSidebar);
  }, [visible, reportSidebar, workspaceId, workerSidebar]);
  const directoryAgent = agent ?? snapshot.agents.find((item) => !item.archived) ?? snapshot.agents[0];
  const renderEngineSettings = (active: boolean, sidebarHeader?: React.ReactNode) => (
    <RemoteEngineConfigurations
      providedAdapter={engineAdapter}
      sidebarHeader={sidebarHeader}
      devices={client}
      workspace={workspace}
      connected={connected}
      generation={connectionGeneration}
      active={active}
      ready={canWrite && !busy}
      deviceLabel={managementLabel}
      closeLabel={
        {
          "new-agent": "返回新建 Agent",
          agent: "返回 Agent 详情",
          preferences: "返回远端设置",
          conversation: "返回远端会话",
          "agent-settings": "返回 Agent 设置",
        }[engineBack]
      }
      onClose={() => setPanel(engineBack)}
      onPicking={setEnginePicking}
    />
  );
  const clearBindingDraft = (id: string, selected: string) =>
    setBindingDrafts((previous) => {
      const { [id]: draft, ...remaining } = previous;
      return draft === selected ? remaining : previous;
    });
  const refreshBinding = async () => {
    setFormBusy(true);
    setError(undefined);
    try {
      if (!(await client.refreshWhenIdle(target, () => client.sources.owner === origin.primaryInstanceId))) return;
      if (!unknownBinding) return;
      setFormReviewed(true);
      const current = client.getSnapshot().workspaces[target.hostId];
      if (
        current?.target.instanceId === target.instanceId &&
        current.snapshot.agents.some(({ id }) => id === unknownBinding.agentId) &&
        (current.bindings[unknownBinding.agentId] ?? "") === unknownBinding.selected
      ) {
        clearBindingDraft(unknownBinding.agentId, unknownBinding.selected);
        setUnknownBinding(undefined);
        setFormReviewed(false);
      } else setError("已读取远端状态，仍不能确认原操作。保留记录，不会重新提交。");
    } catch (failure) {
      setError(errorMessage(failure, "无法读取连接配置。"));
    } finally {
      setFormBusy(false);
    }
  };
  function renderAgentDetail(agent: NonNullable<(typeof workspace.snapshot.agents)[number]>) {
    const bindingProfiles = workspace.profiles.filter((profile) => profile.engine === agent.engine);
    const bindingSelected = bindingDrafts[agent.id] ?? workspace.bindings[agent.id] ?? "";
    const openEngineSettings = () => {
      if (setPanel("engine-configurations")) setEngineBack("agent");
    };
    return (
      <AgentConfiguration
        embedded={agentDirectory}
        key={agent.id}
        client={agentDocumentsAdapter.documents}
        profileDrafts={client.agentProfiles}
        profileScope={remoteSourceKey(origin)}
        back={
          agentDirectory
            ? undefined
            : {
                label: agentBack === "agent-settings" ? "返回 Agent 设置" : "返回远端会话",
                onBack: () => setPanel(agentBack),
              }
        }
        agent={agent}
        ready={canWrite && !busy}
        headingLevel={2}
        deviceLabel={managementLabel}
        leaveRegistration={visible ? leaveRegistration : undefined}
        bindingDirty={() =>
          formBusy ||
          unknownForm ||
          (bindingDrafts[agent.id] ?? workspace.bindings[agent.id] ?? "") !== (workspace.bindings[agent.id] ?? "")
        }
        onSaveProfile={(profile) =>
          client.saveAgentProfile({ ...target, requestId: randomId(), agentId: agent.id, profile })
        }
        onSetArchived={async (archived) => {
          const requestId = randomId();
          await client.mutation(
            target,
            () => client.bridge.setRemoteAgentArchived({ ...target, requestId, agentId: agent.id, archived }),
            { requestId, action: "setAgentArchived" },
          );
          await quickAdapter.preferences.refresh();
        }}
        onSetPaused={async (paused) => {
          const requestId = randomId();
          await client.mutation(
            target,
            () => client.bridge.setRemoteAgentPaused({ ...target, requestId, agentId: agent.id, paused }),
            { requestId, action: "setAgentPaused" },
          );
        }}
        resources={resourcesAdapter.resources}
        connection={{
          heading: `${agent.name ?? "Agent"} 的连接配置`,
          label: "连接配置",
          profiles: bindingProfiles,
          selected: bindingSelected,
          saved: workspace.bindings[agent.id] ?? "",
          loaded: connected,
          busy: formBusy,
          locked: !!unknownForm,
          change: (value) => setBindingDrafts((values) => ({ ...values, [agent.id]: value })),
          refresh: () => void refreshBinding(),
          onManage: openEngineSettings,
          prepareSave() {
            const scope = client.sources.capture(target, true);
            return async () => {
              setFormBusy(true);
              setFormReviewed(false);
              setError(undefined);
              const requestId = randomId();
              try {
                await client.bindAgentEngineConfiguration(
                  { ...target, requestId, agentId: agent.id, configurationId: bindingSelected || null },
                  scope,
                );
                clearBindingDraft(agent.id, bindingSelected);
              } catch (failure) {
                setError(errorMessage(failure, "设备操作未完成，请核对连接与记录。"));
                if (!knownRejection(failure) && !(failure instanceof Error && "beforeDispatch" in failure))
                  setUnknownBinding({ agentId: agent.id, selected: bindingSelected });
                throw failure;
              } finally {
                setFormBusy(false);
              }
            };
          },
        }}
      />
    );
  }
  if (nativeOpen)
    return (
      <NativeWorkspace
        bridge={client.bridge}
        instanceId={target.instanceId}
        hostId={target.hostId}
        active={visible}
        projectCatalog={snapshot.projects}
        deviceId={nativeOpen.deviceId}
        associationId={nativeOpen.id}
        onBack={() => setNativeOpen(undefined)}
      />
    );
  return (
    <div className="remote-workspace flex min-h-[var(--remote-workspace-min-height)] min-w-0 flex-1 flex-col">
      {management && !connected && (
        <p role="status">
          {deviceLabel} · 未连接，以下为此前读取的快照
          {workspace.observedAt && ` · 更新于 ${new Date(workspace.observedAt).toLocaleString()}`}
        </p>
      )}
      <form
        hidden={management}
        role="search"
        className="grid min-w-0 grid-cols-1 gap-2 pb-3 hidden:hidden [&>button]:justify-self-start"
        onSubmit={(event) => event.preventDefault()}
      >
        {!management && (
          <p>
            {deviceLabel} · {connected ? "当前执行设备" : "未连接，以下为此前读取的快照"}
            {!connected && workspace.observedAt && ` · 更新于 ${new Date(workspace.observedAt).toLocaleString()}`}
          </p>
        )}
        <Label htmlFor={`${workspaceId}-search`}>查找此设备的会话</Label>
        <Input
          id={`${workspaceId}-search`}
          type="search"
          value={navigation.filters.search}
          onChange={(event) => navigation.updateFilters({ search: event.target.value })}
        />
        <NavigationFilterBar
          triggerId={`${workspaceId}-navigation-filter`}
          key={navigationScope}
          active={visible}
          scope="conversations"
          {...navigation}
          agents={snapshot.agents}
          projects={snapshot.projects ?? []}
          preparePresentation={
            preparePresentation ?? (() => Promise.reject(Error("无法取得网页展示控制，请从工作台打开筛选。")))
          }
        />
        <NavigationFilterSummary
          triggerId={`${workspaceId}-navigation-filter`}
          {...navigation}
          agents={snapshot.agents}
          projects={snapshot.projects ?? []}
          scope="conversations"
          scopeLabel={deviceLabel}
        />
        {selectedHidden && <p role="status">当前会话被筛选隐藏，页面与任务保持不变。</p>}
        {!visibleNative.length && navigationLists.conversations.length === 0 && (
          <p>{connected ? "没有符合筛选的普通会话" : "设备未连接，无法确认最新会话"}</p>
        )}
      </form>
      {panel === "conversation" && visibleNative.length > 0 && (
        <section className="grid gap-1" aria-label="远端原生会话">
          {visibleNative.map((entry) => (
            <NativeNavigationRow key={entry.id} entry={entry} onOpen={openNative} />
          ))}
        </section>
      )}
      <div className="flex min-w-0 flex-wrap items-end gap-3 pb-3 hidden:hidden" hidden={management}>
        <div className="grid min-w-40 flex-1 gap-2">
          <Label htmlFor={`${workspaceId}-remote-agent`}>远端 Agent</Label>
          <NativeSelect
            disabled={unknownForm || formBusy}
            id={`${workspaceId}-remote-agent`}
            value={agentId ?? ""}
            onChange={(event) => selectAgent(event.target.value)}
          >
            <option value="">选择 Agent</option>
            {snapshot.agents.map((value) => (
              <option key={value.id} value={value.id}>
                {value.name ?? value.id} · {engineName(value.engine)}
                {value.archived ? " · 已归档" : ""}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid min-w-40 flex-1 gap-2">
          <Label htmlFor={`${workspaceId}-remote-conversation`}>远端会话</Label>
          <NativeSelect
            disabled={unknownForm || formBusy}
            id={`${workspaceId}-remote-conversation`}
            value={conversationId ?? ""}
            onChange={(event) => {
              setConversationId(event.target.value || undefined);
              if (panel !== "agent") setPanel("conversation");
            }}
          >
            <option value="">选择会话</option>
            {selectedHidden && conversation && (
              <option value={conversation.id}>{conversationLabel(conversation)}（当前，已被筛选隐藏）</option>
            )}
            {[...conversationsByAgent].map(([ownerId, conversations]) => (
              <optgroup key={ownerId} label={owners.get(ownerId)?.name ?? ownerId}>
                {conversations.map((value) => (
                  <option key={value.id} value={value.id}>
                    {conversationLabel(value)}
                  </option>
                ))}
              </optgroup>
            ))}
          </NativeSelect>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"

            disabled={!connected}
            onClick={() => setPanel("preferences")}
          >
            默认设置
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!connected}
            onClick={() =>
              nativeEntry?.launch({
                kind: "import",
                hostId: origin.hostId,
                project: snapshot.projects?.find(
                  (value) => value.id === (projectRequest?.projectId ?? conversation?.projectId),
                ),
              })
            }
          >
            导入原生会话
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!connected}
            onClick={() =>
              nativeEntry?.launch({
                kind: "start",
                hostId: origin.hostId,
                project: snapshot.projects?.find(
                  (value) => value.id === (projectRequest?.projectId ?? conversation?.projectId),
                ),
              })
            }
          >
            新建原生会话
          </Button>
          {!agent && (
            <Button type="button" disabled={!canWrite} onClick={beginOrdinaryConversation}>
              新建会话
            </Button>
          )}

          <Button
            type="button"
            variant="outline"

            disabled={unknownForm || formBusy}
            onClick={() => setPanel("cron")}
          >
            计划任务
          </Button>
          <Button
            type="button"
            variant="outline"

            disabled={!connected || unknownForm || formBusy}
            onClick={() => setPanel("knowledge")}
          >
            知识库
          </Button>
          <Button
            type="button"
            variant="outline"

            disabled={!connected || unknownForm || formBusy}
            onClick={() => setPanel("resources")}
          >
            资源库
          </Button>
          <Button
            type="button"
            variant="outline"

            disabled={!connected || unknownForm || formBusy}
            onClick={() => {
              setProjectRequest({ nonce: ++projectNonce.current });
              setPanel("projects");
            }}
          >
            项目
          </Button>
          {agent && (
            <>
              <Button
                type="button"
                disabled={!canWrite || unknownForm || formBusy}
                onClick={() => {
                  if (panel === "conversation" && conversation?.projectId) {
                    setProjectRequest({
                      projectId: conversation.projectId,
                      newConversation: true,
                      nonce: ++projectNonce.current,
                    });
                    setPanel("projects");
                  } else beginOrdinaryConversation();
                }}
              >
                新建会话
              </Button>
            </>
          )}
        </div>
      </div>
      {error && <FormError>{error}</FormError>}
      {unknownBinding && (
        <ConnectionNotice role="alert">
          <p>此操作结果未确认。请先在设备页重新连接并核对远端记录，不会自动重发。</p>
          <Button
            type="button"
            variant="outline"

            disabled={!connected || busy || formBusy}
            onClick={() => void refreshBinding()}
          >
            只读核对
          </Button>
          {formReviewed && (
            <Button
              type="button"
              variant="outline"

              onClick={() => {
                clearBindingDraft(unknownBinding.agentId, unknownBinding.selected);
                setUnknownBinding(undefined);
                setFormReviewed(false);
                setError(undefined);
                setPanel("conversation");
              }}
            >
              不再提交此草稿，保留未知记录
            </Button>
          )}
        </ConnectionNotice>
      )}
      <CronSourceNavigation.Provider
        value={(runId) => {
          setFocusedCronRun(runId);
          setPanel("cron");
        }}
      >
        <RemoteConversationDock
          source={source}
          visible={visible && panel === "conversation" && !requestedGroup?.groupId}
          dark={dark}
          navigationToken={dockRequest}
          selectedConversationId={conversationId}
          onSelect={setConversationId}
        />
      </CronSourceNavigation.Provider>
      <RemoteProjects
        nativeConversations={nativeEntries}
        onNativeConversation={openNative}
        preparePresentation={preparePresentation}
        devices={client}
        workspace={workspace}
        connected={connected}
        generation={connectionGeneration}
        active={visible && panel === "projects"}
        writable={writable}
        busy={busy}
        deviceLabel={client.getSnapshot().hosts.find((host) => host.id === target.hostId)?.name ?? "远端设备"}
        requested={projectRequest}
        agentId={agentId}
        onPicking={setProjectPicking}
        onClose={() => setPanel("conversation")}
        canResumeDraft={(projectId) => {
          const draft = quickState.drafts.get(`project:${projectId}`);
          return !!draft && !draft.receipt;
        }}
        onOpenKnowledge={(id) => {
          setKnowledgeDocumentId(id);
          setPanel("knowledge");
        }}
        onStartUnassignedConversation={beginOrdinaryConversation}
        onStartConversation={(project) => {
          const key = `project:${project.id}`;
          if (project.archived) {
            const draft = quickState.drafts.get(key);
            if (draft && !draft.receipt) {
              setQuickDraftKey(key);
              setPanel("new-conversation");
            }
            return;
          }
          const defaults = preferenceState.value;
          if (!defaults) {
            setError("请先读取此设备的默认设置，再开始项目会话。");
            void quickAdapter.preferences.refresh();
            return;
          }
          const initial =
            project.defaultAgentId ??
            snapshot.agents.find((item) => item.id === agentId && !item.archived)?.id ??
            snapshot.agents.find((item) => item.id === defaults.defaultAgentId && !item.archived)?.id ??
            "";
          quickAdapter.quick.begin(key, initial, defaults, project);
          setQuickDraftKey(key);
          setPanel("new-conversation");
        }}
        onConversation={(value) => {
          setAgentId(value.agentId);
          setConversationId(value.id);
          setPanel("conversation");
        }}
      />
      {!agentDirectory && renderEngineSettings(visible && panel === "engine-configurations")}
      <RemoteCron
        focusedRun={focusedCronRun ?? requestedGroup?.cronRunId}
        onConfigureAgent={(id) => {
          setAgentBack("conversation");
          setAgentId(id);
          setPanel("agent");
        }}
        devices={client}
        workspace={workspace}
        connected={connected}
        generation={connectionGeneration}
        active={visible && panel === "cron"}
        ready={canWrite && !busy}
        deviceLabel={client.getSnapshot().hosts.find((host) => host.id === target.hostId)?.name ?? "远端设备"}
        onClose={() => setPanel("conversation")}
        onConversation={(id) => {
          const value = workspace.snapshot.conversations.find((c) => c.id === id);
          if (value?.purpose) {
            onOpenGroup?.(value.purpose.groupId);
          } else if (value) {
            setAgentId(value.agentId);
            setConversationId(value.id);
            setPanel("conversation");
          }
        }}
      />
      <RemoteKnowledge
        preparePresentation={preparePresentation}
        key={target.instanceId}
        documentId={knowledgeDocumentId}
        documentVisit={requestedGroup?.documentId ? requestedGroup.nonce : undefined}
        devices={client}
        workspace={workspace}
        connected={connected}
        generation={connectionGeneration}
        active={visible && panel === "knowledge"}
        ready={canWrite && !busy}
        deviceLabel={client.getSnapshot().hosts.find((host) => host.id === target.hostId)?.name ?? "远端设备"}
        onClose={() => {
          setKnowledgeDocumentId(undefined);
          setPanel("conversation");
        }}
        referenceTargets={
          canWrite && !busy
            ? {
                conversations: workspace.snapshot.conversations,
                add: (id, path) => quickAdapter.quick.addKnowledgeReference(quickAdapter.draftInstanceId, id, path),
                open: (id) => {
                  setConversationId(id);
                  setPanel("conversation");
                },
              }
            : undefined
        }
      />
      <RemoteResources
        documents={agentDocumentsAdapter.documents}
        adapter={resourcesAdapter}
        devices={client}
        workspace={workspace}
        connected={connected}
        generation={connectionGeneration}
        mode={visible && panel === "resources" ? "library" : undefined}
        ready={canWrite && !busy}
        deviceLabel={client.getSnapshot().hosts.find((host) => host.id === target.hostId)?.name ?? "远端设备"}
        onClose={() => setPanel("conversation")}
        onPicking={setResourcePicking}
      />
      {panel === "projects" ||
      panel === "resources" ||
      panel === "knowledge" ||
      panel === "engine-configurations" ||
      panel === "cron" ? null : agentDirectory ? (
        <AgentSettingsDirectory
          agents={snapshot.agents}
          ready={canWrite && !busy}
          managementDisabled={!!unknownForm || formBusy}
          deviceLabel={managementLabel + (connected ? "" : " · 离线快照")}
          hostId={target.hostId}
          hosts={client.getSnapshot().hosts}
          onDevice={onAgentDevice}
          selectedAgent={directoryAgent?.id}
          details={directoryAgent && renderAgentDetail(directoryAgent)}
          engines={(sidebarHeader) => renderEngineSettings(visible, sidebarHeader)}
          allowSectionChange={() => leaveRegistration?.current?.() ?? true}
          onBack={() => {
            if (setPanel("conversation")) setConversationId(conversationId);
          }}
          onCreate={() => {
            setNewAgentBack("agent-settings");
            begin("new-agent");
          }}
          onAgent={(id) => {
            if (id === directoryAgent?.id) return;
            if (panel === "agent" && leaveRegistration?.current?.() === false) return;
            if (!begin("agent")) return;
            setAgentBack("agent-settings");
            setAgentId(id);
          }}
          onEngines={() => {
            if (setPanel("engine-configurations")) setEngineBack("agent-settings");
          }}
        />
      ) : panel === "new-agent" ? (
        <CreateAgent
          client={agentSetup}
          bridge={agentSetup.bridge}
          engines={snapshot.engines}
          firstAgent={snapshot.agents.length === 0}
          writable={canWrite && !busy}
          deviceLabel={managementLabel}
          backLabel={newAgentBack === "agent-settings" ? "返回 Agent 设置" : "返回远端会话"}
          onCancel={() => setPanel(newAgentBack)}
          onConfigure={() => {
            if (setPanel("engine-configurations")) setEngineBack("new-agent");
          }}
          onCreated={(created) => {
            setAgentBack(newAgentBack);
            setAgentId(created.id);
            setPanel("agent");
            void client
              .refresh(target)
              .catch((failure) => setError(errorMessage(failure, "已创建 Agent，请刷新设备。")));
          }}
        />
      ) : panel === "agent" && agent && visible ? (
        renderAgentDetail(agent)
      ) : panel === "preferences" ? (
        <PreferencesPage
          client={quickAdapter.preferences}
          snapshot={snapshot}
          ready={canWrite && !busy}
          deviceLabel="当前远端设备"
          importDisabled={!canWrite || busy || !engineAdapter.configurations.canOpenImport()}
          onImport={() => {
            if (engineAdapter.configurations.canOpenImport() && setPanel("engine-configurations")) {
              engineAdapter.configurations.openImport();
              setEngineBack("preferences");
            }
          }}
          onConfigure={() => {
            if (setPanel("engine-configurations")) setEngineBack("preferences");
          }}
        />
      ) : panel === "new-conversation" ? (
        <>
          {!quickState.drafts.has(quickDraftKey) && (
            <div role="status">
              <p>{preferenceState.readError ?? "正在读取此设备的默认设置。"}</p>
              <Button
                type="button"
                disabled={!connected || preferenceState.loading}
                onClick={() => void quickAdapter.preferences.refresh()}
              >
                重新读取默认设置
              </Button>
            </div>
          )}
          <QuickConversation
            client={quickAdapter.quick}
            optionsClient={executionPreferencesSources?.get({
              kind: "remote",
              hostId: origin.hostId,
              instanceId: origin.instanceId,
              primaryInstanceId: origin.primaryInstanceId,
              label: deviceLabel,
            })}
            executionDeviceLabel={`远端 · ${deviceLabel}`}
            active={visible}
            preparePresentation={preparePresentation}
            draftKey={quickDraftKey}
            snapshot={snapshot}
            ready={canWrite && !busy}
            onCreated={(value) => {
              setAgentId(value.agentId);
              setConversationId(value.id);
              setPanel("conversation");
            }}
            onCancel={() => {
              const source = quickState.drafts.get(quickDraftKey)?.sourceConversationId;
              if (source) setConversationId(source);
              setPanel(quickDraftKey.startsWith("project:") ? "projects" : "conversation");
            }}
            onConfigure={(id) => {
              setAgentBack("conversation");
              setAgentId(id);
              setPanel("agent");
            }}
            onReloadDefaults={() => quickAdapter.preferences.readDefaults()}
          />
        </>
      ) : panel === "conversation" && snapshot.agents.length > 0 ? null : (
        <section className="grid min-w-0 gap-3 wrap-anywhere">
          <h2>{snapshot.agents.length ? "选择远端会话" : "在此设备开始工作"}</h2>
          <p>先创建连接配置与 Agent，再直接发送首条消息开启会话。所有执行与记录保存在此设备。</p>
          {!snapshot.agents.length && (
            <Button
              type="button"
              disabled={!canWrite || unknownForm || formBusy}
              onClick={() => {
                setNewAgentBack("conversation");
                begin("new-agent");
              }}
            >
              新建 Agent
            </Button>
          )}
          <FieldDescription>
            服务就绪后恢复已启用的计划，SSH 断开不暂停调度。本页定时读取状态，不自动重连或重发操作。
          </FieldDescription>
          {workspace.profiles.length > 0 && (
            <ul>
              {workspace.profiles.map((value) => (
                <li key={value.id}>
                  {value.name} · {engineName(value.engine)} · {value.model}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {!management && snapshot.conversations.some((conversation) => conversation.purpose) && (
        <section
          className="grid min-w-0 gap-3 wrap-anywhere"
          ref={groupActivity}
          tabIndex={-1}
          aria-label="群成员执行与授权"
        >
          <h2>群成员执行与授权</h2>
          <FieldDescription>此处只管理专用群执行，不提供私聊发送或目录切换。消息请回原群发送。</FieldDescription>
          {snapshot.conversations
            .filter(
              (conversation) =>
                conversation.purpose &&
                (!requestedGroup?.conversationId || conversation.id === requestedGroup.conversationId),
            )
            .map((conversation) => {
              const owner = snapshot.agents.find((agent) => agent.id === conversation.agentId),
                engine = snapshot.engines.find((value) => value.id === owner?.engine),
                executions = snapshot.executions.filter((execution) => execution.conversationId === conversation.id);
              return (
                <section key={conversation.id}>
                  <h3>
                    群{" "}
                    {requestedGroup?.groupId === conversation.purpose!.groupId
                      ? (requestedGroup.groupName ?? conversation.purpose!.groupId)
                      : conversation.purpose!.groupId}{" "}
                    · {owner?.name ?? conversation.agentId}
                  </h3>
                  <FieldDescription>专用成员 {conversation.purpose!.memberId}</FieldDescription>
                  <ActivityPanel
                    embedded
                    agents={snapshot.agents}
                    onConfigureAgent={(id) => {
                      setAgentBack("conversation");
                      setAgentId(id);
                      setPanel("agent");
                    }}
                    source={workerPendingSource(origin.primaryInstanceId, origin.hostId, origin.instanceId)}
                    responseOwner={client}
                    focusRequests={visible && !!requestedGroup?.groupId}
                    offline={!connected}
                    onContinueConfiguration={(id) => continueRemoteConfiguration(client, origin, id)}
                    label={`群成员执行 ${conversation.purpose!.groupId} ${conversation.purpose!.memberId}`}
                    bridge={activityBridge}
                    conversations={snapshot.conversations}
                    canReconcile={!!engine?.readOnlyReconciliation}
                    disabled={
                      !canWrite ||
                      executions.some(
                        (execution) =>
                          uncertainActions[execution.id] &&
                          !["completed", "failed", "cancelled"].includes(execution.status),
                      )
                    }
                    executions={executions}
                    requests={snapshot.pending.filter((request) => request.conversationId === conversation.id)}
                  />
                </section>
              );
            })}
        </section>
      )}
      {quickPicking && connected && visible && (
        <DirectoryPicker
          key={`${target.instanceId}:${connectionGeneration}:quick`}
          client={client}
          target={target}
          onClose={() => {
            directoryChoice.current?.();
            directoryChoice.current = undefined;
            setQuickPicking(false);
          }}
          onSelect={(value) => {
            directoryChoice.current?.(value);
            directoryChoice.current = undefined;
            setQuickPicking(false);
          }}
        />
      )}
      {directoryFor && connected && visible && (
        <DirectoryPicker
          key={`${origin.primaryInstanceId}:${target.instanceId}:${directoryFor.nonce}:${ioEpoch}`}
          client={client}
          target={target}
          scope={directoryFor.scope}
          sourceInvoker={directoryFor.sourceInvoker}
          onClose={() => cancelDirectory()}
          onSelect={(selection) => selectDirectory(directoryFor, selection)}
        />
      )}
    </div>
  );
}

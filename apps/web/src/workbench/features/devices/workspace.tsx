import { RemoteConversationDock } from "./dock";
import type { RemotePaneSource } from "./pane-source";
import { useId, useMemo } from "react";
import SemiInput from "@douyinfe/semi-ui/lib/es/input";
import { NavigationFilterDialog } from "../../navigation/filter-dialog";
import { NavigationFilterSummary } from "../../navigation/filter-summary";
import { errorMessage } from "../../client";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { randomId } from "../../random-id";
import { RemoteAgentDocuments } from "../agent-documents/remote-page";
import { RemoteCron } from "../cron/remote-page";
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
import "./workspace.css";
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
    agentId,
    setAgentId,
    conversationId,
    setConversationId,
    quickDraftKey,
    setQuickDraftKey,
    panel,
    setPanel,
    name,
    setName,
    engine,
    setEngine,
    newId,
    requestId,
    bindingDrafts,
    setBindingDrafts,
    formReviewed,
    setFormReviewed,
    uncertainActions,
    unknownForm,
    setUnknownForm,
    formBusy,
    setFormBusy,
    error,
    setError,
    directoryFor,
    agent,
    conversation,
    engineInfo,
    canWrite,
    unavailable,
    selectAgent,
    begin,
    formAction,
    activityBridge,
  } = model;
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
      configure: (id) => {
        if (formBusy || unknownForm) return;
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
      chooseDirectory,
      cancelDirectory,
    ],
  );
  const selectedHidden = !!conversation && !navigationLists.conversations.some((value) => value.id === conversation.id);

  return (
    <div className="remote-workspace">
      <form role="search" className="remote-navigation-filters" onSubmit={(event) => event.preventDefault()}>
        <p>
          {deviceLabel} · {connected ? "当前执行设备" : "未连接，以下为此前读取的快照"}
        </p>
        <label htmlFor={`${workspaceId}-search`}>查找此设备的会话</label>
        <SemiInput
          id={`${workspaceId}-search`}
          type="search"
          showClear
          value={navigation.filters.search}
          onChange={(search) => navigation.updateFilters({ search })}
        />
        <NavigationFilterDialog
          key={navigationScope}
          active={visible}
          scope="conversations"
          id={workspaceId}
          {...navigation}
          agents={snapshot.agents}
          projects={snapshot.projects ?? []}
          preparePresentation={
            preparePresentation ?? (() => Promise.reject(Error("无法取得网页展示控制，请从工作台打开筛选。")))
          }
        />
        <NavigationFilterSummary
          {...navigation}
          agents={snapshot.agents}
          projects={snapshot.projects ?? []}
          scope="conversations"
          scopeLabel={deviceLabel}
        />
        {selectedHidden && <p role="status">当前会话被筛选隐藏，页面与任务保持不变。</p>}
        {navigationLists.conversations.length === 0 && (
          <p>{connected ? "没有符合筛选的普通会话" : "设备未连接，无法确认最新会话"}</p>
        )}
      </form>
      <div className="remote-workspace-toolbar">
        <div>
          <Label htmlFor={`${workspaceId}-remote-agent`}>远端 Agent</Label>
          <select
            disabled={unknownForm || formBusy}
            id={`${workspaceId}-remote-agent`}
            value={agentId ?? ""}
            onChange={(event) => selectAgent(event.target.value)}
          >
            <option value="">选择 Agent</option>
            {snapshot.agents.map((value) => (
              <option key={value.id} value={value.id}>
                {value.name ?? value.id} · {engineName(value.engine)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor={`${workspaceId}-remote-conversation`}>远端会话</Label>
          <select
            disabled={unknownForm || formBusy}
            id={`${workspaceId}-remote-conversation`}
            value={conversationId ?? ""}
            onChange={(event) => {
              setConversationId(event.target.value || undefined);
              setPanel("conversation");
            }}
          >
            <option value="">选择会话</option>
            {selectedHidden && conversation && (
              <option value={conversation.id}>{conversation.title ?? "会话"}（当前，已被筛选隐藏）</option>
            )}
            {navigationLists.conversations.map((value) => (
              <option key={value.id} value={value.id}>
                {value.title ?? "会话"}
              </option>
            ))}
          </select>
        </div>
        <div className="device-actions">
          <Button type="button" variant="outline" disabled={!connected} onClick={() => setPanel("preferences")}>
            默认设置
          </Button>
          {!agent && (
            <Button
              type="button"
              disabled={!canWrite}
              onClick={() => {
                setQuickDraftKey("private");
                if (preferenceState.value)
                  quickAdapter.quick.begin(
                    "private",
                    preferenceState.value.defaultAgentId ?? "",
                    preferenceState.value,
                  );
                else void quickAdapter.preferences.refresh();
                setPanel("new-conversation");
              }}
            >
              新建会话
            </Button>
          )}

          <Button type="button" variant="outline" disabled={unknownForm || formBusy} onClick={() => setPanel("cron")}>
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
          <Button
            type="button"
            variant="outline"
            disabled={!canWrite || unknownForm || formBusy}
            onClick={() => setPanel("engine-configurations")}
          >
            引擎配置
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!canWrite || unknownForm || formBusy}
            onClick={() => begin("new-agent")}
          >
            新建 Agent
          </Button>
          {agent && (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={!canWrite || unknownForm || formBusy}
                onClick={() => begin("agent")}
              >
                配置 Agent
              </Button>
              <Button
                type="button"
                disabled={!canWrite || unavailable || unknownForm || formBusy}
                onClick={() => {
                  if (panel === "conversation" && conversation?.projectId) {
                    setProjectRequest({
                      projectId: conversation.projectId,
                      newConversation: true,
                      nonce: ++projectNonce.current,
                    });
                    setPanel("projects");
                  } else {
                    setQuickDraftKey("private");
                    if (preferenceState.value) {
                      quickAdapter.quick.begin(
                        "private",
                        preferenceState.value.defaultAgentId ?? agent.id,
                        preferenceState.value,
                      );
                      setPanel("new-conversation");
                    } else {
                      setPanel("new-conversation");
                      void quickAdapter.preferences.refresh();
                    }
                  }
                }}
              >
                新建会话
              </Button>
            </>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {unknownForm && (
        <div className="connection-banner" role="alert">
          <p>此操作结果未确认。请先在设备页重新连接并核对远端记录，不会自动重发。</p>
          <Button
            type="button"
            variant="outline"
            disabled={!connected || busy || formBusy}
            onClick={() => {
              setFormBusy(true);
              void client
                .refresh(target)
                .then(
                  (ok) => {
                    if (!ok) return;
                    setFormReviewed(true);
                    const current = client.getSnapshot().workspaces[target.hostId];
                    const found =
                      panel === "new-agent"
                        ? current?.snapshot.agents.some((value) => value.id === newId)
                        : panel === "new-conversation"
                          ? current?.snapshot.conversations.some((value) => value.id === newId)
                          : panel === "agent" && agentId
                            ? current?.bindings[agentId] === (bindingDrafts[agentId] || null)
                            : false;
                    if (found) {
                      setUnknownForm(false);
                      setError(undefined);
                      setPanel("conversation");
                    } else setError("已读取远端状态，仍不能确认原操作。保留记录，不会重新提交。");
                  },
                  (failure) => setError(errorMessage(failure, "设备操作未完成，请核对连接与记录。")),
                )
                .finally(() => setFormBusy(false));
            }}
          >
            只读核对
          </Button>
          {formReviewed && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setUnknownForm(false);
                setFormReviewed(false);
                setError(undefined);
                setPanel("conversation");
              }}
            >
              不再提交此草稿，保留未知记录
            </Button>
          )}
        </div>
      )}
      <RemoteConversationDock
        source={source}
        visible={visible && panel === "conversation" && !requestedGroup?.groupId}
        dark={dark}
        navigationToken={dockRequest}
        selectedConversationId={conversationId}
        onSelect={setConversationId}
      />
      <RemoteProjects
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
        onStartConversation={(project) => {
          const defaults = preferenceState.value;
          if (!defaults) {
            setError("请先读取此设备的默认设置，再开始项目会话。");
            void quickAdapter.preferences.refresh();
            return;
          }
          const key = `project:${project.id}`;
          quickAdapter.quick.begin(key, defaults.defaultAgentId ?? agentId ?? "", defaults, project);
          setQuickDraftKey(key);
          setPanel("new-conversation");
        }}
        onConversation={(value) => {
          setAgentId(value.agentId);
          setConversationId(value.id);
          setPanel("conversation");
        }}
      />
      <RemoteEngineConfigurations
        devices={client}
        workspace={workspace}
        connected={connected}
        generation={connectionGeneration}
        active={visible && panel === "engine-configurations"}
        ready={canWrite && !busy}
        deviceLabel={client.getSnapshot().hosts.find((host) => host.id === target.hostId)?.name ?? "远端设备"}
        onClose={() => setPanel("conversation")}
        onPicking={setEnginePicking}
      />
      <RemoteCron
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
          if (value) {
            setAgentId(value.agentId);
            setConversationId(value.id);
            setPanel("conversation");
          }
        }}
      />
      <RemoteKnowledge
        devices={client}
        workspace={workspace}
        connected={connected}
        generation={connectionGeneration}
        active={visible && panel === "knowledge"}
        ready={canWrite && !busy}
        deviceLabel={client.getSnapshot().hosts.find((host) => host.id === target.hostId)?.name ?? "远端设备"}
        onClose={() => setPanel("conversation")}
      />
      <RemoteAgentDocuments
        adapter={agentDocumentsAdapter}
        devices={client}
        workspace={workspace}
        agent={agent}
        connected={connected}
        generation={connectionGeneration}
        active={visible && panel === "agent"}
        ready={canWrite && !busy}
        deviceLabel={client.getSnapshot().hosts.find((host) => host.id === target.hostId)?.name ?? "远端设备"}
      />
      <RemoteResources
        documents={agentDocumentsAdapter.documents}
        devices={client}
        workspace={workspace}
        connected={connected}
        generation={connectionGeneration}
        mode={visible ? (panel === "resources" ? "library" : panel === "agent" ? "agent" : undefined) : undefined}
        agentId={agentId}
        ready={canWrite && !busy}
        deviceLabel={client.getSnapshot().hosts.find((host) => host.id === target.hostId)?.name ?? "远端设备"}
        onClose={() => setPanel("conversation")}
        onManage={() => setPanel("resources")}
        onPicking={setResourcePicking}
      />
      {panel === "projects" ||
      panel === "resources" ||
      panel === "knowledge" ||
      panel === "engine-configurations" ||
      panel === "cron" ? null : panel === "new-agent" ? (
        <form
          className="device-form"
          aria-label="创建远端 Agent"
          onSubmit={(event) => {
            event.preventDefault();
            formAction(
              () =>
                client.mutation(target, () =>
                  client.bridge.createRemoteAgent({ ...target, requestId, agent: { id: newId, name, engine } }),
                ),
              () => {
                setAgentId(newId);
                setPanel("agent");
              },
            );
          }}
        >
          <h2>创建远端 Agent</h2>
          <fieldset disabled={!canWrite || formBusy || unknownForm}>
            <legend>身份在创建后固定</legend>
            <div className="field">
              <Label htmlFor={`${workspaceId}-remote-agent-name`}>Agent 名称</Label>
              <Input
                id={`${workspaceId}-remote-agent-name`}
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="field">
              <Label htmlFor={`${workspaceId}-remote-agent-engine`}>执行引擎</Label>
              <select
                id={`${workspaceId}-remote-agent-engine`}
                value={engine}
                onChange={(event) => setEngine(event.target.value as typeof engine)}
              >
                {["codex", "claude"].map((value) => (
                  <option
                    key={value}
                    value={value}
                    disabled={!snapshot.engines.find((item) => item.id === value)?.available}
                  >
                    {engineName(value)}
                    {!snapshot.engines.find((item) => item.id === value)?.available ? "（不可用）" : ""}
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" disabled={!snapshot.engines.find((value) => value.id === engine)?.available}>
              创建 Agent
            </Button>
          </fieldset>
        </form>
      ) : panel === "agent" && agent ? (
        <form
          className="device-form"
          aria-label="配置远端 Agent"
          onSubmit={(event) => {
            event.preventDefault();
            const selected = bindingDrafts[agent.id] ?? workspace.bindings[agent.id] ?? "";
            formAction(
              () =>
                client.mutation(target, () =>
                  client.bridge.selectRemoteEngineConfiguration({
                    ...target,
                    requestId: randomId(),
                    agentId: agent.id,
                    configurationId: selected || null,
                  }),
                ),
              () => setError(undefined),
            );
          }}
        >
          <h2>{agent.name ?? "Agent"} 的连接配置</h2>
          <p className="muted">{engineName(agent.engine)} · 引擎身份固定。修改在下一执行轮生效。</p>
          <div className="field">
            <Label htmlFor={`${workspaceId}-remote-binding`}>连接配置</Label>
            <select
              id={`${workspaceId}-remote-binding`}
              disabled={!canWrite || formBusy || unknownForm}
              value={bindingDrafts[agent.id] ?? workspace.bindings[agent.id] ?? ""}
              onChange={(event) => setBindingDrafts((values) => ({ ...values, [agent.id]: event.target.value }))}
            >
              <option value="">未选择</option>
              {workspace.profiles
                .filter((value) => value.engine === agent.engine)
                .map((value) => (
                  <option key={value.id} value={value.id}>
                    {value.name} · {value.model}
                  </option>
                ))}
            </select>
          </div>
          <p className="field-hint">
            当前保存：
            {workspace.profiles.find((value) => value.id === workspace.bindings[agent.id])?.name ?? "未选择配置"}
          </p>
          <Button type="submit" disabled={!canWrite || formBusy || unknownForm}>
            保存 Agent 连接
          </Button>
        </form>
      ) : panel === "preferences" ? (
        <PreferencesPage
          client={quickAdapter.preferences}
          snapshot={snapshot}
          ready={canWrite && !busy}
          deviceLabel="当前远端设备"
          onConfigure={() => setPanel("engine-configurations")}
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
            onCancel={() => setPanel("conversation")}
            onConfigure={(id) => {
              setAgentId(id);
              setPanel("agent");
            }}
            onReloadDefaults={() => quickAdapter.preferences.readDefaults()}
          />
        </>
      ) : panel === "conversation" && snapshot.agents.length > 0 ? null : (
        <section className="remote-empty">
          <h2>{snapshot.agents.length ? "选择远端会话" : "在此设备开始工作"}</h2>
          <p>先创建连接配置与 Agent，再直接发送首条消息开启会话。所有执行与记录保存在此设备。</p>
          <p className="muted">
            服务就绪后恢复已启用的计划，SSH 断开不暂停调度。本页定时读取状态，不自动重连或重发操作。
          </p>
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
      {snapshot.conversations.some((conversation) => conversation.purpose) && (
        <section className="remote-group-activities" ref={groupActivity} tabIndex={-1} aria-label="群成员执行与授权">
          <h2>群成员执行与授权</h2>
          <p className="muted">此处只管理专用群执行，不提供私聊发送或目录切换。消息请回原群发送。</p>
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
                  <p className="muted">专用成员 {conversation.purpose!.memberId}</p>
                  <ActivityPanel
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
          onClose={() => cancelDirectory()}
          onSelect={(selection) => selectDirectory(directoryFor, selection)}
        />
      )}
    </div>
  );
}

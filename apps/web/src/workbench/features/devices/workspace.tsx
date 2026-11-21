import { RemoteQuickAdapter } from "../quick-conversation/remote";
import { QuickConversation } from "../quick-conversation/page";
import { RenameConversation } from "../quick-conversation/titles";
import { PreferencesPage } from "../preferences/page";
import { remoteTraceSource } from "../traces/sources";
import { randomId } from "../../random-id";
import { RemoteCron } from "../cron/remote-page";
import { RemoteEngineConfigurations } from "../engine-configurations/remote-page";
import { RemoteAgentDocuments } from "../agent-documents/remote-page";
import { RemoteAgentDocumentsAdapter } from "../agent-documents/remote";
import { RemoteKnowledge } from "../knowledge/remote-page";
import { RemoteResources } from "../resources/remote-page";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  useId,
  type Dispatch,
  type SetStateAction,
  useSyncExternalStore,
} from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { RemoteDirectorySelection, StoredExecution, StoredSteering } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { errorMessage } from "../../client";
import { ConversationView } from "../conversation";
import { ActivityPanel } from "../requests";
import { WorkspaceSidebar } from "../workspace/sidebar";
import { RemoteProjects, type ProjectRequest } from "../projects/remote-page";
import { engineName } from "../engine-label";
import { DirectoryPicker } from "./directory-picker";
import { knownRejection, type DevicesClient, type DeviceWorkspace } from "./client";
type Panel =
  | "conversation"
  | "agent"
  | "new-agent"
  | "new-conversation"
  | "projects"
  | "resources"
  | "knowledge"
  | "engine-configurations"
  | "cron"
  | "preferences";
interface Unconfirmed {
  input: string;
  id: string;
}
export function RemoteWorkspace({
  client,
  workspace,
  connected,
  connectionGeneration,
  writable,
  busy,
  pollPaused,
  requestedGroup,
  onSelectConversation,
  visible = true,
}: {
  client: DevicesClient;
  workspace: DeviceWorkspace;
  connected: boolean;
  connectionGeneration: number;
  writable: boolean;
  busy: boolean;
  pollPaused: (value: boolean) => void;
  visible?: boolean;
  onSelectConversation?: (conversationId?: string) => void;
  requestedGroup?: { conversationId?: string; groupName?: string; groupId?: string; nonce: number };
}) {
  const groupActivity = useRef<HTMLElement>(null);
  const workspaceId = useId();
  const [projectRequest, setProjectRequest] = useState<ProjectRequest>(),
    [projectPicking, setProjectPicking] = useState(false);
  const [resourcePicking, setResourcePicking] = useState(false);
  const [enginePicking, setEnginePicking] = useState(false);
  const projectNonce = useRef(0);
  const [workspaceOpen, setWorkspaceOpen] = useState(true),
    [directoryEpoch, setDirectoryEpoch] = useState(0);
  const readWorkspace = useCallback(
    <T,>(work: () => Promise<T>) => client.workspaceRead(workspace.target.hostId, work),
    [client, workspace.target.hostId],
  );
  useEffect(() => {
    if (visible && requestedGroup?.conversationId && requestedGroup.groupId) {
      groupActivity.current?.scrollIntoView?.({ block: "start" });
      groupActivity.current?.focus({ preventScroll: true });
    }
  }, [requestedGroup, visible]);
  const { target, snapshot } = workspace;
  const directoryChoice = useRef<((value?: RemoteDirectorySelection) => void) | undefined>(undefined);
  const [quickPicking, setQuickPicking] = useState(false);
  const quickAdapter = useMemo(
    () =>
      new RemoteQuickAdapter(
        client,
        target,
        () =>
          new Promise((resolve) => {
            directoryChoice.current = resolve;
            setQuickPicking(true);
          }),
      ),
    [client, target.hostId, target.instanceId],
  );
  const preferenceState = useSyncExternalStore(quickAdapter.preferences.subscribe, quickAdapter.preferences.getState);
  const quickState = useSyncExternalStore(quickAdapter.quick.subscribe, quickAdapter.quick.getState);
  useEffect(() => {
    quickAdapter.connection(connected, connectionGeneration);
    if (!connected) {
      directoryChoice.current?.();
      directoryChoice.current = undefined;
      setQuickPicking(false);
    }
    return () => {
      quickAdapter.connection(false, connectionGeneration);
      directoryChoice.current?.();
      directoryChoice.current = undefined;
      setQuickPicking(false);
    };
  }, [quickAdapter, connected, connectionGeneration]);
  useEffect(() => {
    if (!visible) {
      directoryChoice.current?.();
      directoryChoice.current = undefined;
      setQuickPicking(false);
    }
  }, [visible]);
  const traceConnection = useRef({ connected, generation: connectionGeneration });
  traceConnection.current = { connected, generation: connectionGeneration };
  const traceSource = useMemo(
    () =>
      remoteTraceSource(
        client.bridge,
        target,
        () => traceConnection.current.connected && traceConnection.current.generation === connectionGeneration,
        readWorkspace,
      ),
    [client, target.hostId, target.instanceId, connectionGeneration, readWorkspace],
  );
  const agentDocumentsAdapter = useMemo(
    () => new RemoteAgentDocumentsAdapter(client, target),
    [client, target.hostId, target.instanceId],
  );
  agentDocumentsAdapter.connection(connected, connectionGeneration);
  const [agentId, setAgentId] = useState<string>();
  const [conversationId, setConversationIdState] = useState<string>();
  const setConversationId = (id?: string) => {
    setConversationIdState(id);
    onSelectConversation?.(id);
  };
  const appliedRoute = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!visible || !requestedGroup) return;
    const requested = requestedGroup.conversationId;
    const key = `${requestedGroup.groupId ?? ""}:${requested ?? ""}`;
    if (appliedRoute.current === key) return;
    if (requestedGroup.groupId) {
      appliedRoute.current = key;
      return;
    }
    const value = requested ? snapshot.conversations.find((item) => item.id === requested && !item.purpose) : undefined;
    if (requested && !value) return;
    appliedRoute.current = key;
    if (value) setAgentId(value.agentId);
    setConversationIdState(value?.id);
    setPanel("conversation");
  }, [requestedGroup, visible, snapshot.conversations]);
  const [quickDraftKey, setQuickDraftKey] = useState("private");
  const [panel, setPanel] = useState<Panel>("conversation");
  useEffect(() => {
    if (
      panel === "new-conversation" &&
      preferenceState.value &&
      quickDraftKey === "private" &&
      !quickAdapter.quick.getState().drafts.has("private")
    )
      quickAdapter.quick.begin("private", preferenceState.value.defaultAgentId ?? agentId ?? "", preferenceState.value);
  }, [panel, preferenceState.value, quickAdapter, agentId, quickDraftKey]);

  const [name, setName] = useState(""),
    [engine, setEngine] = useState<"codex" | "claude">(() =>
      snapshot.engines.find((item) => item.available)?.id === "claude" ? "claude" : "codex",
    );
  const [newId, setNewId] = useState(() => randomId());
  const [requestId, setRequestId] = useState(() => randomId());
  const [bindingDrafts, setBindingDrafts] = useState<Record<string, string>>({});
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [sendErrorResets, setSendErrorResets] = useState<Record<string, number>>({});
  const [uncertainSends, setUncertainSends] = useState<Record<string, Unconfirmed>>({});
  const [uncertainSteers, setUncertainSteers] = useState<Record<string, Unconfirmed | undefined>>({});
  const [formReviewed, setFormReviewed] = useState(false);
  const [uncertainActions, setUncertainActions] = useState<Record<string, boolean>>({});
  const [unknownForm, setUnknownForm] = useState(false);
  const [formBusy, setFormBusy] = useState(false),
    [error, setError] = useState<string>();
  const [directoryFor, setDirectoryFor] = useState<string>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    pollPaused(!!directoryFor || quickPicking || projectPicking || resourcePicking || enginePicking);
    return () => pollPaused(false);
  }, [directoryFor, quickPicking, projectPicking, resourcePicking, enginePicking, pollPaused]);
  // Grants belong to a transport generation: disconnect always invalidates a selected receipt.
  useEffect(() => {
    if (!connected) {
      setDirectoryFor(undefined);
    }
  }, [connected]);
  useEffect(() => {
    setDirectoryFor(undefined);
  }, [connectionGeneration]);
  const agent = snapshot.agents.find((value) => value.id === agentId);
  const conversation = snapshot.conversations.find(
    (value) => !value.purpose && value.id === conversationId && value.agentId === agentId,
  );
  const engineInfo = snapshot.engines.find((value) => value.id === agent?.engine);
  const canWrite = writable && connected && snapshot.healthy && !snapshot.closing;
  const unavailable = !engineInfo?.available;
  const selectAgent = (id: string) => {
    setAgentId(id || undefined);
    setConversationId(undefined);
    setPanel("conversation");
    setError(undefined);
  };
  const begin = (next: Panel) => {
    if (unknownForm || formBusy) return;
    setFormReviewed(false);
    setPanel(next);
    setNewId(randomId());
    setRequestId(randomId());
    setName("");
    setError(undefined);
  };
  const formAction = (call: () => Promise<unknown>, after: () => void) => {
    if (formBusy || unknownForm) return;
    setFormBusy(true);
    setError(undefined);
    void call()
      .then(
        () => {
          if (mounted.current) after();
        },
        (failure) => {
          if (mounted.current) {
            setError(errorMessage(failure, "设备操作未完成，请核对连接与记录。"));
            if (!knownRejection(failure)) setUnknownForm(true);
            else setRequestId(randomId());
          }
        },
      )
      .finally(() => {
        if (mounted.current) setFormBusy(false);
      });
  };
  const checkedExecution = async (id: string, action: "cancel" | "reconcile") => {
    const requestId = randomId();
    let value: StoredExecution | undefined;
    try {
      value = await client.mutation(target, () =>
        action === "cancel"
          ? client.bridge.cancelRemoteExecution({ ...target, requestId, executionId: id })
          : client.bridge.reconcileRemoteExecution({ ...target, requestId, executionId: id }),
      );
    } catch (failure) {
      if (!knownRejection(failure)) setUncertainActions((current) => ({ ...current, [id]: true }));
      throw failure;
    }
    return value ?? client.run(target.hostId, () => client.bridge.remoteExecution({ ...target, executionId: id }));
  };
  const conversationBridge = useMemo(
    () => ({
      snapshot: async () => {
        const result = await client.run(target.hostId, () => client.bridge.remoteSnapshot(target));
        return result.snapshot;
      },
      sendMessage: async (input: Parameters<DesktopBridge["sendMessage"]>[0]) => {
        try {
          return await client.mutation(target, () =>
            client.bridge.sendRemoteMessage({ ...target, requestId: input.id, execution: input }),
          );
        } catch (failure) {
          if (!knownRejection(failure) && mounted.current)
            setUncertainSends((values) => ({
              ...values,
              [input.conversationId]: { input: input.input, id: input.id },
            }));
          throw failure;
        }
      },
      steerMessage: async (steering: Parameters<DesktopBridge["steerMessage"]>[0]): Promise<StoredSteering> => {
        const result = await client.mutation(target, () =>
          client.bridge.steerRemoteMessage({ ...target, requestId: steering.id, steering }),
        );
        if (result) return result;
        const latest = await client.run(target.hostId, () => client.bridge.remoteSnapshot(target));
        const stored = latest.snapshot.steering.find((item) => item.id === steering.id);
        if (!stored) throw new Error("追加记录尚未确认，请先核对，不能重复提交。");
        return stored;
      },
    }),
    [client, target.hostId, target.instanceId],
  );
  const activityBridge = {
    respond: async (response: Parameters<DesktopBridge["respond"]>[0]) => {
      await client.mutation(target, () => client.bridge.respondRemote({ ...target, requestId: randomId(), response }));
    },
    cancelExecution: (id: string) => checkedExecution(id, "cancel"),
    reconcileExecution: (id: string) => checkedExecution(id, "reconcile"),
  };
  const setMessage: Dispatch<SetStateAction<string>> = (value) => {
    if (!conversation) return;
    const id = conversation.id;
    setMessages((current) => ({
      ...current,
      [id]:
        typeof value === "function"
          ? value(current[id] ?? quickAdapter.quick.getState().messages.get(id) ?? "")
          : value,
    }));
  };
  const setSteer: Dispatch<SetStateAction<Unconfirmed | undefined>> = (value) => {
    if (!conversation) return;
    const id = conversation.id;
    setUncertainSteers((current) => ({ ...current, [id]: typeof value === "function" ? value(current[id]) : value }));
  };
  return (
    <div className="remote-workspace">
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
            {snapshot.conversations
              .filter((value) => !value.purpose && value.agentId === agentId)
              .map((value) => (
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
      <RemoteProjects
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
            draftKey={quickDraftKey}
            snapshot={snapshot}
            ready={canWrite && !busy}
            onCreated={(value) => {
              setMessages((current) => ({
                ...current,
                [value.id]: quickAdapter.quick.getState().messages.get(value.id) ?? current[value.id] ?? "",
              }));
              setAgentId(value.agentId);
              setConversationId(value.id);
              setPanel("conversation");
            }}
            onCancel={() => setPanel("conversation")}
            onConfigure={(id) => {
              setAgentId(id);
              setPanel("agent");
            }}
            onReloadDefaults={async () => {
              await quickAdapter.preferences.refresh();
              return quickAdapter.preferences.getState().value;
            }}
          />
        </>
      ) : conversation && agent ? (
        <>
          <RenameConversation client={quickAdapter.titles} conversation={conversation} ready={canWrite && !busy} />
          {!workspace.bindings[agent.id] && (
            <div className="connection-banner" role="status">
              此 Agent 尚未选择连接配置。
              <Button type="button" variant="outline" onClick={() => begin("agent")}>
                配置 Agent
              </Button>
            </div>
          )}
          {unavailable && (
            <p role="status" className="connection-banner">
              此执行设备上的 {engineName(agent.engine)} 未安装或不可用。
            </p>
          )}
          {snapshot.executions.some(
            (value) => uncertainActions[value.id] && !["completed", "failed", "cancelled"].includes(value.status),
          ) && (
            <p role="alert" className="connection-banner">
              执行操作的响应未确认。请重新连接核对状态；当前不重复发出停止或核对指令。
            </p>
          )}
          {uncertainSends[conversation.id] && (
            <div role="alert" className="connection-banner">
              <div>
                <p>发送结果未确认，请重新连接后核对会话，不能重复发送：{uncertainSends[conversation.id].input}</p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const item = uncertainSends[conversation.id];
                    setSendErrorResets((values) => ({
                      ...values,
                      [conversation.id]: (values[conversation.id] ?? 0) + 1,
                    }));
                    setMessages((values) => ({
                      ...values,
                      [conversation.id]: values[conversation.id] === item.input ? "" : (values[conversation.id] ?? ""),
                    }));
                    setUncertainSends((values) => {
                      const next = { ...values };
                      delete next[conversation.id];
                      return next;
                    });
                  }}
                >
                  不再重发此条，继续会话
                </Button>
              </div>
            </div>
          )}
          {conversation.projectId && (
            <div className="project-context-bar">
              <span>
                {snapshot.projects?.find((project) => project.id === conversation.projectId)?.name ?? "项目会话"}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setProjectRequest({ projectId: conversation.projectId, nonce: ++projectNonce.current });
                  setPanel("projects");
                }}
              >
                项目概览
              </Button>
            </div>
          )}
          <div
            className={`conversation-layout remote-conversation-layout has-file-workspace ${workspaceOpen ? "" : "workspace-collapsed"}`}
          >
            <ConversationView
              key={conversation.id}
              traceSource={traceSource}
              traceReady={visible && connected}
              pending={snapshot.pending.filter((request) => request.conversationId === conversation.id)}
              workspaceControl={
                <Button
                  type="button"
                  variant="outline"
                  id={`${workspaceId}-control`}
                  aria-expanded={workspaceOpen}
                  aria-controls={workspaceOpen ? `${workspaceId}-panel` : undefined}
                  onClick={() => setWorkspaceOpen((value) => !value)}
                >
                  工作区
                  {snapshot.pending.some(
                    (request) => request.conversationId === conversation.id && request.state === "pending",
                  )
                    ? ` · 待处理 ${snapshot.pending.filter((request) => request.conversationId === conversation.id && request.state === "pending").length}`
                    : ""}
                </Button>
              }
              bridge={conversationBridge}
              agent={agent}
              conversation={conversation}
              executions={snapshot.executions.filter((value) => value.conversationId === conversation.id)}
              steering={snapshot.steering.filter((value) => value.conversationId === conversation.id)}
              canSend={canWrite && !unavailable && !!workspace.bindings[agent.id] && !uncertainSends[conversation.id]}
              canChangeDirectory={canWrite && !unavailable && !!engineInfo?.capabilities.changeDirectoryInSession}
              canSteer={!!engineInfo?.nativeSteering}
              canReconcile={!!engineInfo?.readOnlyReconciliation}
              agentBlocked={snapshot.executions.some(
                (value) => value.agentId === agent.id && value.status === "unknown",
              )}
              headingLevel={2}
              sendErrorResetKey={sendErrorResets[conversation.id] ?? 0}
              draft={{
                text: messages[conversation.id] ?? quickState.messages.get(conversation.id) ?? "",
                set: setMessage,
              }}
              steeringDraft={{ value: uncertainSteers[conversation.id], set: setSteer }}
              onChangeDirectory={async () => {
                setDirectoryFor(conversation.id);
              }}
            />
            {workspaceOpen && (
              <WorkspaceSidebar
                bridge={client.bridge}
                target={{ conversationId: conversation.id, remote: target }}
                cwd={conversation.cwd}
                sequence={snapshot.sequence}
                generation={connectionGeneration + directoryEpoch}
                ready={connected && visible}
                gate={readWorkspace}
                pendingCount={
                  snapshot.pending.filter(
                    (request) => request.conversationId === conversation.id && request.state === "pending",
                  ).length
                }
                id={`${workspaceId}-panel`}
                controlId={`${workspaceId}-control`}
                onClose={() => setWorkspaceOpen(false)}
                activity={
                  <ActivityPanel
                    disabled={
                      !canWrite ||
                      snapshot.executions.some(
                        (value) =>
                          uncertainActions[value.id] && !["completed", "failed", "cancelled"].includes(value.status),
                      )
                    }
                    bridge={activityBridge}
                    conversations={snapshot.conversations}
                    canReconcile={!!engineInfo?.readOnlyReconciliation}
                    executions={snapshot.executions.filter((value) => value.agentId === agent.id)}
                    requests={snapshot.pending.filter((value) => value.conversationId === conversation.id)}
                  />
                }
              />
            )}
          </div>
        </>
      ) : (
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
      {quickPicking && connected && (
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
      {directoryFor && connected && (
        <DirectoryPicker
          key={`${target.instanceId}:${directoryFor}`}
          client={client}
          target={target}
          onClose={() => setDirectoryFor(undefined)}
          onSelect={(value) => {
            const destination = directoryFor;
            setDirectoryFor(undefined);
            setFormBusy(true);
            void client
              .mutation(target, () =>
                client.bridge.changeRemoteDirectory({
                  ...target,
                  requestId: randomId(),
                  conversationId: destination,
                  selectionId: value.selectionId,
                }),
              )
              .then(() => setDirectoryEpoch((value) => value + 1))
              .catch((failure) => setError(errorMessage(failure, "设备操作未完成，请核对连接与记录。")))
              .finally(() => setFormBusy(false));
          }}
        />
      )}
    </div>
  );
}

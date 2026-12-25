import { PendingFocusContext } from "../pending/focus";
import { workerPendingSource } from "../pending/target";
import { respondToRemoteRequest } from "../pending/remote-response";
import { useConfirmedQuickStarts } from "../quick-conversation/confirmed-snapshot";
import { RemoteResourcesAdapter } from "../resources/remote";
import type { AgentDetailLeave, AgentDetailLeaveRef } from "../agent-detail-leave";
import { remotePaneRegistry, type RemotePaneOrigin } from "../conversation/remote-panes";
import { beforeRemoteDispatch, type RemoteSourceScope } from "./source-scope";
import type { ExecutionPreferencesSources } from "../execution-preferences/sources";
import { AgentSetupClient } from "../agent-setup/client";
import type { DesktopBridge, DesktopState } from "@cwb/desktop-contracts";
import type { RemoteDirectorySelection, StoredExecution } from "@cwb/runtime-core";
import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { errorMessage } from "../../client";
import { deriveNavigationLists } from "../../navigation/filters";
import { useNavigationFilters } from "../../navigation/use-filters";
import { randomId } from "../../random-id";
import { RemoteAgentDocumentsAdapter } from "../agent-documents/remote";
import { type ProjectRequest } from "../projects/remote-page";
import { knownRejection, type DevicesClient, type DeviceWorkspace } from "./client";
type Panel =
  | "conversation"
  | "agent-settings"
  | "agent"
  | "new-agent"
  | "new-conversation"
  | "projects"
  | "resources"
  | "knowledge"
  | "engine-configurations"
  | "cron"
  | "preferences";
export function useRemoteWorkspaceModel({
  client,
  workspace: observedWorkspace,
  connected,
  connectionGeneration,
  writable,
  busy,
  pollPaused,
  requestedGroup,
  onOpenGroup,
  onAgentDevice,
  onSelectConversation,
  visible = true,
  leaveRegistration: sharedLeaveRegistration,
  preparePresentation,
  executionPreferencesSources,
  primaryInstanceId = client.sources.owner,
  dark = false,
}: {
  primaryInstanceId?: string;
  dark?: boolean;
  preparePresentation?: () => Promise<() => void>;
  executionPreferencesSources?: ExecutionPreferencesSources;
  client: DevicesClient;
  workspace: DeviceWorkspace;
  connected: boolean;
  connectionGeneration: number;
  writable: boolean;
  busy: boolean;
  pollPaused: (value: boolean) => void;
  visible?: boolean;
  leaveRegistration?: AgentDetailLeaveRef;
  onSelectConversation?: (conversationId?: string) => void;
  onOpenGroup?: (groupId: string) => void;
  onAgentDevice?: (hostId?: string) => void;
  requestedGroup?: {
    conversationId?: string;
    agentId?: string;
    projectId?: string;
    view?: "projects" | "agent-settings" | "conversation";
    cronRunId?: string;
    documentId?: string;
    groupName?: string;
    groupId?: string;
    nonce: number;
  };
}) {
  const groupActivity = useRef<HTMLElement>(null);
  const pendingFocus = useContext(PendingFocusContext);
  const [origin] = useState<RemotePaneOrigin>(() => {
    if (!primaryInstanceId) throw Error("主 Server 来源尚未读取。");
    return Object.freeze({
      primaryInstanceId,
      hostId: observedWorkspace.target.hostId,
      instanceId: observedWorkspace.target.instanceId,
    });
  });
  const registry = useMemo(() => remotePaneRegistry(client), [client]);
  const ioEpoch = JSON.stringify([
    client.sources.primaryEpoch,
    connectionGeneration,
    client.sources.remoteEpoch(origin.hostId),
  ]);
  const [dockRequest, setDockRequest] = useState<{ conversationId?: string; nonce: number }>({ nonce: 0 });
  const [projectRequest, setProjectRequest] = useState<ProjectRequest>(),
    [projectPicking, setProjectPicking] = useState(false);
  const [resourcePicking, setResourcePicking] = useState(false);
  const [enginePicking, setEnginePicking] = useState(false);
  const projectNonce = useRef(0);
  useEffect(() => {
    const area = groupActivity.current;
    if (!visible || !requestedGroup?.conversationId || !requestedGroup.groupId || !area) return;
    const focused = area.ownerDocument.activeElement;
    if (
      pendingFocus?.source === workerPendingSource(origin.primaryInstanceId, origin.hostId, origin.instanceId) &&
      pendingFocus.conversationId === requestedGroup.conversationId &&
      focused &&
      area.contains(focused) &&
      focused.closest<HTMLElement>("[data-pending-target]")?.dataset.pendingTarget === pendingFocus.key
    )
      return;
    area.scrollIntoView?.({ block: "start" });
    area.focus({ preventScroll: true });
    // Route-driven fallback only. A pending focus update alone is handled by usePendingFocus.
  }, [requestedGroup, visible]);
  const { target } = observedWorkspace;
  const directoryChoice = useRef<((value?: RemoteDirectorySelection) => void) | undefined>(undefined);
  const [quickPicking, setQuickPicking] = useState(false);
  const quickAdapter = useMemo(
    () => client.quickAdapter(target, undefined, origin.primaryInstanceId),
    [client, origin],
  );
  useEffect(() => {
    if (visible && connected)
      quickAdapter.setChoose(
        () =>
          new Promise((resolve) => {
            directoryChoice.current = resolve;
            setQuickPicking(true);
          }),
      );
    else quickAdapter.setChoose(undefined);
    return () => {
      quickAdapter.setChoose(undefined);
      directoryChoice.current?.();
      directoryChoice.current = undefined;
      setQuickPicking(false);
    };
  }, [quickAdapter, visible, connected]);
  const preferenceState = useSyncExternalStore(quickAdapter.preferences.subscribe, quickAdapter.preferences.getState);
  const quickState = useSyncExternalStore(quickAdapter.quick.subscribe, quickAdapter.quick.getState);
  const snapshot = useConfirmedQuickStarts(observedWorkspace.snapshot, quickAdapter.quick, quickState.confirmed);
  const workspace = useMemo(
    () => (snapshot === observedWorkspace.snapshot ? observedWorkspace : { ...observedWorkspace, snapshot }),
    [observedWorkspace, snapshot],
  );
  const navigationScope = JSON.stringify([target.hostId, target.instanceId, connectionGeneration]);
  const navigation = useNavigationFilters(navigationScope);
  const navigationLists = deriveNavigationLists(
    { snapshot, projects: snapshot.projects ?? [], connected },
    navigation.filters,
  );

  useEffect(() => {
    client.syncQuickConnections();
    if (!connected) {
      directoryChoice.current?.();
      directoryChoice.current = undefined;
      setQuickPicking(false);
    }
    return () => {
      directoryChoice.current?.();
      directoryChoice.current = undefined;
      setQuickPicking(false);
    };
  }, [client, quickAdapter, connected, connectionGeneration]);
  useEffect(() => {
    if (!visible) {
      directoryChoice.current?.();
      directoryChoice.current = undefined;
      setQuickPicking(false);
    }
  }, [visible]);
  const agentDocumentsAdapter = useMemo(
    () => new RemoteAgentDocumentsAdapter(client, target),
    [client, target.hostId, target.instanceId],
  );
  agentDocumentsAdapter.connection(connected, connectionGeneration);
  const resourcesAdapter = useMemo(
    () => new RemoteResourcesAdapter(client, target),
    [client, target.hostId, target.instanceId],
  );
  const localLeaveRegistration = useRef<AgentDetailLeave | undefined>(undefined);
  const leaveRegistration = sharedLeaveRegistration ?? localLeaveRegistration;
  const [panel, setPanelState] = useState<Panel>("conversation");
  const allowLeave = (toResources = false) =>
    !visible ||
    (panel !== "agent" && panel !== "agent-settings") ||
    (leaveRegistration.current?.(toResources ? "device-resources" : undefined) ?? true);
  const setPanel = (next: Panel) => {
    if (next !== panel && !allowLeave(next === "resources")) return false;
    setPanelState(next);
    return true;
  };
  const [agentId, setAgentId] = useState<string>();
  const [conversationId, setConversationIdState] = useState<string>();
  const outboundNavigation = useRef<{ conversationId?: string } | undefined>(undefined);
  const setConversationId = (id?: string, alreadyAllowed = false) => {
    const selected = id ? snapshot.conversations.find((value) => value.id === id && !value.purpose) : undefined;
    if ((id && !selected) || (!alreadyAllowed && !allowLeave())) return;
    if (panel === "agent") setPanelState("conversation");
    if (selected) setAgentId(selected.agentId);
    setConversationIdState(id);
    setDockRequest((previous) => ({ conversationId: id, nonce: previous.nonce + 1 }));
    if (onSelectConversation) {
      outboundNavigation.current = requestedGroup?.conversationId === id ? undefined : { conversationId: id };
      onSelectConversation(id);
    }
  };
  const appliedRoute = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!visible || !requestedGroup) return;
    const requested = requestedGroup.conversationId;
    const key = JSON.stringify([
      requestedGroup.groupId,
      requested,
      requestedGroup.agentId,
      requestedGroup.projectId,
      requestedGroup.view,
      requestedGroup.cronRunId,
      requestedGroup.documentId,
      requestedGroup.nonce,
    ]);
    if (appliedRoute.current === key) return;
    if (requestedGroup.documentId) {
      appliedRoute.current = key;
      setPanelState("knowledge");
      return;
    }
    if (requestedGroup.cronRunId) {
      appliedRoute.current = key;
      setPanelState("cron");
      return;
    }
    if (requestedGroup.agentId) {
      if (!snapshot.agents.some((value) => value.id === requestedGroup.agentId)) return;
      appliedRoute.current = key;
      setAgentId(requestedGroup.agentId);
      setConversationIdState(undefined);
      setPanelState("agent");
      return;
    }
    if (requestedGroup.view === "agent-settings") {
      appliedRoute.current = key;
      setPanelState("agent-settings");
      return;
    }
    if (requestedGroup.view === "projects") {
      appliedRoute.current = key;
      setPanelState("projects");
      return;
    }
    if (requestedGroup.projectId) {
      if (!snapshot.projects?.some((value) => value.id === requestedGroup.projectId)) return;
      appliedRoute.current = key;
      setProjectRequest({ projectId: requestedGroup.projectId, nonce: ++projectNonce.current });
      setPanelState("projects");
      return;
    }
    if (requestedGroup.groupId) {
      appliedRoute.current = key;
      return;
    }
    const value = requested ? snapshot.conversations.find((item) => item.id === requested && !item.purpose) : undefined;
    if (requested && !value) return;
    appliedRoute.current = key;
    // Local navigation already issued one dock token. The parent route echoes that
    // selection; issuing a second token can reopen a tab closed in the meantime.
    if (outboundNavigation.current?.conversationId === requested && outboundNavigation.current) {
      outboundNavigation.current = undefined;
      return;
    }
    outboundNavigation.current = undefined;
    if (value) setAgentId(value.agentId);
    setConversationIdState(value?.id);
    setDockRequest((previous) => ({ conversationId: value?.id, nonce: previous.nonce + 1 }));
    setPanelState("conversation");
  }, [requestedGroup, visible, snapshot.agents, snapshot.conversations, snapshot.projects]);
  const [quickDraftKey, setQuickDraftKey] = useState("private");
  const quickDraft = quickState.drafts.get(quickDraftKey);
  const newConversationAgent =
    snapshot.agents.find((item) => item.id === agentId && !item.archived)?.id ??
    snapshot.agents.find((item) => item.id === preferenceState.value?.defaultAgentId && !item.archived)?.id ??
    "";
  const quickProject = snapshot.projects?.find((project) => project.id === quickDraft?.projectId);
  useEffect(() => {
    const defaults = preferenceState.value;
    if (panel !== "new-conversation" || !defaults) return;
    if (!quickDraft && quickDraftKey === "private") quickAdapter.quick.begin("private", newConversationAgent, defaults);
    else if (quickDraft && !quickDraft.receipt && !quickDraft.sourceConversationId)
      quickAdapter.quick.begin(quickDraftKey, quickDraft.agentId, defaults, quickProject);
  }, [panel, preferenceState.value, quickAdapter, newConversationAgent, quickDraftKey, quickDraft, quickProject]);

  const archivedDefault = snapshot.agents.some(
    (item) => item.id === preferenceState.value?.defaultAgentId && item.archived,
  );
  useEffect(() => {
    if (connected && archivedDefault) void quickAdapter.preferences.refresh();
  }, [connected, archivedDefault, quickAdapter]);
  const agentSetup = useMemo(() => {
    const remote = { hostId: target.hostId, instanceId: target.instanceId };
    const verifyOwner = () => {
      if (client.sources.owner !== origin.primaryInstanceId) throw beforeRemoteDispatch("设备来源已变化。");
    };
    const state = (): DesktopState => {
      const value = client.getSnapshot().states[remote.hostId];
      const ready =
        client.sources.owner === origin.primaryInstanceId &&
        client.sources.primaryReady &&
        value?.phase === "connected" &&
        value.runtime?.instanceId === remote.instanceId;
      return { status: ready ? "ready" : "stopped", instanceId: remote.instanceId };
    };
    const read = async <T>(call: () => Promise<T>) => {
      verifyOwner();
      const scope = client.sources.capture(remote);
      return client.workspaceRead(remote.hostId, async () => {
        client.sources.assert(scope, true);
        const result = await call();
        client.sources.assert(scope);
        return result;
      });
    };
    return new AgentSetupClient({
      state: async () => state(),
      onState: (listener) => client.subscribe(() => listener(state())),
      setupAgent: async (input) => {
        verifyOwner();
        const scope = client.sources.capture(remote, true);
        return client.run(remote.hostId, async () => {
          client.sources.assert(scope, true);
          const result = await client.bridge.setupAgent({ ...input, target: remote });
          client.sources.assert(scope);
          return result;
        });
      },
      agentSetupReceipt: (request) =>
        read(() =>
          client.bridge.agentSetupReceipt({
            id: typeof request === "string" ? request : request.id,
            target: remote,
          }),
        ),
      engineConfigurations: () => read(() => client.bridge.remoteEngineConfigurations(remote)),
      workbenchPreferences: () => read(() => client.bridge.remoteWorkbenchPreferences(remote)),
      skillResources: () => read(() => client.bridge.remoteSkills(remote)),
      mcpResources: () => read(() => client.bridge.remoteMcp(remote)),
    });
  }, [client, origin.primaryInstanceId, target.hostId, target.instanceId]);
  const [bindingDrafts, setBindingDrafts] = useState<Record<string, string>>({});
  const [formReviewed, setFormReviewed] = useState(false);
  const [uncertainActions, setUncertainActions] = useState<Record<string, boolean>>({});
  const [unknownForm, setUnknownForm] = useState(false);
  const [formBusy, setFormBusy] = useState(false),
    [error, setError] = useState<string>();
  type DirectoryIntent = {
    conversationId: string;
    nonce: number;
    scope: RemoteSourceScope;
    sourceInvoker?: HTMLElement;
    resolve(): void;
    reject(error: unknown): void;
  };
  const [directoryFor, setDirectoryFor] = useState<DirectoryIntent>();
  const directoryIntent = useRef<DirectoryIntent | undefined>(undefined);
  const directorySerial = useRef(0);
  const cancelDirectory = (conversationId?: string) => {
    const intent = directoryIntent.current;
    if (conversationId && intent?.conversationId !== conversationId) return;
    directoryIntent.current = undefined;
    setDirectoryFor(undefined);
    intent?.resolve();
  };
  const chooseDirectory = (conversationId: string, sourceInvoker?: HTMLElement) =>
    new Promise<void>((resolve, reject) => {
      try {
        if (origin.primaryInstanceId !== client.sources.owner) throw beforeRemoteDispatch("目录选择来源已经变化。");
        const scope = client.sources.capture(target, true);
        cancelDirectory();
        const intent = { conversationId, nonce: ++directorySerial.current, scope, sourceInvoker, resolve, reject };
        directoryIntent.current = intent;
        setDirectoryFor(intent);
      } catch (error) {
        reject(error);
      }
    });
  const selectDirectory = (original: DirectoryIntent, selection: RemoteDirectorySelection) => {
    const intent = directoryIntent.current;
    if (!intent || intent !== original) return;
    directoryIntent.current = undefined;
    setDirectoryFor(undefined);
    try {
      client.sources.assert(intent.scope, true);
      const source = snapshot.conversations.find((item) => item.id === intent.conversationId && !item.purpose);
      if (!source) throw beforeRemoteDispatch("原会话已不可用。");
      quickAdapter.rememberDirectory(selection);
      setQuickDraftKey(quickAdapter.quick.beginInDirectory(source, selection.path));
      setPanel("new-conversation");
      intent.resolve();
    } catch (error) {
      intent.reject(error);
    }
  };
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
      cancelDirectory();
    }
  }, [connected]);
  useEffect(() => {
    cancelDirectory();
  }, [ioEpoch]);
  useEffect(() => {
    if (!visible) cancelDirectory();
    return () => {
      cancelDirectory();
    };
  }, [visible]);
  const agent = snapshot.agents.find((value) => value.id === agentId);
  const conversation = snapshot.conversations.find(
    (value) => !value.purpose && value.id === conversationId && value.agentId === agentId,
  );
  const engineInfo = snapshot.engines.find((value) => value.id === agent?.engine);
  const canWrite = writable && connected && snapshot.healthy && !snapshot.closing;
  const selectAgent = (id: string) => {
    if (!allowLeave()) return;
    setAgentId(id || undefined);
    setConversationId(undefined, true);
    setPanelState("conversation");
    setError(undefined);
  };
  const begin = (next: Panel) => {
    if (unknownForm || formBusy || !setPanel(next)) return false;
    setFormReviewed(false);
    if (next === "new-agent") agentSetup.newDraft();
    setError(undefined);
    return true;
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
      value = await client.mutation(
        target,
        () =>
          action === "cancel"
            ? client.bridge.cancelRemoteExecution({ ...target, requestId, executionId: id })
            : client.bridge.reconcileRemoteExecution({ ...target, requestId, executionId: id }),
        { requestId, action: action === "cancel" ? "cancelExecution" : "reconcileExecution" },
      );
    } catch (failure) {
      if (!knownRejection(failure)) setUncertainActions((current) => ({ ...current, [id]: true }));
      throw failure;
    }
    return value ?? client.run(target.hostId, () => client.bridge.remoteExecution({ ...target, executionId: id }));
  };
  const activityBridge = {
    respond: async (response: Parameters<DesktopBridge["respond"]>[0]) => {
      const execution = snapshot.executions.find((value) => value.id === response.executionId);
      if (!execution) throw beforeRemoteDispatch("原群执行目标不可用。");
      await respondToRemoteRequest(registry, origin, target.hostId, snapshot, execution.conversationId, response);
    },
    cancelExecution: (id: string) => checkedExecution(id, "cancel"),
    reconcileExecution: (id: string) => checkedExecution(id, "reconcile"),
  };

  return {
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
    selectAgent,
    begin,
    formAction,
    activityBridge,
  };
}

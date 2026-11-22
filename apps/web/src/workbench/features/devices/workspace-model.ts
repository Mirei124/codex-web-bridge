import type { ExecutionPreferencesSources } from "../execution-preferences/sources";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { RemoteDirectorySelection, StoredExecution, StoredSteering } from "@cwb/runtime-core";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";
import { errorMessage } from "../../client";
import { deriveNavigationLists } from "../../navigation/filters";
import { useNavigationFilters } from "../../navigation/use-filters";
import { randomId } from "../../random-id";
import { RemoteAgentDocumentsAdapter } from "../agent-documents/remote";
import { type ProjectRequest } from "../projects/remote-page";
import { remoteTraceSource } from "../traces/sources";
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
export function useRemoteWorkspaceModel({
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
  preparePresentation,
  executionPreferencesSources,
}: {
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
  onSelectConversation?: (conversationId?: string) => void;
  requestedGroup?: { conversationId?: string; groupName?: string; groupId?: string; nonce: number };
}) {
  const groupActivity = useRef<HTMLElement>(null);
  const [projectRequest, setProjectRequest] = useState<ProjectRequest>(),
    [projectPicking, setProjectPicking] = useState(false);
  const [resourcePicking, setResourcePicking] = useState(false);
  const [enginePicking, setEnginePicking] = useState(false);
  const projectNonce = useRef(0);
  const [directoryEpoch, setDirectoryEpoch] = useState(0);
  const readWorkspace = useCallback(
    <T>(work: () => Promise<T>) => client.workspaceRead(workspace.target.hostId, work),
    [client, workspace.target.hostId],
  );
  useEffect(() => {
    if (visible && requestedGroup?.conversationId && requestedGroup.groupId) {
      groupActivity.current?.scrollIntoView?.({ block: "start" });
      groupActivity.current?.focus({ preventScroll: true });
    }
  }, [requestedGroup, visible]);
  const { target, snapshot } = workspace;
  const navigationScope = JSON.stringify([target.hostId, target.instanceId, connectionGeneration]);
  const navigation = useNavigationFilters(navigationScope);
  const navigationLists = deriveNavigationLists(
    { snapshot, projects: snapshot.projects ?? [], connected },
    navigation.filters,
  );

  const directoryChoice = useRef<((value?: RemoteDirectorySelection) => void) | undefined>(undefined);
  const [quickPicking, setQuickPicking] = useState(false);
  const quickAdapter = useMemo(() => client.quickAdapter(target), [client, target.hostId, target.instanceId]);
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
    const selected = id ? snapshot.conversations.find((value) => value.id === id && !value.purpose) : undefined;
    if (id && !selected) return;
    if (selected) setAgentId(selected.agentId);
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

  return {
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
    directoryEpoch,
    setDirectoryEpoch,
    readWorkspace,
    target,
    snapshot,
    directoryChoice,
    quickPicking,
    setQuickPicking,
    quickAdapter,
    preferenceState,
    quickState,
    traceSource,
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
    messages,
    setMessages,
    sendErrorResets,
    setSendErrorResets,
    uncertainSends,
    setUncertainSends,
    uncertainSteers,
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
    setDirectoryFor,
    agent,
    conversation,
    engineInfo,
    canWrite,
    unavailable,
    selectAgent,
    begin,
    formAction,
    conversationBridge,
    activityBridge,
    setMessage,
    setSteer,
  };
}

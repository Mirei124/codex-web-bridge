import type { Project, ProjectMutation } from "@cwb/runtime-core";
import type {
  Agent,
  Conversation,
  AgentEngineConfiguration,
  EngineConfigurationInput,
  EngineConfigurationSummary,
  StoredExecution,
  StoredSteering,
  RemoteHostInput,
  RemoteHost,
  RemoteState,
  RemoteOperation,
  RemoteMutation,
  RemoteMutationResult,
  RemoteDirectoryListing,
  RemoteDirectorySelection,
} from "@cwb/runtime-core";
import type { RuntimeSnapshot, NativeResponse } from "./index.js";
export interface RemoteTarget {
  hostId: string;
  instanceId: string;
}
export interface RemoteRequest extends RemoteTarget {
  requestId: string;
}
export interface RemoteDesktopBridge {
  remoteProjects(input: RemoteTarget): Promise<Project[]>;
  remoteProject(input: RemoteTarget & { projectId: string }): Promise<Project>;
  remoteProjectOperation(input: RemoteTarget & { requestId: string }): Promise<ProjectMutation>;
  createRemoteProject(
    input: RemoteRequest & { project: { id: string; name: string; selectionId: string; group?: string } },
  ): Promise<RemoteMutationResult<ProjectMutation>>;
  updateRemoteProject(
    input: RemoteRequest & {
      projectId: string;
      patch: {
        expectedRevision: number;
        name?: string;
        selectionId?: string;
        group?: string | null;
        archived?: boolean;
      };
    },
  ): Promise<RemoteMutationResult<ProjectMutation>>;
  chooseSshIdentityFile(): Promise<string | undefined>;
  remoteHosts(): Promise<RemoteHost[]>;
  previewRemoteHost(input: RemoteHostInput): Promise<{ previewId: string; fingerprint: string; expiresAt: string }>;
  confirmRemoteHost(input: { previewId: string; fingerprint: string }): Promise<RemoteHost>;
  connectRemoteHost(input: { hostId: string; password?: string }): Promise<RemoteState>;
  disconnectRemoteHost(hostId: string): Promise<RemoteState>;
  remoteHostState(hostId: string): Promise<RemoteState>;
  remoteHostOperations(hostId: string): Promise<RemoteOperation[]>;
  startRemoteHost(input: {
    hostId: string;
    operationId: string;
    expectedRevision: number;
    password?: string;
  }): Promise<{ operation: RemoteOperation; state: RemoteState }>;
  stopRemoteHost(input: {
    hostId: string;
    operationId: string;
    expectedRevision: number;
    instanceId: string;
    password?: string;
  }): Promise<{ operation: RemoteOperation; state: RemoteState }>;
  remoteSnapshot(input: RemoteTarget): Promise<{ hostId: string; instanceId: string; snapshot: RuntimeSnapshot }>;
  remoteDirectoryList(input: RemoteTarget & { path?: string; cursor?: string }): Promise<RemoteDirectoryListing>;
  selectRemoteDirectory(input: RemoteTarget & { path: string }): Promise<RemoteDirectorySelection>;
  remoteEngineConfigurations(input: RemoteTarget): Promise<EngineConfigurationSummary[]>;
  remoteAgentEngineConfiguration(input: RemoteTarget & { agentId: string }): Promise<AgentEngineConfiguration>;
  remoteExecution(input: RemoteTarget & { executionId: string }): Promise<StoredExecution>;
  remoteRuntimeOperations(input: { hostId: string; instanceId?: string }): Promise<RemoteMutation[]>;
  createRemoteEngineConfiguration(
    input: RemoteRequest & { configuration: EngineConfigurationInput & { engine: "codex" | "claude" } },
  ): Promise<RemoteMutationResult<EngineConfigurationSummary>>;
  createRemoteAgent(
    input: RemoteRequest & { agent: { id: string; engine: "codex" | "claude"; name?: string } },
  ): Promise<RemoteMutationResult<Agent>>;
  selectRemoteEngineConfiguration(
    input: RemoteRequest & { agentId: string; configurationId: string | null },
  ): Promise<RemoteMutationResult<AgentEngineConfiguration>>;
  createRemoteConversation(
    input: RemoteRequest & {
      conversation: { id: string; agentId: string; projectId?: string; selectionId?: string; title?: string };
    },
  ): Promise<RemoteMutationResult<Conversation>>;
  changeRemoteDirectory(
    input: RemoteRequest & { conversationId: string; selectionId: string },
  ): Promise<RemoteMutationResult<Conversation>>;
  sendRemoteMessage(
    input: RemoteRequest & { execution: { id: string; conversationId: string; input: string } },
  ): Promise<RemoteMutationResult<StoredExecution>>;
  cancelRemoteExecution(input: RemoteRequest & { executionId: string }): Promise<RemoteMutationResult<StoredExecution>>;
  reconcileRemoteExecution(
    input: RemoteRequest & { executionId: string },
  ): Promise<RemoteMutationResult<StoredExecution>>;
  steerRemoteMessage(
    input: RemoteRequest & {
      steering: {
        id: string;
        conversationId: string;
        executionId: string;
        attempt: number;
        nativeTurnId: string;
        input: string;
      };
    },
  ): Promise<RemoteMutationResult<StoredSteering>>;
  respondRemote(
    input: RemoteRequest & { response: NativeResponse },
  ): Promise<RemoteMutationResult<{ responded: true }>>;
}

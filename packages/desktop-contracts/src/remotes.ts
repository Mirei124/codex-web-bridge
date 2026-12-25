import type { KnowledgeHistoryRequest, KnowledgeHistoryResult } from "@cwb/runtime-core";
import type { ConversationMessageInput } from "@cwb/runtime-core";
import type { CronSnapshot, CronPlan, CronRun, CronManualReceipt } from "@cwb/runtime-core";
import type {
  RemoteEngineSourceKind,
  RemoteEngineSourceSelection,
  RemoteEngineSourceListing,
  EngineImportPreview,
  EngineImportReceipt,
  EngineConfigurationUpdate,
} from "@cwb/runtime-core";
import type { AgentDocument, AgentDocumentField } from "@cwb/runtime-core";
import type { AgentDocuments } from "./index.js";
import type {
  SkillResourceSummary,
  SkillSourceInspection,
  McpResourceSummary,
  McpResourceInput,
  McpResourceUpdate,
  AgentResourceSelection,
  KnowledgeList,
  KnowledgeDocument,
  KnowledgeListInput,
  KnowledgePinUpdate,
  KnowledgePins,
} from "@cwb/runtime-core";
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
  RemoteDeviceHistorySource,
  RemoteDeviceHistoryRecord,
  RemoteStopPreview,
  RemoteStopReview,
  DirectRemoteConnection,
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
  remoteConversationExecutionPreferences(
    input: RemoteTarget & { conversationId: string },
  ): Promise<import("@cwb/runtime-core").ConversationExecutionPreferences>;
  saveRemoteConversationExecutionPreferences(
    input: RemoteRequest & import("@cwb/runtime-core").SaveExecutionPreferences,
  ): Promise<RemoteMutationResult<import("@cwb/runtime-core").ExecutionPreferencesReceipt>>;
  remoteExecutionPreferencesReceipt(
    input: RemoteRequest,
  ): Promise<import("@cwb/runtime-core").ExecutionPreferencesReceiptReply>;

  remoteWorkbenchPreferences(input: RemoteTarget): Promise<{
    preferences: import("@cwb/runtime-core").WorkbenchPreferences;
    nativeDefaults: import("@cwb/runtime-core").NativeConfigurationDefaults;
  }>;
  saveRemoteWorkbenchPreferences(
    input: RemoteRequest & {
      expectedRevision: number;
      defaultAgentId: string | null;
      selectionId: string;
      onboardingHandled: boolean;
    },
  ): Promise<RemoteMutationResult<import("@cwb/runtime-core").WorkbenchPreferences>>;
  startRemoteConversation(
    input: RemoteRequest &
      Omit<import("@cwb/runtime-core").ConversationStartInput, "cwd"> & {
        selectionId?: string;
      },
  ): Promise<RemoteMutationResult<import("@cwb/runtime-core").ConversationStartReceipt>>;
  remoteConversationStartReceipt(
    input: RemoteTarget & { requestId: string },
  ): Promise<import("@cwb/runtime-core").ConversationStartReceipt>;
  moveRemoteConversationProject(
    input: RemoteRequest & import("@cwb/runtime-core").ConversationProjectInput,
  ): Promise<RemoteMutationResult<Conversation>>;
  renameRemoteConversation(
    input: RemoteRequest & import("@cwb/runtime-core").ConversationTitleInput,
  ): Promise<RemoteMutationResult<Conversation>>;
  chooseServerPackageDirectory(): Promise<string | undefined>;
  previewServerInstall(input: {
    sourcePath: string;
    target: import("@cwb/runtime-core").RemoteBootstrapTarget;
    destination: string;
  }): Promise<import("@cwb/runtime-core").ServerInstallPreview>;
  confirmServerInstall(input: {
    requestId: string;
    previewId: string;
    fingerprint: string;
    password?: string;
  }): Promise<import("@cwb/runtime-core").ServerInstallReceipt>;
  serverInstallReceipt(requestId: string): Promise<import("@cwb/runtime-core").ServerInstallReceipt | null>;
  serverInstallReceipts(input?: {
    after?: string;
  }): Promise<{ receipts: import("@cwb/runtime-core").ServerInstallReceipt[]; next?: string }>;
  inspectServerInstall(input: {
    requestId: string;
    password?: string;
  }): Promise<import("@cwb/runtime-core").ServerInstallReceipt>;

  previewRemoteBootstrap(
    input: import("@cwb/runtime-core").RemoteBootstrapTarget,
  ): Promise<import("@cwb/runtime-core").RemoteBootstrapChallenge>;
  probeRemoteBootstrap(input: {
    challengeId: string;
    fingerprint: string;
    password?: string;
  }): Promise<import("@cwb/runtime-core").RemoteBootstrapResult>;

  remoteConversationTraces(
    input: RemoteTarget & import("@cwb/runtime-core").ConversationTraceQuery,
  ): Promise<import("@cwb/runtime-core").TracePage>;
  remoteCronRunDetails(input: RemoteTarget & { runId: string }): Promise<CronRun>;
  remoteCronSnapshot(input: RemoteTarget): Promise<CronSnapshot>;
  remoteCronManualReceipt(
    input: RemoteTarget & { planId: string; manualRequestId: string },
  ): Promise<CronManualReceipt>;
  createRemoteCronPlan(
    input: RemoteRequest & {
      plan: import("@cwb/runtime-core").CronConversationPlanInput;
    },
  ): Promise<RemoteMutationResult<CronPlan>>;
  updateRemoteCronPlan(
    input: RemoteRequest & {
      planId: string;
      patch: import("@cwb/runtime-core").CronPlanEdit;
    },
  ): Promise<RemoteMutationResult<CronPlan>>;
  enableRemoteCronPlan(
    input: RemoteRequest & { planId: string; enabled: boolean },
  ): Promise<RemoteMutationResult<CronPlan>>;
  runRemoteCronPlan(
    input: RemoteRequest & { planId: string; manualRequestId: string; expectedRevision?: number },
  ): Promise<RemoteMutationResult<CronRun>>;
  stopRemoteCronBash(input: RemoteRequest & { planId: string; runId: string }): Promise<RemoteMutationResult<CronRun>>;
  cancelRemoteCronPending(
    input: RemoteRequest & { planId: string; runId: string },
  ): Promise<RemoteMutationResult<{ cancelled: true }>>;
  removeRemoteCronPlan(input: RemoteRequest & { planId: string }): Promise<RemoteMutationResult<{ deleted: true }>>;

  remoteEngineSources(
    input: RemoteTarget & { kind: RemoteEngineSourceKind; path?: string; cursor?: string },
  ): Promise<RemoteEngineSourceListing>;
  selectRemoteEngineSource(
    input: RemoteTarget & { kind: RemoteEngineSourceKind; path: string },
  ): Promise<RemoteEngineSourceSelection>;
  previewRemoteEngineImport(
    input: RemoteTarget & { engine: "codex" | "claude"; configSelectionId: string; authSelectionId?: string },
  ): Promise<EngineImportPreview>;
  previewRemoteEngineAuthImport(
    input: RemoteTarget & { configurationId: string; expectedRevision: number; authSelectionId: string },
  ): Promise<EngineImportPreview>;
  remoteEngineImportReceipt(
    input: RemoteTarget & { engine: "codex" | "claude"; previewId: string; configurationId?: string },
  ): Promise<EngineImportReceipt>;
  updateRemoteEngineConfiguration(
    input: RemoteRequest & {
      configurationId: string;
      engine: "codex" | "claude";
      patch: Omit<EngineConfigurationUpdate, "id" | "engine">;
    },
  ): Promise<RemoteMutationResult<EngineConfigurationSummary>>;
  removeRemoteEngineConfiguration(
    input: RemoteRequest & { configurationId: string; engine: "codex" | "claude" },
  ): Promise<RemoteMutationResult<{ deleted: true }>>;
  confirmRemoteEngineImport(
    input: RemoteRequest & { engine: "codex" | "claude"; previewId: string },
  ): Promise<RemoteMutationResult<EngineConfigurationSummary>>;
  confirmRemoteEngineAuthImport(
    input: RemoteRequest & { configurationId: string; previewId: string },
  ): Promise<RemoteMutationResult<EngineConfigurationSummary>>;

  remoteAgentDocuments(input: RemoteTarget & { agentId: string }): Promise<AgentDocuments>;
  saveRemoteAgentDocument(
    input: RemoteRequest & { agentId: string; field: AgentDocumentField; expectedHash: string; text: string },
  ): Promise<RemoteMutationResult<AgentDocument>>;

  undoRemoteAgentMemory(
    input: RemoteRequest & { agentId: string } & import("@cwb/runtime-core").AgentMemoryUndoInput,
  ): Promise<RemoteMutationResult<import("@cwb/runtime-core").AgentMemoryUndoResult>>;
  remoteSkills(input: RemoteTarget): Promise<SkillResourceSummary[]>;
  previewRemoteMcpImport(
    input: RemoteTarget & ({ source: "codex" | "claude"; selectionId: string } | { source: "json"; json: string }),
  ): Promise<import("@cwb/runtime-core").NativeMcpImportPreview>;
  confirmRemoteMcpImport(
    input: RemoteRequest & { source: import("@cwb/runtime-core").NativeMcpSource; previewId: string },
  ): Promise<RemoteMutationResult<import("@cwb/runtime-core").NativeMcpImportReceipt>>;
  remoteMcpImportRecords(input: RemoteTarget): Promise<import("@cwb/runtime-core").NativeMcpImportRecord[]>;
  remoteMcpImportReceipt(
    input: RemoteTarget & { previewId: string },
  ): Promise<import("@cwb/runtime-core").NativeMcpImportReceipt>;
  remoteNativeResourceDiscovery(input: RemoteTarget): Promise<import("@cwb/runtime-core").NativeResourceDiscovery>;
  remoteMcpDetails(
    input: RemoteTarget & { resourceId: string },
  ): Promise<import("@cwb/runtime-core").McpResourceDetails>;
  testRemoteMcp(
    input: RemoteRequest & { resourceId: string; expectedRevision: number },
  ): Promise<RemoteMutationResult<import("@cwb/runtime-core").McpResourceTestResult>>;
  remoteMcp(input: RemoteTarget): Promise<McpResourceSummary[]>;
  remoteSkillSource(input: RemoteTarget & { resourceId: string }): Promise<SkillSourceInspection>;
  remoteAgentResources(input: RemoteTarget & { agentId: string }): Promise<AgentResourceSelection>;
  selectRemoteSkillDirectory(input: RemoteTarget & { path: string }): Promise<RemoteDirectorySelection>;
  createRemoteSkill(
    input: RemoteRequest & { skill: { id: string; name: string; selectionId: string } },
  ): Promise<RemoteMutationResult<SkillResourceSummary>>;
  updateRemoteSkill(
    input: RemoteRequest & {
      resourceId: string;
      patch: { expectedRevision: number; name: string; selectionId?: string };
    },
  ): Promise<RemoteMutationResult<SkillResourceSummary>>;
  restoreRemoteDiscoveredSkill(
    input: RemoteRequest & { resourceId: string },
  ): Promise<RemoteMutationResult<{ restored: true }>>;
  removeRemoteSkill(
    input: RemoteRequest & { resourceId: string; agentIds?: readonly string[] },
  ): Promise<RemoteMutationResult<{ deleted: true }>>;
  createRemoteMcp(
    input: RemoteRequest & { resource: McpResourceInput },
  ): Promise<RemoteMutationResult<McpResourceSummary>>;
  updateRemoteMcp(
    input: RemoteRequest & { resourceId: string; patch: Omit<McpResourceUpdate, "id"> },
  ): Promise<RemoteMutationResult<McpResourceSummary>>;
  removeRemoteMcp(
    input: RemoteRequest & { resourceId: string; agentIds?: readonly string[] },
  ): Promise<RemoteMutationResult<{ deleted: true }>>;
  selectRemoteAgentResources(
    input: RemoteRequest & { agentId: string; expectedRevision: number; resourceIds: string[] },
  ): Promise<RemoteMutationResult<AgentResourceSelection>>;
  remoteKnowledgeList(input: RemoteTarget & KnowledgeListInput): Promise<KnowledgeList>;
  remoteKnowledgeHistory(input: RemoteTarget & { command: KnowledgeHistoryRequest }): Promise<KnowledgeHistoryResult>;
  mutateRemoteKnowledgeHistory(
    input: RemoteRequest & { command: KnowledgeHistoryRequest },
  ): Promise<RemoteMutationResult<KnowledgeHistoryResult>>;
  remoteKnowledgeDocument(input: RemoteTarget & { documentId: string }): Promise<KnowledgeDocument>;
  pinRemoteKnowledge(
    input: RemoteRequest & { pins: KnowledgePinUpdate },
  ): Promise<RemoteMutationResult<KnowledgePins & { id: string }>>;
  createRemoteKnowledge(
    input: RemoteRequest & { document: { id: string; text: string } },
  ): Promise<RemoteMutationResult<KnowledgeDocument>>;
  saveRemoteKnowledge(
    input: RemoteRequest & { documentId: string; document: { expectedHash: string; text: string } },
  ): Promise<RemoteMutationResult<KnowledgeDocument>>;

  remoteProjects(input: RemoteTarget): Promise<Project[]>;
  remoteProject(input: RemoteTarget & { projectId: string }): Promise<Project>;
  remoteProjectOperation(input: RemoteTarget & { requestId: string }): Promise<ProjectMutation>;
  createRemoteProject(
    input: RemoteRequest & {
      project: { id: string; name: string; selectionId: string; group?: string; defaultAgentId?: string };
    },
  ): Promise<RemoteMutationResult<ProjectMutation>>;
  updateRemoteProject(
    input: RemoteRequest & {
      projectId: string;
      patch: {
        expectedRevision: number;
        name?: string;
        selectionId?: string;
        group?: string | null;
        defaultAgentId?: string | null;
        archived?: boolean;
      };
    },
  ): Promise<RemoteMutationResult<ProjectMutation>>;
  chooseSshIdentityFile(): Promise<string | undefined>;
  remoteHosts(): Promise<RemoteHost[]>;
  connectDirectRemoteHost(input: DirectRemoteConnection): Promise<RemoteState>;
  previewRemoteHost(
    input: RemoteHostInput,
  ): Promise<{ previewId: string; fingerprint: string; expiresAt: string; changed?: boolean }>;
  confirmRemoteHost(input: { previewId: string; fingerprint: string; password?: string }): Promise<RemoteHost>;
  connectRemoteHost(input: {
    hostId: string;
    password?: string;
    apiOrigin?: string;
    confirmInstanceId?: string;
  }): Promise<RemoteState>;
  disconnectRemoteHost(hostId: string): Promise<RemoteState>;
  remoteDeviceHistory(input: { hostId?: string; instanceId?: string }): Promise<{
    sources: RemoteDeviceHistorySource[];
    records: RemoteDeviceHistoryRecord[];
    operations?: RemoteOperation[];
    mutations?: RemoteMutation[];
  }>;
  removeRemoteRegistration(hostId: string): Promise<{ removed: true }>;
  previewRemoteStop(input: RemoteTarget): Promise<RemoteStopPreview>;
  reviewRemoteStop(input: RemoteTarget & { operationId: string; password?: string }): Promise<RemoteStopReview>;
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
  setRemoteAgentPaused(
    input: RemoteRequest & { agentId: string; paused: boolean },
  ): Promise<RemoteMutationResult<import("@cwb/runtime-core").Agent>>;
  updateRemoteAgentProfile(
    input: RemoteRequest & { agentId: string; profile: import("@cwb/runtime-core").AgentProfileUpdate },
  ): Promise<RemoteMutationResult<Agent>>;
  setRemoteAgentArchived(
    input: RemoteRequest & { agentId: string; archived: boolean },
  ): Promise<RemoteMutationResult<import("@cwb/runtime-core").Agent>>;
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
    input: RemoteRequest & { execution: ConversationMessageInput },
  ): Promise<RemoteMutationResult<StoredExecution>>;
  cancelRemoteExecution(input: RemoteRequest & { executionId: string }): Promise<RemoteMutationResult<StoredExecution>>;
  continueRemoteConfigurationConflict(
    input: RemoteRequest & { executionId: string },
  ): Promise<RemoteMutationResult<StoredExecution>>;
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

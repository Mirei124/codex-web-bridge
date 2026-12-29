import type { NativeSessionBridgeInput, NativeSessionBridgeResult } from "@cwb/runtime-core";
import type { ClientSettingsBridge } from "./client-settings.js";
export type { DesktopClientSettings, DesktopClientSettingsChange, DesktopCloseBehavior } from "./client-settings.js";
import type { KnowledgeHistoryRequest, KnowledgeHistoryResult } from "@cwb/runtime-core";
import type { PreviewAddressInput } from "./preview-address.js";
export * from "./preview-address.js";
import type { LocalServerBridge } from "./local-server.js";
export * from "./local-server.js";
export { workbenchOperations } from "./operations.js";
import type { PrimarySourceBridge } from "./primary-sources.js";
export * from "./primary-sources.js";
import type { CronManualReceipt } from "@cwb/runtime-core";
import type { ConversationImageBridge } from "./conversation-images.js";
import type { ConversationMessageInput } from "@cwb/runtime-core";
import type { WorkspaceDesktopBridge } from "./workspaces.js";
export * from "./workspaces.js";
export * from "./conversation-images.js";
import type { BrowserDesktopBridge } from "./browser.js";
import type { ProjectDesktopBridge } from "./projects.js";
export * from "./projects.js";
export * from "./browser.js";
export * from "./browser-chrome.js";
import type { RemoteDesktopBridge, RemoteTarget } from "./remotes.js";
export * from "./remotes.js";
import type {
  Group,
  GroupSnapshot,
  CreateGroupInput,
  GroupMessage,
  RemoteGroupMemberInput,
  Agent,
  Project,
  EngineAvailability,
  AgentEngineConfiguration,
  EngineConfigurationInput,
  EngineConfigurationUpdate,
  EngineConfigurationSummary,
  EngineImportPreview,
  EngineImportReceipt,
  EngineDiagnosticCommand,
  EngineDiagnostics,
  CronPlan,
  CronRun,
  CronSnapshot,
  KnowledgeDocument,
  KnowledgeListInput,
  KnowledgePinUpdate,
  KnowledgePins,
  KnowledgeList,
  AgentDocument,
  AgentDocumentField,
  AgentFileWrite,
  Conversation,
  RuntimeEventEnvelope,
  StoredExecution,
  StoredPendingRequest,
  StoredSteering,
  AgentResourceSelection,
  McpResourceInput,
  McpResourceUpdate,
  McpResourceSummary,
  SkillResourceInput,
  SkillResourceUpdate,
  SkillResourceSummary,
  SkillSourceInspection,
} from "@cwb/runtime-core";
export interface RuntimeSnapshot {
  dataId?: string;
  engines: EngineAvailability[];
  healthy: boolean;
  closing: boolean;
  agents: Agent[];
  projects?: Project[];
  conversations: Conversation[];
  executions: StoredExecution[];
  pending: StoredPendingRequest[];
  browserTakeoverRequests?: import("@cwb/runtime-core").BrowserTakeoverRequest[];
  steering: StoredSteering[];
  sequence: number;
  resourceSelections?: AgentResourceSelection[];
}
export interface DesktopState {
  browserControl?: "native" | "readonly";
  ownership?: "owned" | "attached";
  layoutOwner?: string;
  instanceId?: string;
  status: "starting" | "ready" | "failed" | "stopping" | "stopped";
  message?: string;
  serviceOnline?: boolean;
  remoteRecoveryOnly?: boolean;
}
/** Attached Server locality is proven by its authenticated local browser provider. */
export function hasLocalPrimaryServer(state: DesktopState): boolean {
  return (
    state.status === "ready" &&
    (state.ownership === "owned" || (state.ownership === "attached" && state.browserControl === "native"))
  );
}
export interface NativeResponse {
  attempt: number;
  nativeTurnId: string;
  executionId: string;
  requestId: string | number;
  decision?: "accept" | "decline" | "cancel";
  answers?: Record<string, string[]>;
}
export interface AgentDocuments {
  agentId: string;
  prompt: AgentDocument;
  memory: AgentDocument;
  "memory-settings"?: AgentDocument;
  paths: { prompt: string; memory: string };
  writes: AgentFileWrite[];
  memoryUndo?: import("@cwb/runtime-core").AgentMemoryUndo[];
}
/** Renderer-facing capability interface: no token, filesystem, URL, channel or generic request access. */
export interface DesktopBridge
  extends
    LocalServerBridge,
    PrimarySourceBridge,
    RemoteDesktopBridge,
    BrowserDesktopBridge,
    ProjectDesktopBridge,
    WorkspaceDesktopBridge,
    ConversationImageBridge,
    ClientSettingsBridge {
  workbenchPreferences(): Promise<{
    preferences: import("@cwb/runtime-core").WorkbenchPreferences;
    nativeDefaults: import("@cwb/runtime-core").NativeConfigurationDefaults;
  }>;
  saveWorkbenchPreferences(
    input: import("@cwb/runtime-core").WorkbenchPreferencesUpdate,
  ): Promise<import("@cwb/runtime-core").WorkbenchPreferences>;
  setupAgent(
    input: import("@cwb/runtime-core").AgentSetupInput & { target?: RemoteTarget },
  ): Promise<import("@cwb/runtime-core").AgentSetupReceipt>;
  agentSetupReceipt(
    input: string | { id: string; target: RemoteTarget },
  ): Promise<import("@cwb/runtime-core").AgentSetupReceipt>;
  conversationExecutionPreferences(
    conversationId: string,
  ): Promise<import("@cwb/runtime-core").ConversationExecutionPreferences>;
  saveConversationExecutionPreferences(
    input: import("@cwb/runtime-core").SaveExecutionPreferences,
  ): Promise<import("@cwb/runtime-core").ExecutionPreferencesReceipt>;
  executionPreferencesReceipt(id: string): Promise<import("@cwb/runtime-core").ExecutionPreferencesReceiptReply>;
  searchFirstConversationPaths(
    input:
      | import("@cwb/runtime-core").FirstConversationPathSearch
      | (Omit<import("@cwb/runtime-core").FirstConversationPathSearch, "cwd"> & {
          remote: import("./remotes.js").RemoteTarget;
          selectionId: string;
        }),
  ): Promise<import("@cwb/runtime-core").WorkspacePathSearch>;
  startConversation(
    input: import("@cwb/runtime-core").ConversationStartInput,
  ): Promise<import("@cwb/runtime-core").ConversationStartReceipt>;
  conversationTraces(
    input: import("@cwb/runtime-core").ConversationTraceQuery,
  ): Promise<import("@cwb/runtime-core").TracePage>;
  conversationStartReceipt(id: string): Promise<import("@cwb/runtime-core").ConversationStartReceipt>;
  moveConversationProject(input: import("@cwb/runtime-core").ConversationProjectInput): Promise<Conversation>;
  renameConversation(input: import("@cwb/runtime-core").ConversationTitleInput): Promise<Conversation>;
  groups(): Promise<Group[]>;
  groupSidebar(): Promise<import("@cwb/runtime-core").GroupSidebarEntry[]>;
  updateGroupSidebar(input: {
    groupId: string;
    patch: import("@cwb/runtime-core").GroupSidebarPreferencesPatch;
  }): Promise<{ saved: true }>;
  nativeSession(input: NativeSessionBridgeInput): Promise<NativeSessionBridgeResult>;
  groupSnapshot(id: string): Promise<GroupSnapshot>;
  groupProfile(id: string): Promise<import("@cwb/runtime-core").GroupProfile>;
  updateGroupProfile(input: {
    groupId: string;
    profile: import("@cwb/runtime-core").GroupProfileUpdate;
  }): Promise<import("@cwb/runtime-core").GroupProfile>;
  groupSearchPaths(
    input: import("@cwb/runtime-core").GroupPathSearchInput,
  ): Promise<import("@cwb/runtime-core").WorkspacePathSearch>;
  groupPathTargets(input: { remote?: RemoteTarget }): Promise<import("@cwb/runtime-core").GroupPathTarget[]>;
  steerGroupDelivery(
    input: import("@cwb/runtime-core").GroupSteeringInput,
  ): Promise<import("@cwb/runtime-core").GroupSteering>;
  withdrawGroupDelivery(input: {
    groupId: string;
    deliveryId: string;
  }): Promise<import("@cwb/runtime-core").GroupDelivery>;
  manageGroupMember(
    input: import("@cwb/runtime-core").GroupMembershipChange & { groupId: string },
  ): Promise<GroupSnapshot>;
  createGroup(input: CreateGroupInput): Promise<GroupSnapshot>;
  postGroupMessage(input: {
    groupId: string;
    id: string;
    text: string;
    mentions: string[];
    imageIds?: string[];
    mentionAll?: true;
    mentionRanges?: readonly import("@cwb/runtime-core").GroupMentionRange[];
    quoteMessageId?: string;
    paths?: import("@cwb/runtime-core").GroupPathReference[];
    knowledgeReferences?: string[];
  }): Promise<GroupMessage>;
  uploadGroupImage(input: import("@cwb/runtime-core").GroupImageUpload): Promise<{ id: string }>;
  groupImageThumbnail(
    input: import("@cwb/runtime-core").GroupImageTarget,
  ): Promise<import("@cwb/runtime-core").ConversationImageData>;
  groupMessageProof(input: Parameters<DesktopBridge["postGroupMessage"]>[0]): Promise<{ accepted: boolean }>;
  setGroupPaused(input: { groupId: string; expectedRevision: number; paused: boolean }): Promise<Group>;
  continueGroup(input: { groupId: string; expectedRevision: number }): Promise<Group>;
  configureGroupRouting(input: {
    groupId: string;
    expectedRevision: number;
    mode: "mentions" | "assistant";
    assistantMemberId?: string;
  }): Promise<Group>;
  addRemoteGroupMember(
    input: RemoteGroupMemberInput & { groupId: string },
  ): Promise<import("@cwb/runtime-core").GroupMember>;
  reconcileRemoteGroupMember(input: {
    groupId: string;
    memberId: string;
  }): Promise<import("@cwb/runtime-core").GroupMember>;

  chooseSkillDirectory(): Promise<string | undefined>;
  skillResources(): Promise<SkillResourceSummary[]>;
  openSkillFolder(id: string): Promise<void>;
  openNativeSessionDirectory?(associationId: string): Promise<void>;
  openPreviewAddress?(input: PreviewAddressInput): Promise<void>;
  skillSource(id: string): Promise<SkillSourceInspection>;
  createSkillResource(input: SkillResourceInput): Promise<SkillResourceSummary>;
  updateSkillResource(input: SkillResourceUpdate): Promise<SkillResourceSummary>;
  restoreDiscoveredSkill(id: string): Promise<void>;
  deleteSkillResource(input: string | { id: string; agentIds: readonly string[] }): Promise<void>;
  chooseNativeMcpFile(source: "codex" | "claude"): Promise<string | undefined>;
  previewNativeMcpImport(
    input: import("@cwb/runtime-core").McpImportInput,
  ): Promise<import("@cwb/runtime-core").NativeMcpImportPreview>;
  confirmNativeMcpImport(previewId: string): Promise<import("@cwb/runtime-core").NativeMcpImportReceipt>;
  nativeMcpImportRecords(): Promise<import("@cwb/runtime-core").NativeMcpImportRecord[]>;
  nativeMcpImportReceipt(previewId: string): Promise<import("@cwb/runtime-core").NativeMcpImportReceipt>;
  nativeResourceDiscovery(): Promise<import("@cwb/runtime-core").NativeResourceDiscovery>;
  mcpDetails(id: string): Promise<import("@cwb/runtime-core").McpResourceDetails>;
  testMcp(input: { id: string; expectedRevision: number }): Promise<import("@cwb/runtime-core").McpResourceTestResult>;
  mcpResources(): Promise<McpResourceSummary[]>;
  createMcpResource(input: McpResourceInput): Promise<McpResourceSummary>;
  updateMcpResource(input: McpResourceUpdate): Promise<McpResourceSummary>;
  deleteMcpResource(input: string | { id: string; agentIds: readonly string[] }): Promise<void>;
  agentResources(agentId: string): Promise<AgentResourceSelection>;
  selectAgentResources(input: {
    agentId: string;
    expectedRevision: number;
    resourceIds: string[];
  }): Promise<AgentResourceSelection>;
  chooseNativeEngineFile(kind: "config" | "auth" | "claude-config"): Promise<string | undefined>;
  engineImportReceipt(input: {
    engine: "codex" | "claude";
    previewId: string;
    configurationId?: string;
  }): Promise<EngineImportReceipt>;
  engineConfigurations(): Promise<EngineConfigurationSummary[]>;
  engineDiagnostics(input: { target?: RemoteTarget; command?: EngineDiagnosticCommand }): Promise<EngineDiagnostics>;
  previewClaudeImport(input: { configPath: string }): Promise<EngineImportPreview>;
  confirmClaudeImport(previewId: string): Promise<EngineConfigurationSummary>;
  previewCodexImport(input: { configPath: string; authPath?: string }): Promise<EngineImportPreview>;
  confirmCodexImport(previewId: string): Promise<EngineConfigurationSummary>;
  previewChatgptAuthImport(input: {
    id: string;
    expectedRevision: number;
    authPath: string;
  }): Promise<EngineImportPreview>;
  confirmChatgptAuthImport(input: { id: string; previewId: string }): Promise<EngineConfigurationSummary>;
  createEngineConfiguration(input: EngineConfigurationInput): Promise<EngineConfigurationSummary>;
  updateEngineConfiguration(input: EngineConfigurationUpdate): Promise<EngineConfigurationSummary>;
  deleteEngineConfiguration(id: string | { id: string; engine: "codex" | "claude" }): Promise<void>;
  agentEngineConfiguration(agentId: string): Promise<AgentEngineConfiguration>;
  selectAgentEngineConfiguration(input: {
    agentId: string;
    configurationId: string | null;
  }): Promise<AgentEngineConfiguration>;
  cronRunDetails(input: { runId: string }): Promise<CronRun>;
  cronSnapshot(): Promise<CronSnapshot>;
  cronManualReceipt(input: { id: string; requestId: string }): Promise<CronManualReceipt>;
  createCronPlan(input: import("@cwb/runtime-core").CronConversationPlanInput): Promise<CronPlan>;
  editCronPlan(input: import("@cwb/runtime-core").CronConversationPlanPatch): Promise<CronPlan>;
  enableCronPlan(input: { id: string; enabled: boolean }): Promise<CronPlan>;
  runCronPlan(input: { id: string; requestId: string; expectedRevision?: number }): Promise<CronRun>;
  stopCronBash(input: { id: string; runId: string }): Promise<CronRun>;
  cancelCronPending(input: { id: string; runId: string }): Promise<void>;
  deleteCronPlan(id: string): Promise<void>;
  state(): Promise<DesktopState>;
  snapshot(): Promise<RuntimeSnapshot>;
  knowledgeList(input?: KnowledgeListInput): Promise<KnowledgeList>;
  knowledgeHistory(input: KnowledgeHistoryRequest): Promise<KnowledgeHistoryResult>;
  knowledgeDocument(id: string): Promise<KnowledgeDocument>;
  pinKnowledgeDocument(input: KnowledgePinUpdate): Promise<KnowledgePins & { id: string }>;
  createKnowledgeDocument(input: { id: string; text: string }): Promise<KnowledgeDocument>;
  saveKnowledgeDocument(input: { id: string; expectedHash: string; text: string }): Promise<KnowledgeDocument>;
  chooseDirectory(): Promise<string | undefined>;
  agentDocuments(agentId: string): Promise<AgentDocuments>;
  saveAgentDocument(input: {
    agentId: string;
    field: AgentDocumentField;
    expectedHash: string;
    text: string;
  }): Promise<AgentDocument>;
  undoAgentMemory(
    input: { agentId: string } & import("@cwb/runtime-core").AgentMemoryUndoInput,
  ): Promise<import("@cwb/runtime-core").AgentMemoryUndoResult>;
  setAgentPaused(input: { agentId: string; paused: boolean }): Promise<Agent>;
  updateAgentProfile(input: {
    agentId: string;
    profile: import("@cwb/runtime-core").AgentProfileUpdate;
  }): Promise<Agent>;
  setAgentArchived(input: { agentId: string; archived: boolean }): Promise<Agent>;
  createAgent(input: { id: string; engine: "codex" | "claude"; name?: string }): Promise<Agent>;
  createConversation(input: {
    id: string;
    agentId: string;
    cwd?: string;
    projectId?: string;
    title?: string;
  }): Promise<Conversation>;
  changeDirectory(input: { conversationId: string; cwd: string }): Promise<Conversation>;
  sendMessage(input: ConversationMessageInput): Promise<StoredExecution>;
  steerMessage(input: {
    id: string;
    conversationId: string;
    executionId: string;
    attempt: number;
    nativeTurnId: string;
    input: string;
  }): Promise<StoredSteering>;
  cancelExecution(id: string): Promise<StoredExecution>;
  continueConfigurationConflict(id: string): Promise<StoredExecution>;
  reconcileExecution(id: string): Promise<StoredExecution>;
  respond(input: NativeResponse): Promise<void>;
  requestQuit(): Promise<void>;
  onRuntimeEvent(listener: (event: RuntimeEventEnvelope) => void): () => void;
  markConversationRead(
    input: import("@cwb/runtime-core").MarkConversationRead & { target?: RemoteTarget },
  ): Promise<void>;
  onState(listener: (state: DesktopState) => void): () => void;
  copyWorkbenchText?(text: string): Promise<void>;
  showClientNotification?(notification: ClientNotification): Promise<void>;
  onClientNotificationClick?(listener: (id: string) => void): () => void;
  onQuickNavigation?(listener: () => void): () => void;
}

export type ClientNotificationKind = "approval" | "input" | "completed" | "takeover";
export interface ClientNotification {
  readonly id: string;
  readonly kind: ClientNotificationKind;
  readonly sourceLabel: string;
}

export const clientNotificationTitles: Record<ClientNotificationKind, string> = {
  approval: "原生审批",
  input: "原生提问",
  completed: "执行完成",
  takeover: "浏览器接管",
};

/** Data crosses contextBridge; Error custom properties do not survive its world boundary. */
export type DesktopResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string; readonly statusCode?: number };
export type DesktopBridgeWire = {
  [K in keyof DesktopBridge]: NonNullable<DesktopBridge[K]> extends (...args: infer A) => Promise<infer R>
    ? (...args: A) => Promise<DesktopResult<R>>
    : DesktopBridge[K];
};

/** Display branding; persisted paths, protocols and package identifiers are independent. */
export const workbenchName = "栖台 Qitai";

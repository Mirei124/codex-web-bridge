/** All device addressing is server-owned. No token or SSH secret is public. */
interface RemoteHostBase {
  id: string;
  name: string;
  hostname: string;
  port: number;
  username: string;
  authentication: "ssh-agent" | "identity-file" | "password";
  identityFile?: string;
  dataDir: string;
  tokenFile: string;
  codex?: string;
  claude?: string;
  apiOrigin: string;
  remotePort: number;
}
export type RemoteHostInput = RemoteHostBase &
  (
    | { node: string; serverEntry: string; launch?: never }
    | { launch: { kind: "single-executable"; executable: string }; node?: never; serverEntry?: never }
  );
export type SshRemoteHost = RemoteHostInput & {
  kind?: never;
  revision: 1;
  hostKeySha256: string;
  businessOrigin?: string;
};
export interface DirectRemoteHost {
  kind: "direct";
  id: string;
  name: string;
  apiOrigin: string;
  instanceId: string;
  ssh?: SshRemoteHost;
  revision: 1;
}
export interface DirectRemoteConnection {
  hostId: string;
  name?: string;
  apiOrigin: string;
  token: string;
  confirmInstanceId?: string;
}
export type RemoteHost = SshRemoteHost | DirectRemoteHost;
export interface RemoteRuntime {
  role: "worker";
  instanceId: string;
  phase: string;
  healthy: boolean;
  cron?: "running" | "suspended";
}
export interface RemoteState {
  sshPhase?: "connected" | "disconnected" | "unconfigured" | "unknown";
  review?: RemoteReview;
  candidateInstanceId?: string;
  hostId: string;
  phase: "disconnected" | "connecting" | "connected" | "unknown" | "stopped";
  runtime?: RemoteRuntime;
  checkedAt?: string;
  error?: string;
}
export interface RemoteOperation {
  operationId: string;
  hostId: string;
  hostRevision: number;
  type: "start" | "stop";
  instanceId?: string;
  state: "sending" | "accepted" | "rejected" | "unknown";
  createdAt: string;
  updatedAt: string;
  error?: string;
  runtime?: RemoteRuntime;
}
export type RemoteAction =
  | "confirmMcpImport"
  | "createCronPlan"
  | "updateCronPlan"
  | "setCronPlanEnabled"
  | "runCronPlan"
  | "stopCronBash"
  | "cancelCronPending"
  | "removeCronPlan"
  | "updateEngineConfiguration"
  | "removeEngineConfiguration"
  | "confirmEngineImport"
  | "confirmEngineAuthImport"
  | "saveAgentDocument"
  | "undoAgentMemory"
  | "createSkill"
  | "updateSkill"
  | "restoreDiscoveredSkill"
  | "removeSkill"
  | "createMcp"
  | "updateMcp"
  | "testMcp"
  | "testMcp"
  | "removeMcp"
  | "selectAgentResources"
  | "createKnowledge"
  | "saveKnowledge"
  | "pinKnowledge"
  | "knowledgeHistory"
  | "createGroupBinding"
  | "deliverGroup"
  | "createProject"
  | "updateProject"
  | "updateAgentProfile"
  | "setAgentArchived"
  | "setAgentPaused"
  | "createAgent"
  | "createEngineConfiguration"
  | "bindEngineConfiguration"
  | "saveExecutionPreferences"
  | "startConversation"
  | "renameConversation"
  | "moveConversationProject"
  | "saveWorkbenchPreferences"
  | "createConversation"
  | "changeDirectory"
  | "sendMessage"
  | "cancelExecution"
  | "continueConfiguration"
  | "reconcileExecution"
  | "steerMessage"
  | "respond";
export interface RemoteResultRef {
  id?: string;
  revision?: number;
  agentId?: string;
  conversationId?: string;
  configurationId?: string | null;
  status?: string;
  state?: string;
  responded?: boolean;
}
export interface RemoteMutation {
  requestId: string;
  hostId: string;
  instanceId: string;
  action: RemoteAction;
  target: string;
  requestHash: string;
  /** Mapped project, conversation settings or atomic first-chat intent hash; no directory or body is retained in the journal. */
  nativeRequestHash?: string;
  /** Non-secret original confirmation identity survives disconnect/restart for GET-only recovery. */
  cronManual?: { planId: string; manualRequestId: string };
  engineImport?: { engine: "codex" | "claude"; previewId: string; configurationId?: string };
  mcpImport?: { source: "codex" | "claude" | "json"; previewId: string };
  /** Explicit remote rejection classification; absent for unconfirmed outcomes. */
  statusCode?: number;
  state: "sending" | "accepted" | "rejected" | "unknown";
  createdAt: string;
  updatedAt: string;
  error?: string;
  resultRef?: RemoteResultRef;
}
export interface RemoteMutationResult<T = unknown> {
  operation: RemoteMutation;
  result?: T;
  state: RemoteState;
}
export interface RemoteDirectoryListing {
  hostId: string;
  instanceId: string;
  path: string;
  parent: string | null;
  entries: Array<{ name: string; path: string; symlink: boolean }>;
  cursor?: string;
}
export interface RemoteDirectorySelection {
  selectionId: string;
  hostId: string;
  instanceId: string;
  path: string;
  expiresAt: string;
}

export interface RemoteReview {
  hostId: string;
  instanceId?: string;
  unconfirmedStart: boolean;
  needsReview: boolean;
  reason: "offline-exit";
  cronPause: "unconfirmed";
  recordedAt: string;
  resolvedAt?: string;
}

export type RemoteEngineSourceKind = "codex-config" | "claude-config" | "codex-auth" | "codex-mcp" | "claude-mcp";
export interface RemoteEngineSourceSelection {
  selectionId: string;
  hostId: string;
  instanceId: string;
  kind: RemoteEngineSourceKind;
  path: string;
  expiresAt: string;
}
export interface RemoteEngineSourceListing {
  hostId: string;
  instanceId: string;
  kind: RemoteEngineSourceKind;
  path: string;
  parent: string | null;
  entries: { name: string; path: string; kind: "directory" | "file" }[];
  cursor?: string;
}

export interface RemoteDeviceHistorySource {
  hostId: string;
  name: string;
  removedAt?: string;
}
export interface RemoteDeviceHistoryRecord {
  instanceId: string;
  observedAt: string;
  sequence: number;
  projects: Array<{ id: string; name: string }>;
  conversations: Array<{ id: string; title: string; projectId?: string }>;
  truncated: boolean;
}
export interface RemoteStopPreview {
  instanceId: string;
  observedAt?: string;
  execution?: {
    running: number;
    queued: number;
    pausedQueued: number;
    blocked: number;
    requests: number;
    unknown: number;
  };
  plans?: { enabled: number; paused: number; activeRuns: number; unknownRuns: number };
}
export interface RemoteStopReview {
  operation?: RemoteOperation;
  observation: "stopped" | "running" | "different-instance" | "unknown";
}

import { conversationImageByteLimit, conversationImageCountLimit, isImageUploadId } from "./conversation-images.js";
import type {
  WorkspacePathSearch,
  WorkspaceScope,
  WorkspaceTree,
  WorkspaceFile,
  WorkspaceGitScope,
  WorkspaceGitStatus,
  WorkspaceGitHistory,
  WorkspaceGitCommit,
  WorkspaceGitDiff,
} from "./workspace-contracts.js";
import type { NativeApprovalDecision, NativeUserAnswers } from "./native-contracts.js";
import type { NativeSlashCommand, NativeSkillChoice, NativeCommandParseResult } from "./native-commands.js";
import {
  nativeClaudePermission,
  nativeHistoryId,
  nativeRecordedTime,
  type NativeTraceTime,
  nativePreferenceName,
  nativeReasoningEffort,
  type NativeClaudePermission,
  type NativeCodexSettings,
  type NativeHistorySummary,
  type NativeHistoryTurn,
  type NativeModelPreferences,
  type NativeManagementChange,
  type NativeManagementState,
  type NativeManagementReceipt,
  type NativeSessionAssociation,
  type NativeSessionCacheTarget,
  type NativeSessionCacheView,
  type NativeSessionEngine,
  type NativeSessionMutation,
  type NativeSessionReceipt,
  type NativeSessionSource,
} from "./native-sessions.js";

export const nativeSessionProtocol = 1;
export const nativeImageChunkBytes = 192 * 1024;
export interface NativeSessionIdentity {
  version: typeof nativeSessionProtocol;
  deviceId: string;
  instanceId: string;
}
type Engine = { engine: NativeSessionEngine };
type Identifier = { requestId: string };
type Source = { source: NativeSessionSource };
type Association = NativeSessionCacheTarget;
type Discovery = { discoveryId: string };
type Ephemeral = {
  preferences?: NativeModelPreferences;
  permissionMode?: NativeClaudePermission;
  confirmDangerous?: true;
};
type DirectoryTarget = (Engine & { directoryId: string }) | Association;
export type NativePathReference = WorkspacePathSearch["entries"][number] & { start: number; end: number };
export type NativePathReferences = { scopeId: string; entries: NativePathReference[] };
type NativeAttachments = { imageIds?: string[]; paths?: NativePathReferences };
type Turn = Association & Identifier & { nativeTurnId: string };
export type NativeWorkspaceRead =
  | { kind: "scope" }
  | { kind: "tree"; scopeId: string; path?: string; cursor?: string }
  | { kind: "file"; scopeId: string; path: string }
  | { kind: "status"; scopeId: string; gitScope?: WorkspaceGitScope }
  | { kind: "history"; scopeId: string; offset?: number; gitScope?: WorkspaceGitScope }
  | { kind: "commit"; scopeId: string; commit: string; gitScope?: WorkspaceGitScope }
  | {
      kind: "diff";
      scopeId: string;
      path: string;
      change: WorkspaceGitDiff["kind"];
      commit?: string;
      gitScope?: WorkspaceGitScope;
    };
export type NativeWorkspaceValues = {
  scope: WorkspaceScope;
  tree: WorkspaceTree;
  file: WorkspaceFile;
  status: WorkspaceGitStatus;
  history: WorkspaceGitHistory;
  commit: WorkspaceGitCommit;
  diff: WorkspaceGitDiff;
};
export type NativeWorkspaceReply = {
  [K in keyof NativeWorkspaceValues]: { kind: K; result: NativeWorkspaceValues[K] };
}[keyof NativeWorkspaceValues];
export type NativeSessionInputs = {
  selectDirectory: { path: string };
  discover: Engine & { directoryId?: string; query?: string; archived?: boolean; limit?: number; cursor?: string };
  preview: Discovery & { before?: string };
  associations: { source?: NativeSessionSource };
  directory: { source?: NativeSessionSource; archived?: true; includeActivity?: true };
  offlineAssociations: { source?: NativeSessionSource };
  associate: Discovery & Identifier & { projectId: string | null };
  move: NativeSessionMutation & { projectId: string | null };
  remove: NativeSessionMutation & { queuedRequestIds?: string[] };
  managementState: Association;
  unlinkState: Association;
  manage: NativeSessionMutation & { change: NativeManagementChange; proof: string; acknowledgeRisk?: true };
  managementReceipt: Association & Identifier;
  associationReceipt: Identifier & Source;
  history: Association;
  historyImages: Association & { version: string };
  historyImage: Association & { version: string; turn: number; item: number; image: number };
  traceTiming: Association & { version: string };
  refreshHistory: Association;
  open: Association;
  watch: Association & { watchId: string; after: number; includeActivity?: true };
  close: Association & { watchId: string };
  workspaceRead: Association & { read: NativeWorkspaceRead };
  searchPaths: DirectoryTarget & { query: string };
  uploadImage: DirectoryTarget & Identifier & { imageId: string; offset: number; total: number; data: string };
  start: Engine &
    Identifier &
    Ephemeral &
    NativeAttachments & { directoryId: string; projectId: string | null; input: string };
  enqueue: Association & Identifier & Ephemeral & NativeAttachments & { input: string; acknowledgeRisk?: boolean };
  state: Association;
  executionReceipt: Engine & Identifier & { association?: Association };
  commandReceipt: Association & Identifier;
  startEvents: Engine & Identifier & { after: number };
  confirm: Association &
    Identifier & {
      revision: number;
      historyVersion: string;
      acknowledgeRisk?: boolean;
      permissionMode?: NativeClaudePermission;
      confirmDangerous?: true;
    };
  cancel: Association & Identifier;
  stop: Turn;
  stopNew: Engine & Identifier & { nativeTurnId?: string };
  steer: Turn & { operationId: string; input: string };
  approval: Turn & { pendingRequestId: string | number; decision: NativeApprovalDecision };
  answer: Turn & { pendingRequestId: string | number; answers: NativeUserAnswers };
  describe: Association;
  resolveInput: Association & { text: string };
  command: Association &
    Identifier & {
      revision: number;
      command: NativeSlashCommand;
      confirmDangerous?: true;
      acknowledgeRisk?: true;
      active?: Identifier & { nativeTurnId: string };
      nextTurn?: Omit<Ephemeral, "confirmDangerous">;
    };
};
export type NativeSessionOperation = keyof NativeSessionInputs;
export type NativeSessionRequest<K extends NativeSessionOperation = NativeSessionOperation> = {
  [P in K]: { operation: P; target: NativeSessionIdentity; input: NativeSessionInputs[P] };
}[K];
export type NativeSessionBridgeInput =
  | { hostId?: string; capability: true; instanceId?: string }
  | { hostId: string; offlineDirectory: true; instanceId?: string }
  | { hostId?: string; connectionId?: string; request: NativeSessionRequest };

export interface NativeWireReceipt {
  requestId: string;
  state: "queued" | "active" | "completed" | "cancelled" | "failed" | "read-only" | "unknown";
  associationId?: string;
  nativeTurnId?: string;
  message?: string;
  native?: { nativeId: string; source: NativeSessionSource };
}

export interface NativeWirePending {
  executionRequestId: string;
  requestId: string | number;
  nativeTurnId: string;
  kind: "approval" | "questions";
  title: string;
  questions?: readonly { id: string; question: string; options: readonly string[]; multiSelect?: boolean }[];
  approval?: {
    command?: string;
    path?: string;
    host?: string;
    reason?: string;
    decisions: readonly NativeApprovalDecision[];
  };
}
export interface NativeWireActivity {
  revision: number;
  actualPermission?: NativeClaudePermission;
  pause?: "restart" | "history" | "unknown" | "occupied" | "risk" | "unavailable" | "configuration" | "permission";
  queue: readonly (NativeWireReceipt & { input?: string })[];
  pending: readonly NativeWirePending[];
}
export interface NativeWireState extends NativeWireActivity {
  history: NativeSessionCacheView;
  historyVersion?: string;
}
export type NativeWireEvent =
  | { type: "linked"; association: NativeSessionAssociation }
  | { type: "started"; nativeId: string; nativeTurnId: string }
  | { type: "output"; delta: string }
  | { type: "permission"; mode: NativeClaudePermission }
  | { type: "settings"; actual: NativeCodexSettings }
  | { type: "request"; request: NativeWirePending }
  | { type: "request-resolved"; requestId: string | number; nativeTurnId: string }
  | { type: "history"; state: NativeSessionCacheView["state"]; version?: string };
export interface NativeWireBatch {
  sequence: number;
  gap: boolean;
  activity?: NativeWireActivity;
  events: readonly { sequence: number; requestId?: string; event: NativeWireEvent }[];
}
export type NativeCommandWireResult = {
  state: string;
  reason?: string;
  settings?: {
    defaults?: NativeModelPreferences;
    session?: NativeCodexSettings;
    revision: number;
    defaultsStatus: "confirmed" | "unconfirmed" | "unavailable";
  };
  execution?: {
    queued: number;
    active: number;
    unknown: number;
    pending: number;
    actualPermission?: NativeClaudePermission;
    historyState: string;
    pause?: string;
  };
  skills?: readonly NativeSkillChoice[];
  servers?: readonly { name: string; status: string }[];
  observed?: "configuration" | "running";
  target?: Association;
  revision?: number;
  preferences?: NativeModelPreferences;
  permissionMode?: NativeClaudePermission;
  activeMode?: NativeClaudePermission;
  confirmDangerous?: true;
  confirmation?: string;
  defaults?: NativeModelPreferences;
  actual?: NativeCodexSettings | NativeClaudePermission;
  nativeTurnId?: string;
  receipt?: NativeWireReceipt;
};
export type NativeSessionDirectoryEntry = NativeSessionAssociation & {
  title?: string;
  titleFromPrompt?: true;
  updatedAt?: number;
};

export type NativeSessionOutputs = {
  selectDirectory: { directoryId: string; cwd: string };
  discover: {
    source: NativeSessionSource;
    entries: readonly (NativeHistorySummary & { discoveryId: string; associationId?: string })[];
    nextCursor?: string;
  };
  preview: {
    source: NativeSessionSource;
    session: NativeHistorySummary;
    turns: readonly NativeHistoryTurn[];
    before?: string;
  };
  associations: { entries: readonly NativeSessionAssociation[] };
  directory: { entries: readonly NativeSessionDirectoryEntry[] };
  offlineAssociations: { entries: readonly NativeSessionDirectoryEntry[] };
  associate: NativeSessionReceipt;
  move: NativeSessionReceipt;
  remove: NativeSessionReceipt;
  managementState: NativeManagementState;
  unlinkState: Association & { revision: number; queuedRequestIds: string[]; active: boolean };
  manage: NativeManagementReceipt;
  managementReceipt: NativeManagementReceipt | null;
  associationReceipt: NativeSessionReceipt | null;
  history: NativeSessionCacheView;
  traceTiming: { associationId: string; version: string; entries: readonly NativeTraceTime[] };
  refreshHistory: NativeSessionCacheView;
  open: { watchId: string; leaseMs: number; state: NativeWireState };
  watch: NativeWireBatch;
  close: { accepted: true };
  historyImages: { associationId: string; version: string; entries: { turn: number; item: number; count: number }[] };
  historyImage: {
    associationId: string;
    version: string;
    turn: number;
    item: number;
    image: number;
    mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
    data: string;
  };
  workspaceRead: NativeWorkspaceReply;
  searchPaths: Pick<WorkspacePathSearch, "entries" | "partial"> & { scopeId: string };
  uploadImage: { accepted: true };
  start: NativeWireReceipt;
  enqueue: NativeWireReceipt;
  state: NativeWireState;
  executionReceipt: NativeWireReceipt | null;
  commandReceipt: NativeCommandWireResult | null;
  startEvents: NativeWireBatch;
  confirm: { accepted: true };
  cancel: NativeWireReceipt;
  stop: { accepted: true };
  stopNew: { accepted: true };
  steer: NativeWireReceipt;
  approval: { accepted: true };
  answer: { accepted: true };
  describe: {
    revision: number;
    commands: readonly { name: string; via: "native" | "cli" }[];
    skills: readonly NativeSkillChoice[];
  };
  resolveInput: NativeCommandParseResult;
  command: NativeCommandWireResult;
};
export type NativeSessionResponse<K extends NativeSessionOperation = NativeSessionOperation> = {
  [P in K]: { operation: P; identity: NativeSessionIdentity; value: NativeSessionOutputs[P] };
}[K];
export type NativeBridgeFailure = {
  state: "unsupported" | "offline" | "instance-changed" | "unknown";
  message: string;
};
export type NativeBridgeCapability = NativeSessionIdentity & { connectionId?: string };
export type NativeSessionBridgeResult = NativeBridgeCapability | NativeSessionResponse | NativeBridgeFailure;

type Check = (value: unknown) => boolean;
export const nativeWireRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const shape =
  (required: Record<string, Check>, optional: Record<string, Check> = {}): Check =>
  (value) =>
    nativeWireRecord(value) &&
    Object.keys(value).every((key) => Object.hasOwn(required, key) || Object.hasOwn(optional, key)) &&
    Object.entries(required).every(([key, verify]) => Object.hasOwn(value, key) && verify(value[key])) &&
    Object.entries(optional).every(
      ([key, verify]) => !Object.hasOwn(value, key) || value[key] === undefined || verify(value[key]),
    );
const text =
  (maximum: number, allowEmpty = false): Check =>
  (value) =>
    typeof value === "string" && value.length <= maximum && (allowEmpty || value.length > 0) && !value.includes("\0");
const match =
  (pattern: RegExp): Check =>
  (value) =>
    typeof value === "string" && pattern.test(value);
const id = match(/^[a-zA-Z0-9_-]{1,100}$/);
const hash = match(/^[a-f0-9]{64}$/);
const version = (value: unknown) => value === nativeSessionProtocol;
const bool = (value: unknown) => typeof value === "boolean";
const yes = (value: unknown) => value === true;
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const nullableId = (value: unknown) => value === null || id(value);
const engine = (value: unknown) => value === "codex" || value === "claude";
const userPreferences = shape(
  {},
  {
    model: (value) => !!nativePreferenceName(value),
    effort: (value) => !!(nativeReasoningEffort("codex", value) ?? nativeReasoningEffort("claude", value)),
  },
);
const mode = (value: unknown) => !!nativeClaudePermission(value);
const ephemeral = { preferences: userPreferences, permissionMode: mode, confirmDangerous: yes };
const source = shape({ engine, deviceId: nativeHistoryId, environmentId: hash });
const association = { source, associationId: nativeHistoryId };
const mutation = { ...association, requestId: id, expectedRevision: count };
const turn = { ...association, requestId: id, nativeTurnId: id };
const choice = (value: unknown) =>
  shape({ kind: (value) => value === "claude", mode })(value) ||
  shape({
    kind: (value) => value === "codex",
    approvalPolicy: (value) =>
      value === "untrusted" || value === "on-failure" || value === "on-request" || value === "never",
  })(value) ||
  shape({
    kind: (value) => value === "codex",
    sandbox: (value) => value === "readOnly" || value === "workspaceWrite" || value === "dangerFullAccess",
  })(value);
const literal = (name: string) => (value: unknown) => value === name;
const command: Check = (value) => {
  if (!nativeWireRecord(value)) return false;
  switch (value.type) {
    case "permission":
      return shape({ type: literal("permission") }, { choice })(value);
    case "model":
      return shape({ type: literal("model") }, { choice: userPreferences })(value);
    case "refresh":
      return shape({ type: literal("refresh") }, { confirmation: nativeHistoryId })(value);
    case "skill":
      return shape({ type: literal("skill"), skillId: hash, args: text(100000, true) })(value);
    case "status":
    case "compact":
    case "mcp":
    case "skills":
      return Object.keys(value).length === 1;
    default:
      return false;
  }
};
const pendingId = (value: unknown) => id(value) || count(value);
const answers: Check = (value) =>
  nativeWireRecord(value) &&
  Object.keys(value).length <= 32 &&
  Object.entries(value).every(
    ([key, entries]) => id(key) && Array.isArray(entries) && entries.length <= 32 && entries.every(text(16_384, true)),
  );
const attachments = {
  imageIds: (value: unknown) =>
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= conversationImageCountLimit &&
    value.every(isImageUploadId) &&
    new Set(value).size === value.length,
  paths: shape({
    scopeId: match(/^[a-f0-9]{64}$/),
    entries: (value) =>
      Array.isArray(value) &&
      value.length > 0 &&
      value.length <= 40 &&
      value.every(
        shape({
          path: (path) =>
            text(4096)(path) &&
            (path as string)
              .split("/")
              .every((part) => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git"),
          kind: (kind) => kind === "file" || kind === "directory",
          start: count,
          end: count,
        }),
      ),
  }),
};
const directoryTarget = { engine, directoryId: nativeHistoryId };
const uploadChunk = {
  requestId: id,
  imageId: isImageUploadId,
  offset: count,
  total: count,
  data: text(Math.ceil(nativeImageChunkBytes / 3) * 4),
};
const workspaceScopeId = match(/^[a-f0-9]{64}$/);
const workspaceGitScope = (value: unknown) => value === "conversation";
const fullCommit = match(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const relativePath =
  (allowRoot: boolean): Check =>
  (value) =>
    text(4096, allowRoot)(value) &&
    (value === "" ||
      ((value as string).split("/").every((part) => part && part !== "." && part !== "..") &&
        !/^[A-Za-z]:/.test(value as string)));
const workspaceReadChecks: Record<NativeWorkspaceRead["kind"], Check> = {
  scope: shape({ kind: (value) => value === "scope" }),
  tree: shape(
    { kind: (value) => value === "tree", scopeId: workspaceScopeId },
    { path: relativePath(true), cursor: text(16000) },
  ),
  file: shape({ kind: (value) => value === "file", scopeId: workspaceScopeId, path: relativePath(false) }),
  status: shape({ kind: (value) => value === "status", scopeId: workspaceScopeId }, { gitScope: workspaceGitScope }),
  history: shape(
    { kind: (value) => value === "history", scopeId: workspaceScopeId },
    { gitScope: workspaceGitScope, offset: (value) => count(value) && Number(value) <= 10000 },
  ),
  commit: shape(
    { kind: (value) => value === "commit", scopeId: workspaceScopeId, commit: fullCommit },
    { gitScope: workspaceGitScope },
  ),
  diff: (value) =>
    shape(
      {
        kind: (value) => value === "diff",
        scopeId: workspaceScopeId,
        path: relativePath(false),
        change: (value) => value === "working" || value === "staged" || value === "commit",
      },
      { gitScope: workspaceGitScope, commit: fullCommit },
    )(value) &&
    nativeWireRecord(value) &&
    (value.change !== "commit" || !!value.commit),
};
const nativeWorkspaceRead: Check = (value) =>
  nativeWireRecord(value) &&
  typeof value.kind === "string" &&
  Object.hasOwn(workspaceReadChecks, value.kind) &&
  workspaceReadChecks[value.kind as NativeWorkspaceRead["kind"]](value);
const managementChange: Check = (value) =>
  shape({
    type: (value) => value === "rename",
    title: (value) =>
      text(240)(value) && typeof value === "string" && value.trim() === value && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value),
  })(value) || shape({ type: (value) => value === "archive" || value === "restore" })(value);
const managementReceipt: Check = (value) =>
  shape({ state: (v) => v === "accepted" || v === "unknown", requestId: id })(value) ||
  shape({ state: (v) => v === "confirmed", requestId: id, revision: count })(value) ||
  shape({ state: (v) => v === "failed", requestId: id, message: text(2000) })(value);
const checks: Record<NativeSessionOperation, Check> = {
  selectDirectory: shape({
    path: (value) => text(4096)(value) && (value as string).startsWith("/") && !/[\r\n]/.test(value as string),
  }),
  discover: shape(
    { engine },
    {
      directoryId: nativeHistoryId,
      query: text(240, true),
      archived: bool,
      limit: (v) => count(v) && (v as number) >= 1 && (v as number) <= 40,
      cursor: nativeHistoryId,
    },
  ),
  preview: shape({ discoveryId: nativeHistoryId }, { before: match(/^\d{1,8}\.[a-f0-9]{64}$/) }),
  associations: shape({}, { source }),
  directory: shape({}, { source, archived: yes, includeActivity: yes }),
  offlineAssociations: shape({}, { source }),
  associate: shape({ discoveryId: nativeHistoryId, requestId: id, projectId: nullableId }),
  move: shape({ ...mutation, projectId: nullableId }),
  remove: shape(mutation, {
    queuedRequestIds: (value) =>
      Array.isArray(value) && value.length <= 5000 && value.every(id) && new Set(value).size === value.length,
  }),
  managementState: shape(association),
  unlinkState: shape(association),
  manage: shape({ ...mutation, change: managementChange, proof: workspaceScopeId }, { acknowledgeRisk: yes }),
  managementReceipt: shape({ ...association, requestId: id }),
  associationReceipt: shape({ source, requestId: id }),
  history: shape(association),
  historyImages: shape({ ...association, version: workspaceScopeId }),
  historyImage: shape({ ...association, version: workspaceScopeId, turn: count, item: count, image: count }),
  traceTiming: shape({ ...association, version: workspaceScopeId }),
  refreshHistory: shape(association),
  open: shape(association),
  watch: shape({ ...association, watchId: nativeHistoryId, after: count }, { includeActivity: yes }),
  close: shape({ ...association, watchId: nativeHistoryId }),
  workspaceRead: shape({ ...association, read: nativeWorkspaceRead }),
  searchPaths: (value) =>
    shape({ ...directoryTarget, query: text(256, true) })(value) ||
    shape({ ...association, query: text(256, true) })(value),
  uploadImage: (value) =>
    shape({ ...directoryTarget, ...uploadChunk })(value) || shape({ ...association, ...uploadChunk })(value),
  start: shape(
    { engine, requestId: id, directoryId: nativeHistoryId, projectId: nullableId, input: text(1_000_000, true) },
    { ...ephemeral, ...attachments },
  ),
  enqueue: shape(
    { ...association, requestId: id, input: text(1_000_000, true) },
    { ...ephemeral, ...attachments, acknowledgeRisk: bool },
  ),
  state: shape(association),
  executionReceipt: shape({ engine, requestId: id }, { association: shape(association) }),
  commandReceipt: shape({ ...association, requestId: id }),
  startEvents: shape({ engine, requestId: id, after: count }),
  confirm: shape(
    { ...association, requestId: id, revision: count, historyVersion: nativeHistoryId },
    { acknowledgeRisk: bool, permissionMode: mode, confirmDangerous: yes },
  ),
  cancel: shape({ ...association, requestId: id }),
  stop: shape(turn),
  stopNew: shape({ engine, requestId: id }, { nativeTurnId: id }),
  steer: shape({ ...turn, operationId: id, input: text(1_000_000) }),
  approval: shape({
    ...turn,
    pendingRequestId: pendingId,
    decision: (value) => value === "accept" || value === "decline" || value === "cancel",
  }),
  answer: shape({ ...turn, pendingRequestId: pendingId, answers }),
  describe: shape(association),
  resolveInput: shape({ ...association, text: text(1_000_000, true) }),
  command: shape(
    { ...association, requestId: id, revision: count, command },
    {
      confirmDangerous: yes,
      acknowledgeRisk: yes,
      active: shape({ requestId: id, nativeTurnId: id }),
      nextTurn: shape({}, { permissionMode: mode, preferences: userPreferences }),
    },
  ),
};

export const isNativeSessionIdentity = (value: unknown): value is NativeSessionIdentity =>
  shape({ version, instanceId: nativeHistoryId, deviceId: nativeHistoryId })(value);
export function isNativeSessionRequest(value: unknown): value is NativeSessionRequest {
  return (
    nativeWireRecord(value) &&
    Object.keys(value).length === 3 &&
    typeof value.operation === "string" &&
    Object.hasOwn(checks, value.operation) &&
    isNativeSessionIdentity(value.target) &&
    checks[value.operation as NativeSessionOperation](value.input)
  );
}
export function isNativeSessionBridgeInput(value: unknown): value is NativeSessionBridgeInput {
  return (
    shape({ capability: yes }, { hostId: nativeHistoryId, instanceId: nativeHistoryId })(value) ||
    shape({ offlineDirectory: yes, hostId: nativeHistoryId }, { instanceId: nativeHistoryId })(value) ||
    shape({ request: isNativeSessionRequest }, { hostId: nativeHistoryId, connectionId: nativeHistoryId })(value)
  );
}
export function nativeSessionReadOnly(request: NativeSessionRequest) {
  switch (request.operation) {
    case "workspaceRead":
    case "searchPaths":
    case "discover":
    case "preview":
    case "directory":
    case "associations":
    case "offlineAssociations":
    case "associationReceipt":
    case "managementState":
    case "unlinkState":
    case "managementReceipt":
    case "history":
    case "historyImages":
    case "historyImage":
    case "traceTiming":
    case "refreshHistory":
    case "open":
    case "watch":
    case "close":
    case "state":
    case "executionReceipt":
    case "commandReceipt":
    case "startEvents":
    case "describe":
    case "resolveInput":
      return true;
    case "command": {
      const command = request.input.command;
      return (
        ["status", "mcp", "skills"].includes(command.type) ||
        ((command.type === "model" || command.type === "permission") && command.choice === undefined)
      );
    }
    default:
      return false;
  }
}
export function sameNativeSessionIdentity(left: NativeSessionIdentity, right: NativeSessionIdentity) {
  return left.version === right.version && left.deviceId === right.deviceId && left.instanceId === right.instanceId;
}

export const isNativeBridgeFailure = (value: unknown): value is NativeBridgeFailure =>
  shape({
    state: (status) => ["unsupported", "offline", "instance-changed", "unknown"].includes(String(status)),
    message: text(2000),
  })(value);
export const isNativeBridgeCapability = (value: unknown): value is NativeBridgeCapability =>
  shape({ version, instanceId: nativeHistoryId, deviceId: nativeHistoryId }, { connectionId: nativeHistoryId })(value);
const directoryEntry = shape(
  {
    deviceId: nativeHistoryId,
    engine,
    environmentId: hash,
    id: nativeHistoryId,
    nativeId: nativeHistoryId,
    cwd: text(4096),
    projectId: nullableId,
    revision: count,
  },
  { title: text(300), titleFromPrompt: yes, updatedAt: count },
);
const oneOf =
  (...values: string[]): Check =>
  (value) =>
    typeof value === "string" && values.includes(value);
const array =
  (item: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(item);
const accepted = shape({ accepted: yes });
const receipt = shape(
  {
    requestId: id,
    state: oneOf("queued", "active", "completed", "cancelled", "failed", "read-only", "unknown"),
  },
  {
    associationId: nativeHistoryId,
    nativeTurnId: nativeHistoryId,
    message: text(8000),
    input: text(1_000_000, true),
    native: shape({ nativeId: nativeHistoryId, source }),
  },
);
const associationReceipt = shape({
  requestId: id,
  kind: oneOf("associate", "move", "remove"),
  associationId: nativeHistoryId,
  revision: count,
});
const historyState = oneOf("unverified", "ready", "missing", "unavailable", "source-changed");
const historyFields = {
  nativeId: nativeHistoryId,
  cwd: text(4096),
  title: text(4096, true),
  firstPrompt: text(64000, true),
  archived: bool,
};
const historyOptional = { updatedAt: count, provider: text(1000) };
const historySummary = shape(historyFields, historyOptional);
const turns = array(
  shape({
    items: array(
      (value) =>
        shape(
          { kind: oneOf("user", "assistant"), text: text(64000, true) },
          { hasImage: yes, truncated: yes },
        )(value) || shape({ kind: literal("tool"), tool: text(1000) }, { status: text(1000) })(value),
    ),
  }),
);
const historyView = shape(
  { associationId: nativeHistoryId, state: historyState },
  {
    watching: oneOf("active", "unavailable"),
    cache: shape({ session: historySummary, turns, version: hash, confirmedAt: count }, { hasOtherBranches: yes }),
  },
);
const decisions = oneOf("accept", "decline", "cancel");
const pending = shape(
  {
    executionRequestId: id,
    requestId: pendingId,
    nativeTurnId: nativeHistoryId,
    kind: oneOf("approval", "questions"),
    title: text(1000),
  },
  {
    questions: array(shape({ id, question: text(1200), options: array(text(250)) }, { multiSelect: bool })),
    approval: shape(
      { decisions: array(decisions) },
      { command: text(8192), path: text(4096), host: text(240), reason: text(1200) },
    ),
  },
);
const pause = oneOf("restart", "history", "unknown", "occupied", "risk", "unavailable", "configuration", "permission");
const activityFields = { revision: count, queue: array(receipt), pending: array(pending) };
const activityOptional = { actualPermission: mode, pause };
const activityView = shape(activityFields, activityOptional);
const stateView = shape(
  { ...activityFields, history: historyView },
  { ...activityOptional, historyVersion: nativeHistoryId },
);
const settingsFields = { model: text(300), effort: text(100), provider: text(300) };
const settingsView = shape({}, { ...settingsFields, approvalPolicy: text(100), sandbox: text(100) });
const event: Check = (value) => {
  if (!nativeWireRecord(value)) return false;
  switch (value.type) {
    case "linked":
      return shape({ type: literal("linked"), association: directoryEntry })(value);
    case "started":
      return shape({ type: literal("started"), nativeId: nativeHistoryId, nativeTurnId: nativeHistoryId })(value);
    case "output":
      return shape({ type: literal("output"), delta: (delta) => typeof delta === "string" && delta.length <= 256000 })(
        value,
      );
    case "permission":
      return shape({ type: literal("permission"), mode })(value);
    case "settings":
      return shape({ type: literal("settings"), actual: settingsView })(value);
    case "request":
      return shape({ type: literal("request"), request: pending })(value);
    case "request-resolved":
      return shape({ type: literal("request-resolved"), requestId: pendingId, nativeTurnId: nativeHistoryId })(value);
    case "history":
      return shape({ type: literal("history"), state: historyState }, { version: hash })(value);
    default:
      return false;
  }
};
const batch = shape(
  {
    sequence: count,
    gap: bool,
    events: array(shape({ sequence: count, event }, { requestId: id })),
  },
  { activity: activityView },
);
const skill = shape({ id: hash, name: text(200) }, { scope: text(200), via: oneOf("native", "cli") });
const modelSettings = shape({}, settingsFields);
const commandView = shape(
  { state: text(100) },
  {
    reason: text(8000),
    defaults: modelSettings,
    preferences: modelSettings,
    actual: (value) => mode(value) || settingsView(value),
    permissionMode: mode,
    activeMode: mode,
    confirmDangerous: yes,
    confirmation: nativeHistoryId,
    observed: oneOf("configuration", "running"),
    revision: count,
    nativeTurnId: nativeHistoryId,
    receipt,
    target: shape({ associationId: nativeHistoryId, source }),
    skills: array(skill),
    servers: array(shape({ name: text(250), status: text(100) })),
    settings: shape(
      { revision: count, defaultsStatus: oneOf("confirmed", "unconfirmed", "unavailable") },
      { defaults: modelSettings, session: settingsView },
    ),
    execution: shape(
      { queued: count, active: count, unknown: count, pending: count, historyState },
      { actualPermission: mode, pause },
    ),
  },
);
const parseView: Check = (value) => {
  if (!nativeWireRecord(value)) return false;
  switch (value.kind) {
    case "message":
      return shape({ kind: literal("message") })(value);
    case "control":
      return shape({ kind: literal("control"), command })(value);
    case "invalid":
      return shape({ kind: literal("invalid"), name: text(100) })(value);
    case "skill":
      return shape({ kind: literal("skill"), skillId: hash, args: text(1_000_000, true) })(value);
    case "choice":
      return shape({
        kind: literal("choice"),
        name: text(100),
        args: text(1_000_000, true),
        entries: array(
          (item) =>
            shape({ type: literal("control"), name: text(100) })(item) ||
            shape({ type: literal("skill"), skillId: hash, name: text(100) })(item),
        ),
      })(value);
    default:
      return false;
  }
};
const nullable =
  (check: Check): Check =>
  (value) =>
    value === null || check(value);
const workspaceScopeShape = shape({ conversationId: id, cwd: text(4096), root: text(4096), scopeId: workspaceScopeId });
const workspaceChange = (value: unknown) =>
  ["added", "modified", "deleted", "type-changed", "conflict", "unverified"].some((kind) => kind === value);
const workspaceArray =
  (item: Check, limit: number): Check =>
  (value) =>
    Array.isArray(value) && value.length <= limit && value.every(item);
const workspaceResults: Record<NativeWorkspaceRead["kind"], Check> = {
  scope: workspaceScopeShape,
  tree: shape(
    {
      scope: workspaceScopeShape,
      path: relativePath(true),
      parent: (value) => value === null || relativePath(true)(value),
      entries: workspaceArray(
        shape({
          name: text(4096),
          path: relativePath(false),
          kind: (value) => ["directory", "file", "symlink", "other"].some((kind) => kind === value),
        }),
        512,
      ),
    },
    { cursor: text(16000) },
  ),
  file: (value) => {
    const base = { scope: workspaceScopeShape, path: relativePath(false), bytes: count, hash: workspaceScopeId };
    return (
      shape({ ...base, kind: (kind) => kind === "text", text: text(1_048_576, true) })(value) ||
      shape({
        ...base,
        kind: (kind) => kind === "image",
        data: (value) => text(2_800_000)(value) && match(/^[A-Za-z0-9+/]+={0,2}$/)(value),
        mimeType: (mime) => ["image/png", "image/jpeg", "image/gif", "image/webp"].some((kind) => kind === mime),
      })(value)
    );
  },
  status: shape(
    {
      scope: workspaceScopeShape,
      available: bool,
      comparison: (value) => value === "raw",
      partial: bool,
      changes: workspaceArray(
        shape(
          { path: relativePath(false) },
          {
            staged: workspaceChange,
            working: workspaceChange,
            untracked: bool,
            warning: text(65536),
          },
        ),
        4096,
      ),
      diagnostics: workspaceArray(text(65536, true), 4096),
    },
    { repositoryRoot: text(4096), branch: text(65536), head: fullCommit },
  ),
  history: shape(
    {
      scope: workspaceScopeShape,
      offset: count,
      hasMore: bool,
      commits: workspaceArray(
        shape({
          id: fullCommit,
          parents: workspaceArray(fullCommit, 1024),
          author: text(65536, true),
          timestamp: (value) => Number.isSafeInteger(value),
          subject: text(1_048_576, true),
        }),
        30,
      ),
    },
    { repositoryRoot: text(4096) },
  ),
  commit: shape(
    {
      scope: workspaceScopeShape,
      commit: fullCommit,
      changes: workspaceArray(shape({ path: relativePath(false), kind: workspaceChange }), 4096),
    },
    { firstParent: fullCommit },
  ),
  diff: shape(
    {
      scope: workspaceScopeShape,
      path: relativePath(false),
      kind: (value) => value === "commit" || value === "working" || value === "staged",
      text: text(2_097_152, true),
      binary: bool,
    },
    { commit: fullCommit, diagnostic: text(65536, true) },
  ),
};

const outputChecks: Record<NativeSessionOperation, Check> = {
  selectDirectory: shape({ directoryId: nativeHistoryId, cwd: text(4096) }),
  discover: shape(
    {
      source,
      entries: array(
        shape(
          { ...historyFields, discoveryId: nativeHistoryId },
          { ...historyOptional, associationId: nativeHistoryId },
        ),
      ),
    },
    { nextCursor: text(8192) },
  ),
  preview: shape({ source, session: historySummary, turns }, { before: text(8192) }),
  associations: shape({ entries: array(directoryEntry) }),
  directory: shape({ entries: array(directoryEntry) }),
  offlineAssociations: shape({ entries: array(directoryEntry) }),
  associate: associationReceipt,
  move: associationReceipt,
  remove: associationReceipt,
  unlinkState: shape({ ...association, revision: count, queuedRequestIds: array(id), active: bool }),
  managementState: shape({
    ...association,
    title: text(300, true),
    cwd: text(4096),
    revision: count,
    nativeId: nativeHistoryId,
    archived: bool,
    archiveScope: (value) => value === "native" || value === "workbench",
    directoryReady: bool,
    proof: workspaceScopeId,
  }),
  manage: managementReceipt,
  managementReceipt: nullable(managementReceipt),
  associationReceipt: nullable(associationReceipt),
  history: historyView,
  traceTiming: shape({
    associationId: id,
    version: workspaceScopeId,
    entries: workspaceArray(
      (value) =>
        shape({ turn: count, startedAt: (v) => !!nativeRecordedTime(v) })(value) ||
        shape({ turn: count, item: count, recordedAt: (v) => !!nativeRecordedTime(v) })(value) ||
        shape({ turn: count, item: count, durationMs: count })(value),
      10_000,
    ),
  }),
  historyImages: shape({
    associationId: nativeHistoryId,
    version: hash,
    entries: array(
      shape({
        turn: count,
        item: count,
        count: (value) => count(value) && (value as number) >= 1 && (value as number) <= conversationImageCountLimit,
      }),
    ),
  }),
  historyImage: shape({
    associationId: nativeHistoryId,
    version: hash,
    turn: count,
    item: count,
    image: count,
    mimeType: oneOf("image/png", "image/jpeg", "image/gif", "image/webp"),
    data: (value) =>
      text(Math.ceil(conversationImageByteLimit / 3) * 4)(value) && match(/^[A-Za-z0-9+/]+={0,2}$/)(value),
  }),
  refreshHistory: historyView,
  open: shape({ watchId: nativeHistoryId, leaseMs: count, state: stateView }),
  watch: batch,
  close: accepted,
  workspaceRead: (value) =>
    nativeWireRecord(value) &&
    Object.keys(value).length === 2 &&
    typeof value.kind === "string" &&
    Object.hasOwn(workspaceResults, value.kind) &&
    workspaceResults[value.kind as NativeWorkspaceRead["kind"]](value.result),
  searchPaths: shape({
    scopeId: match(/^[a-f0-9]{64}$/),
    partial: bool,
    entries: (value) =>
      Array.isArray(value) &&
      value.length <= 40 &&
      value.every(
        shape({
          path: text(4096),
          kind: (kind) => kind === "file" || kind === "directory",
        }),
      ),
  }),
  uploadImage: accepted,
  start: receipt,
  enqueue: receipt,
  state: stateView,
  executionReceipt: nullable(receipt),
  commandReceipt: nullable(commandView),
  startEvents: batch,
  confirm: accepted,
  cancel: receipt,
  stop: accepted,
  stopNew: accepted,
  steer: receipt,
  approval: accepted,
  answer: accepted,
  describe: shape({
    revision: count,
    commands: array(shape({ name: text(100), via: oneOf("native", "cli") })),
    skills: array(skill),
  }),
  resolveInput: parseView,
  command: commandView,
};
function sameSource(value: Record<string, unknown>, expected: NativeSessionSource) {
  return (
    value.deviceId === expected.deviceId &&
    value.engine === expected.engine &&
    value.environmentId === expected.environmentId
  );
}
export function isNativeSessionResponse(value: unknown, request: NativeSessionRequest): value is NativeSessionResponse {
  if (
    !nativeWireRecord(value) ||
    Object.keys(value).length !== 3 ||
    value.operation !== request.operation ||
    !isNativeSessionIdentity(value.identity) ||
    !sameNativeSessionIdentity(value.identity, request.target) ||
    !outputChecks[request.operation](value.value)
  )
    return false;
  const response = value as NativeSessionResponse;
  const { input } = request;
  switch (response.operation) {
    case "directory":
    case "associations":
    case "offlineAssociations":
      return response.value.entries.every(
        (entry) =>
          entry.deviceId === request.target.deviceId &&
          (!("source" in input) || !input.source || sameSource({ ...entry }, input.source)),
      );
    case "discover":
      return (
        response.value.source.deviceId === request.target.deviceId &&
        request.operation === "discover" &&
        response.value.source.engine === request.input.engine
      );
    case "preview":
      return response.value.source.deviceId === request.target.deviceId;
    case "history":
    case "refreshHistory":
      return "associationId" in input && response.value.associationId === input.associationId;
    case "watch": {
      if (request.operation !== "watch") return false;
      const { activity } = response.value;
      return (
        !activity ||
        (request.input.includeActivity === true &&
          activity.queue.every((entry) => entry.associationId === request.input.associationId) &&
          activity.pending.every((pending) =>
            activity.queue.some(
              (entry) =>
                entry.requestId === pending.executionRequestId &&
                entry.state === "active" &&
                entry.nativeTurnId === pending.nativeTurnId,
            ),
          ))
      );
    }
    case "startEvents":
      return !response.value.activity;
    case "state":
    case "open": {
      const current = response.operation === "open" ? response.value.state : response.value;
      return (
        "associationId" in input &&
        current.history.associationId === input.associationId &&
        current.queue.every((entry) => entry.associationId === input.associationId)
      );
    }
    case "historyImage":
      return (
        request.operation === "historyImage" &&
        response.value.associationId === request.input.associationId &&
        response.value.version === request.input.version &&
        response.value.turn === request.input.turn &&
        response.value.item === request.input.item &&
        response.value.image === request.input.image
      );
    case "historyImages":
    case "traceTiming":
      return (
        request.operation === response.operation &&
        response.value.version === request.input.version &&
        response.value.associationId === request.input.associationId
      );
    case "workspaceRead": {
      if (request.operation !== "workspaceRead" || response.value.kind !== request.input.read.kind) return false;
      const { read } = request.input;
      const reply = response.value;
      const scope = reply.kind === "scope" ? reply.result : reply.result.scope;
      if (scope.conversationId !== request.input.associationId || ("scopeId" in read && scope.scopeId !== read.scopeId))
        return false;
      switch (reply.kind) {
        case "tree":
          return read.kind === "tree" && reply.result.path === (read.path ?? "");
        case "file":
          return read.kind === "file" && reply.result.path === read.path;
        case "history":
          return read.kind === "history" && reply.result.offset === (read.offset ?? 0);
        case "commit":
          return read.kind === "commit" && reply.result.commit === read.commit;
        case "diff":
          return (
            read.kind === "diff" &&
            reply.result.path === read.path &&
            reply.result.kind === read.change &&
            reply.result.commit === read.commit
          );
        default:
          return true;
      }
    }
    case "associate":
    case "move":
    case "remove":
      return (
        "requestId" in input &&
        response.value.requestId === input.requestId &&
        response.value.kind === response.operation &&
        (!("associationId" in input) || response.value.associationId === input.associationId)
      );
    case "associationReceipt":
      return response.value === null || ("requestId" in input && response.value.requestId === input.requestId);
    case "start":
    case "enqueue":
    case "cancel":
    case "steer":
    case "executionReceipt": {
      if (response.value === null) return true;
      const expectedId =
        request.operation === "steer" ? request.input.operationId : "requestId" in input ? input.requestId : undefined;
      const associationId =
        "associationId" in input
          ? input.associationId
          : "association" in input
            ? input.association?.associationId
            : undefined;
      return (
        response.value.requestId === expectedId &&
        (associationId === undefined || response.value.associationId === associationId)
      );
    }
    case "managementState":
    case "unlinkState":
      return (
        (request.operation === "managementState" || request.operation === "unlinkState") &&
        response.value.associationId === request.input.associationId &&
        sameSource({ ...response.value.source }, request.input.source)
      );
    case "manage":
    case "managementReceipt":
      return response.value === null || ("requestId" in input && response.value.requestId === input.requestId);
    case "command":
    case "commandReceipt":
      return (
        !response.value?.target ||
        ("associationId" in input &&
          "source" in input &&
          !!input.source &&
          response.value.target.associationId === input.associationId &&
          sameSource({ ...response.value.target.source }, input.source))
      );
    default:
      return true;
  }
}

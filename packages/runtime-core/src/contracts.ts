export interface EngineCapabilities {
  readonly changeDirectoryInSession: boolean;
  readonly insertAtToolBoundary: boolean;
  readonly releaseExecutionWhileWaiting: boolean;
}

/** Authorizers can cancel an unstarted entry without awaiting its own readiness promise. */
export class BeforeStartCancellation extends Error {}
export class BeforeStartConfigurationConflict extends Error {
  constructor(
    message: string,
    readonly reason?: "unsupported-images",
  ) {
    super(message);
  }
}

export interface Agent {
  readonly id: string;
  readonly engine: string;
  readonly name?: string;
  readonly avatar?: string;
  readonly profileRevision?: number;
  readonly executionPreferences?: import("./execution-preferences.js").ConversationExecutionPreferences;
  readonly manuallyPaused?: boolean;
  readonly archived?: boolean;
}

export type AgentDocumentField = "prompt" | "memory" | "memory-settings";
export interface AgentMemorySettings {
  memory: boolean;
  recent: boolean;
  proactive?: boolean;
}
export function parseAgentMemorySettings(text: string): AgentMemorySettings {
  const value = JSON.parse(text) as AgentMemorySettings;
  if (
    !value ||
    Object.keys(value).some((key) => !["memory", "recent", "proactive"].includes(key)) ||
    typeof value.memory !== "boolean" ||
    typeof value.recent !== "boolean" ||
    (value.proactive !== undefined && typeof value.proactive !== "boolean")
  )
    throw Error("Agent 记忆设置无效。");
  return value;
}
export interface AgentMemoryUndo {
  readonly id: string;
  readonly key: string;
  readonly previous: string | null;
}
export interface AgentMemoryUndoInput {
  readonly key: string;
  readonly id: string;
}
export interface AgentMemoryUndoResult extends AgentMemoryUndoInput {
  readonly state: "applied";
}
export function isAgentMemoryUndoInput(value: unknown): value is AgentMemoryUndoInput {
  if (!value || typeof value !== "object") return false;
  const { id, key } = value as Partial<AgentMemoryUndoInput>;
  return (
    Object.keys(value).length === 2 &&
    typeof id === "string" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id) &&
    typeof key === "string" &&
    /^[a-z0-9][a-z0-9_-]{0,63}$/.test(key)
  );
}
export interface AgentDocument {
  readonly field: AgentDocumentField;
  readonly text: string;
  readonly hash: string;
}
export interface AgentFileWrite {
  readonly id: string;
  readonly agentId: string;
  readonly field: AgentDocumentField;
  readonly beforeHash: string;
  readonly afterHash: string;
  readonly state: "pending" | "applied" | "not_applied" | "conflict";
}
export interface ConversationTitleGeneration {
  readonly executionId: string;
  readonly state: "running" | "applied" | "failed" | "unknown" | "cancelled" | "superseded";
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly stopConfirmed: boolean;
  /** Runtime projection only; never a persisted proof or an authority supplied by clients. */
  readonly canRetryStop?: boolean;
  readonly error?: string;
}
export interface ConversationProjectInput {
  readonly conversationId: string;
  readonly expectedRevision: number;
  readonly projectId: string | null;
}
export function isConversationProjectInput(value: unknown): value is ConversationProjectInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const input = value as ConversationProjectInput;
  const validId = (id: unknown) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
  return (
    Object.keys(input).every((key) => ["conversationId", "expectedRevision", "projectId"].includes(key)) &&
    validId(input.conversationId) &&
    Number.isSafeInteger(input.expectedRevision) &&
    input.expectedRevision >= 0 &&
    input.expectedRevision < Number.MAX_SAFE_INTEGER &&
    (input.projectId === null || validId(input.projectId))
  );
}

export interface Conversation {
  readonly id: string;
  readonly agentId: string;
  /** Optional organizational membership; changing a project's defaults does not change this cwd. */
  readonly projectId?: string;
  readonly projectRevision?: number;
  readonly cwd: string;
  readonly executionPreferences?: import("./execution-preferences.js").ConversationExecutionPreferences;
  readonly title?: string;
  readonly titleRevision?: number;
  readonly titleSource?: "provisional" | "automatic" | "manual";
  readonly titleGeneration?: ConversationTitleGeneration;
  /** Server projection keyed to durable message event sequences. */
  readonly reading?: import("./conversation-reading.js").ConversationReading;
  /** Server-derived read-only ownership; dedicated group conversations are not private chat targets. */
  readonly purpose?: {
    readonly kind: "group-member" | "group-worker";
    readonly groupId: string;
    readonly memberId: string;
  };
  readonly promptSnapshot?: { readonly hash: string; readonly text: string };
}

export type ExecutionStatus =
  "configuration-blocked" | "queued" | "running" | "retrying" | "completed" | "failed" | "cancelled";

/** Internal execution record, not a product-level task entity. */
export interface Execution {
  readonly id: string;
  readonly conversationId: string;
  readonly agentId: string;
  readonly input: string;
  readonly knowledgeReferences?: readonly string[];
  readonly images?: readonly import("./conversation-images.js").ConversationImage[];
  readonly configurationConflict?: "unsupported-images";
  readonly status: ExecutionStatus;
  /** Initial attempt plus at most three explicitly safe retries. */
  readonly attempts: number;
  readonly output?: string;
  readonly error?: string;
}

export type RuntimeEvent =
  | { readonly type: "execution.updated"; readonly conversationId: string; readonly execution: Execution }
  | {
      readonly type: "execution.output";
      readonly conversationId: string;
      readonly executionId: string;
      readonly text: string;
    };

export interface EngineStartRequest {
  readonly execution: Execution;
  readonly conversation: Conversation;
  readonly emitOutput: (text: string) => void;
}

export interface EngineExecution {
  /** Settles only after this model attempt has stopped. Background resources have a separate explicit lifecycle. */
  readonly completion: Promise<{ output?: string; cancelled?: boolean }>;
  /** Resolve only after execution is actually stopped; reject if stop cannot be confirmed. */
  cancel(): Promise<void>;
}

export interface EngineAdapter {
  readonly id: string;
  readonly capabilities: EngineCapabilities;
  /** Must return a handle synchronously; asynchronous startup belongs in completion. */
  start(request: EngineStartRequest): EngineExecution;
}

/** Only adapters which know that replay cannot duplicate side effects may mark a failure safe. */
export class EngineFailure extends Error {
  constructor(
    message: string,
    readonly safeToRetry = false,
  ) {
    super(message);
    this.name = "EngineFailure";
  }
}

/** An auxiliary request was refused before submitting a native model turn. */
export class AuxiliaryIsolationRefused extends EngineFailure {
  constructor() {
    super("无法确认 Codex 辅助任务的无工具隔离配置，未发起模型请求。", false);
  }
}

/** The engine could not prove whether a submitted attempt reached a terminal state. */
export class EngineOutcomeUnknown extends EngineFailure {
  constructor(message: string) {
    super(message, false);
    this.name = "EngineOutcomeUnknown";
  }
}

export interface ExecutionHook {
  readonly id: string;
  beforeExecution?(execution: Execution): void | Promise<void>;
}

export interface RuntimeOptions {
  /** Mandatory policy boundary, also used by submissions from built-in modules. */
  authorize(execution: Execution, conversation: Conversation): void | Promise<void>;
  /** Observation only, not a transactional persistence boundary. */
  onEvent?(event: RuntimeEvent): void;
  /** Observability failures must not change already-committed execution state. */
  onObserverError?(error: unknown): void;
}

/** Trusted built-in module, not a sandbox for third-party JavaScript. */
export interface BuiltInModule {
  readonly id: string;
  setup(context: BuiltInModuleContext): void;
}

export interface BuiltInModuleContext {
  submit(request: import("./conversation-images.js").ConversationMessageInput): Execution;
  subscribe(listener: (event: RuntimeEvent) => void): () => void;
  beforeExecution(hook: NonNullable<ExecutionHook["beforeExecution"]>): void;
}

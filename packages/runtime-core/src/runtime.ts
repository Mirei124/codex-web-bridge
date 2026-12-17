import { fixedConversationDirectoryMessage } from "./conversation-start.js";
import type {
  Agent,
  BuiltInModule,
  Conversation,
  EngineAdapter,
  EngineExecution,
  Execution,
  ExecutionHook,
  RuntimeEvent,
  RuntimeOptions,
} from "./contracts.js";
import { BeforeStartCancellation, BeforeStartConfigurationConflict, EngineFailure } from "./contracts.js";

interface Entry {
  value: Execution;
  handle?: EngineExecution;
  cancelRequested: boolean;
  cancellation?: Promise<void>;
  ready?: Promise<void>;
}

/** Single-process scheduler. Persistence and engine recovery are supplied by the service layer. */
export class Runtime {
  private readonly engines = new Map<string, EngineAdapter>();
  private readonly agents = new Map<string, Agent>();
  private readonly conversations = new Map<string, Conversation>();
  private readonly executions = new Map<string, Entry>();
  private readonly owners = new Map<string, Entry>();
  private readonly hooks = new Map<string, ExecutionHook>();
  private readonly modules = new Set<string>();
  private readonly listeners = new Set<(event: RuntimeEvent) => void>();

  constructor(private readonly options: RuntimeOptions) {}

  registerEngine(adapter: EngineAdapter): void {
    if (this.engines.has(adapter.id)) throw new Error(`Engine already registered: ${adapter.id}`);
    this.engines.set(adapter.id, adapter);
  }

  registerHook(hook: ExecutionHook): void {
    if (this.hooks.has(hook.id)) throw new Error(`Hook already registered: ${hook.id}`);
    this.hooks.set(hook.id, hook);
  }

  registerModule(module: BuiltInModule): void {
    if (this.modules.has(module.id)) throw new Error(`Module already registered: ${module.id}`);
    this.modules.add(module.id);
    const cleanup: Array<() => void> = [];
    let sequence = 0;
    let initialized = false;
    try {
      module.setup(
        Object.freeze({
          submit: (request: { id: string; conversationId: string; input: string }) => {
            if (!initialized) throw new Error("Module cannot submit during registration");
            return this.submit(request);
          },
          subscribe: (listener: (event: RuntimeEvent) => void) => {
            const unsubscribe = this.subscribe(listener);
            cleanup.push(unsubscribe);
            return unsubscribe;
          },
          beforeExecution: (hook: NonNullable<ExecutionHook["beforeExecution"]>) => {
            const id = `module:${module.id}:${sequence++}`;
            this.registerHook({ id, beforeExecution: hook });
            cleanup.push(() => {
              this.hooks.delete(id);
            });
          },
        }),
      );
      initialized = true;
    } catch (error) {
      for (const dispose of cleanup.reverse()) dispose();
      this.modules.delete(module.id);
      throw error;
    }
  }

  subscribe(listener: (event: RuntimeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  createAgent(agent: Agent): Agent {
    if (!this.engines.has(agent.engine)) throw new Error(`Unknown engine: ${agent.engine}`);
    if (this.agents.has(agent.id)) throw new Error(`Agent already exists: ${agent.id}`);
    const value = Object.freeze({ ...agent });
    this.agents.set(value.id, value);
    return value;
  }

  updateAgentProfile(agent: Agent): void {
    const existing = this.agents.get(agent.id);
    if (!existing) throw new Error("Unknown Agent");
    this.agents.set(
      agent.id,
      Object.freeze({ ...existing, name: agent.name, avatar: agent.avatar, profileRevision: agent.profileRevision }),
    );
  }

  setAgentPaused(agentId: string, paused: boolean): void {
    const agent = this.agents.get(agentId);
    if (!agent) throw new Error("Unknown Agent");
    this.agents.set(agentId, Object.freeze({ ...agent, manuallyPaused: paused }));
    if (!paused) this.pump(agentId);
  }

  heldByManualPause(id: string): boolean {
    const { value } = this.requireEntry(id);
    return value.status === "queued" && this.agents.get(value.agentId)?.manuallyPaused === true;
  }

  createConversation(conversation: Conversation): Conversation {
    if (!this.agents.has(conversation.agentId)) throw new Error(`Unknown Agent: ${conversation.agentId}`);
    if (this.conversations.has(conversation.id)) throw new Error(`Conversation already exists: ${conversation.id}`);
    const value = Object.freeze({
      ...conversation,
      ...(conversation.promptSnapshot ? { promptSnapshot: Object.freeze({ ...conversation.promptSnapshot }) } : {}),
    });
    this.conversations.set(value.id, value);
    return value;
  }

  updateConversationExecutionPreferences(
    conversationId: string,
    executionPreferences: import("./execution-preferences.js").ConversationExecutionPreferences,
  ): void {
    const conversation = this.requireConversation(conversationId);
    this.conversations.set(
      conversationId,
      Object.freeze({ ...conversation, executionPreferences: Object.freeze({ ...executionPreferences }) }),
    );
  }

  updateConversationTitleGeneration(
    conversationId: string,
    titleGeneration: import("./contracts.js").ConversationTitleGeneration,
  ): void {
    const conversation = this.requireConversation(conversationId);
    this.conversations.set(conversationId, Object.freeze({ ...conversation, titleGeneration }));
  }
  updateConversationTitle(
    conversationId: string,
    title: string,
    titleRevision: number,
    titleSource: "provisional" | "automatic" | "manual",
  ): Conversation {
    const conversation = this.requireConversation(conversationId);
    const value = Object.freeze({ ...conversation, title, titleRevision, titleSource });
    this.conversations.set(conversationId, value);
    return value;
  }

  updateConversationProject(
    conversationId: string,
    projectId: string | undefined,
    projectRevision: number,
  ): Conversation {
    const conversation = this.requireConversation(conversationId);
    const { projectId: _previousProject, ...rest } = conversation;
    const value = Object.freeze({ ...rest, ...(projectId ? { projectId } : {}), projectRevision });
    this.conversations.set(conversationId, value);
    return value;
  }
  changeDirectory(_conversationId: string, _cwd: string): never {
    throw new Error(fixedConversationDirectoryMessage);
  }

  submit(request: import("./conversation-images.js").ConversationMessageInput): Execution {
    const conversation = this.requireConversation(request.conversationId);
    if (this.executions.has(request.id)) throw new Error(`Execution already exists: ${request.id}`);
    const entry: Entry = {
      value: Object.freeze({
        ...request,
        ...(request.knowledgeReferences
          ? { knowledgeReferences: Object.freeze([...request.knowledgeReferences]) }
          : {}),
        agentId: conversation.agentId,
        status: "queued",
        attempts: 0,
      }),
      cancelRequested: false,
    };
    this.executions.set(request.id, entry);
    this.emit({ type: "execution.updated", conversationId: conversation.id, execution: entry.value });
    this.pump(conversation.agentId);
    return entry.value;
  }

  /** Explicit recovery for a proven never-started entry; never resets a model retry budget. */
  resumeUnstarted(id: string): Execution {
    const entry = this.requireEntry(id);
    if (entry.value.attempts !== 0 || !this.terminal(entry) || this.owners.get(entry.value.agentId) === entry)
      throw new Error("Execution is not a settled never-started entry");
    const { conversationId, input, images, knowledgeReferences } = entry.value;
    const request = {
      id,
      conversationId,
      input,
      ...(images?.length ? { images } : {}),
      ...(knowledgeReferences?.length ? { knowledgeReferences } : {}),
    };
    this.executions.delete(id);
    return this.submit(request);
  }

  restoreUnstartedExecution(execution: Execution): void {
    if (
      !["configuration-blocked", "queued"].includes(execution.status) ||
      execution.attempts !== 0 ||
      this.executions.has(execution.id)
    )
      throw new Error("Invalid unstarted execution recovery");
    this.requireConversation(execution.conversationId);
    this.executions.set(execution.id, { value: Object.freeze({ ...execution }), cancelRequested: false });
  }

  heldByConfiguration(id: string): boolean {
    const target = this.requireEntry(id).value;
    if (target.status !== "queued") return false;
    for (const { value } of this.executions.values()) {
      if (value.id === id) break;
      if (value.conversationId === target.conversationId && value.status === "configuration-blocked") return true;
    }
    return false;
  }

  continueConfigurationConflict(id: string): void {
    const entry = this.requireEntry(id);
    if (entry.value.status !== "configuration-blocked") throw new Error("Execution is not waiting for configuration");
    this.update(entry, { status: "queued", error: undefined, configurationConflict: undefined });
    this.pump(entry.value.agentId);
  }

  getExecution(id: string): Execution {
    return this.requireEntry(id).value;
  }

  async cancel(id: string): Promise<void> {
    const entry = this.requireEntry(id);
    if (this.terminal(entry)) return;
    if (entry.cancellation) return entry.cancellation;
    entry.cancelRequested = true;
    if (!this.owners.has(entry.value.agentId) || this.owners.get(entry.value.agentId) !== entry) {
      this.finish(entry, { status: "cancelled" });
      return;
    }
    entry.cancellation = this.cancelOwned(entry);
    return entry.cancellation;
  }

  private async cancelOwned(entry: Entry): Promise<void> {
    try {
      await entry.ready;
      if (this.terminal(entry)) return;
      if (entry.handle) await entry.handle.cancel();
      if (!this.terminal(entry)) this.finish(entry, { status: "cancelled" });
    } catch (error) {
      entry.cancelRequested = false;
      throw error;
    } finally {
      entry.cancellation = undefined;
    }
  }

  private pump(agentId: string): void {
    if (this.owners.has(agentId) || this.agents.get(agentId)?.manuallyPaused) return;
    const blocked = new Set<string>();
    const entry = [...this.executions.values()].find(({ value }) => {
      if (value.agentId !== agentId) return false;
      if (value.status === "configuration-blocked") blocked.add(value.conversationId);
      return value.status === "queued" && !blocked.has(value.conversationId);
    });
    if (!entry) return;
    this.owners.set(agentId, entry);
    // Defer preparation so reentrant event listeners cannot race readiness assignment.
    entry.ready = Promise.resolve().then(() => this.prepare(entry));
  }

  private async prepare(entry: Entry): Promise<void> {
    try {
      if (this.releasePausedPreparation(entry)) return;
      const conversation = this.requireConversation(entry.value.conversationId);
      await this.options.authorize(entry.value, conversation);
      for (const hook of this.hooks.values()) await hook.beforeExecution?.(entry.value);
      if (entry.cancelRequested || this.releasePausedPreparation(entry)) return;
      this.start(entry);
    } catch (error) {
      if (!(error instanceof BeforeStartCancellation) && this.releasePausedPreparation(entry)) return;
      this.finish(entry, {
        status:
          error instanceof BeforeStartCancellation
            ? "cancelled"
            : error instanceof BeforeStartConfigurationConflict && entry.value.attempts === 0
              ? "configuration-blocked"
              : "failed",
        error: this.message(error),
      });
    }
  }

  private releasePausedPreparation(entry: Entry): boolean {
    if (entry.cancelRequested || !this.heldByManualPause(entry.value.id)) return false;
    this.owners.delete(entry.value.agentId);
    return true;
  }

  private start(entry: Entry): void {
    const agent = this.agents.get(entry.value.agentId)!;
    const engine = this.engines.get(agent.engine)!;
    this.update(entry, { status: "running", attempts: entry.value.attempts + 1, error: undefined });
    const attempt = entry.value.attempts;
    try {
      const handle = engine.start({
        execution: entry.value,
        conversation: this.requireConversation(entry.value.conversationId),
        emitOutput: (text) => {
          if (!this.terminal(entry) && entry.value.attempts === attempt && entry.value.status === "running")
            this.emit({
              type: "execution.output",
              conversationId: entry.value.conversationId,
              executionId: entry.value.id,
              text,
            });
        },
      });
      entry.handle = handle;
      void handle.completion.then(
        (result) => {
          if (!this.terminal(entry))
            this.finish(entry, { status: result.cancelled ? "cancelled" : "completed", output: result.output });
        },
        (error) => this.failed(entry, error),
      );
    } catch (error) {
      this.failed(entry, error);
    }
  }

  private failed(entry: Entry, error: unknown): void {
    if (this.terminal(entry)) return;
    if (error instanceof BeforeStartConfigurationConflict && entry.value.attempts === 1) {
      this.finish(entry, {
        status: "configuration-blocked",
        attempts: 0,
        error: error.message,
        configurationConflict: error.reason,
      });
      return;
    }
    if (!entry.cancelRequested && error instanceof EngineFailure && error.safeToRetry && entry.value.attempts <= 3) {
      this.update(entry, { status: "retrying", error: error.message });
      entry.handle = undefined;
      entry.ready = Promise.resolve().then(() => this.prepare(entry));
    } else {
      this.finish(entry, { status: "failed", error: this.message(error) });
    }
  }

  private finish(entry: Entry, patch: Partial<Execution>): void {
    this.update(entry, patch);
    if (this.owners.get(entry.value.agentId) === entry) this.owners.delete(entry.value.agentId);
    this.pump(entry.value.agentId);
  }

  private update(entry: Entry, patch: Partial<Execution>): void {
    entry.value = Object.freeze({ ...entry.value, ...patch });
    this.emit({ type: "execution.updated", conversationId: entry.value.conversationId, execution: entry.value });
  }

  private emit(event: RuntimeEvent): void {
    Object.freeze(event);
    for (const listener of [this.options.onEvent, ...this.listeners]) {
      try {
        listener?.(event);
      } catch (error) {
        try {
          this.options.onObserverError?.(error);
        } catch {
          /* Observer diagnostics cannot alter execution state. */
        }
      }
    }
  }

  private terminal(entry: Entry): boolean {
    return ["completed", "failed", "cancelled"].includes(entry.value.status);
  }
  private requireConversation(id: string): Conversation {
    const value = this.conversations.get(id);
    if (!value) throw new Error(`Unknown conversation: ${id}`);
    return value;
  }
  private requireEntry(id: string): Entry {
    const entry = this.executions.get(id);
    if (!entry) throw new Error(`Unknown execution: ${id}`);
    return entry;
  }
  private message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}

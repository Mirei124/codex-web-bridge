import { NativeAttachments } from "./native-sessions/attachments.js";
import { GroupAttachmentAccessService, groupAttachmentDenied } from "./groups/attachment-access.js";
import { streamWorkspaceAttachment, type AttachmentFrame } from "./groups/attachment-files.js";
import { validKnowledgeReferences, type ConversationMessageInput } from "@cwb/runtime-core";
import { ConversationImages } from "./conversation-images/service.js";
import { isConversationProjectInput, type ConversationProjectInput } from "@cwb/runtime-core";
import { browserReturnInstruction } from "@cwb/runtime-core";
import { fixedConversationDirectoryMessage } from "@cwb/runtime-core";
import { startDurable } from "./execution-runner.js";
import { effectiveConfiguration, persistResolvedExecutionEffort } from "./execution-preferences/effective.js";
import { ConversationStarts } from "./conversation-start.js";
import { NativeSessionManagement } from "./native-sessions/management.js";
import { NativeSessionTransport } from "./native-sessions/transport.js";
import { NativeCommands } from "./native-sessions/commands.js";
import { NativeSessionPreferences } from "./native-sessions/preferences.js";
import { NativeExecutionControl } from "./native-sessions/control.js";
import { NativeSessionExecutionService } from "./native-sessions/execution.js";
import { NativeSessionCacheService } from "./native-sessions/cache.js";
import { NativeHistoryService } from "./native-sessions/history.js";
import { NativeSessionService } from "./native-sessions/service.js";
import { ConversationExecutionPreferencesService } from "./execution-preferences/service.js";
import { ConversationTitles } from "./conversation-titles.js";
import { nativeTitleEngine, type TitleEngineFactory } from "./title-engine.js";
import { WorkbenchSettings } from "./workbench-preferences.js";
import { RuntimeShutdownError } from "./service-errors.js";
import { RemoteHostService } from "./remotes/service.js";
import {
  EngineFailure,
  NativeActionRejected,
  EngineOutcomeUnknown,
  Runtime,
  type Agent,
  type GroupDelivery,
  type GroupWorkerBinding,
  type GroupWorkerDelivery,
  type AgentDocumentField,
  type Conversation,
  type EngineStartRequest,
  type Execution,
  type RuntimeEventEnvelope,
  type StoredExecution,
  type StoredSteering,
  type NativeAdapter,
  type NativeRequestTarget,
  type NativeToolCompletion,
  type NativeApprovalDecision as ApprovalDecision,
  type BrowserHostPort,
  type BrowserContinuation,
  type EngineProgram,
  validAgentSetupInput,
  BeforeStartCancellation,
} from "@cwb/runtime-core";
import { randomUUID } from "node:crypto";
import { AgentFiles, AgentFileConflict } from "./agent-files.js";
import { AgentMemory } from "./agent-memory.js";
import { AgentDocumentService } from "./agent-document-service.js";
import { RuntimeStorage, tracePrefix } from "@cwb/storage/runtime";
import { LocalCodexAdapter, type LocalCodexOptions } from "@cwb/codex-runtime";
import { LocalClaudeAdapter, type LocalClaudeOptions, type ClaudePendingRequest } from "@cwb/claude-runtime";

import { RuntimeServiceError } from "./service-errors.js";
import { KnowledgeTools } from "./knowledge/tools.js";
import { KnowledgeService } from "./knowledge-service.js";
import { resolve, join } from "node:path";
import { EngineConfigurationService } from "./engine-configuration/service.js";
import { EngineDiagnosticService } from "./engine-configuration/diagnostics.js";
import { EngineConfigurationError, type EngineConfiguration } from "./engine-configuration/types.js";
import {
  agentNativeHome,
  ownedEnvironment,
  sanitizedEngineEnvironment,
  prepareOwnedHome,
  redact,
  SecretOutput,
  configurationSecrets,
} from "./engine-configuration/launch.js";
import { readMarkdown } from "./markdown-files.js";
import { CronManagement } from "./cron/tools.js";
import { CronProposals } from "./cron/proposals.js";
import type { CronService } from "./cron/service.js";
import { deferCronOnShutdown, registerRuntimeCron } from "./cron/register.js";
import { ResourceService } from "./resources/service.js";
import { GroupWorkerService } from "./groups/worker.js";
import { BrowserTools } from "./browser/tools.js";
import { WorkspaceService } from "./workspaces/service.js";
import { ProjectService } from "./projects/service.js";
import { GroupTools } from "./groups/tools.js";
import { GroupService } from "./groups/service.js";
import { groupConversations } from "./groups/conversations.js";
import { BrowserService } from "./browser/service.js";
import { normalizeTrace, traceMaterial } from "./traces.js";
import { TraceContextArchive, traceContextDisplay } from "./trace-context-archive.js";
import {
  isNativeTraceObservation,
  isNativeTraceContext,
  traceIdentityText,
  type NativeTraceContext,
  type NativeTraceObservation,
  type TracePage,
  type TraceQuery,
} from "@cwb/runtime-core";
export { RuntimeServiceError };
export interface RuntimeServiceOptions {
  store: RuntimeStorage;
  titleFactory?: TitleEngineFactory;
  titleTimeoutMs?: number;
  executable?: string;
  claudeExecutable?: string;
  explicitPrograms?: readonly EngineProgram[];
  agentDataDirectory: string;
  knowledgeDirectory?: string;
  engineConfigurationDirectory?: string;
  codexHomeDirectory?: string;
  claudeHomeDirectory?: string;
  resourceDirectory?: string;
  remoteDirectory?: string;
  instanceId?: string;
  groupCoordinator?: boolean;
  adapterFactory?: (callbacks: LocalCodexOptions) => NativeAdapter;
  browserHost?: BrowserHostPort;
}

/** Service composition owns durable state. Core observer callbacks never perform persistence. */
export class RuntimeService {
  private readonly preferences: WorkbenchSettings;
  private readonly titles: ConversationTitles;
  readonly instanceId: string;
  readonly connectionRole: "primary" | "worker";
  readonly store: RuntimeStorage;
  readonly knowledge: KnowledgeService;
  readonly knowledgeTools: KnowledgeTools;
  readonly projects: ProjectService;
  readonly nativeSessions: NativeSessionService;
  readonly nativeHistory: NativeHistoryService;
  readonly nativeSessionCache: NativeSessionCacheService;
  readonly nativeCodex: NativeSessionExecutionService;
  readonly nativeClaude: NativeSessionExecutionService;
  readonly nativeExecution: NativeExecutionControl;
  readonly nativePreferences: NativeSessionPreferences;
  readonly nativeCommands: NativeCommands;
  readonly nativeTransport: NativeSessionTransport;
  readonly nativeManagement: NativeSessionManagement;
  readonly nativeAttachments: NativeAttachments;
  readonly workspaces: WorkspaceService;
  readonly conversationImages: ConversationImages;
  readonly cron: CronService;
  readonly cronProposals: CronProposals;
  readonly cronManagement: CronManagement;
  readonly groups: GroupService;
  readonly groupWorkers: GroupWorkerService;
  readonly groupTools: GroupTools;
  readonly browserTools: BrowserTools;
  readonly engineConfigurations: EngineConfigurationService;
  readonly engineDiagnostics: EngineDiagnosticService;
  readonly resources: ResourceService;
  readonly remotes: RemoteHostService;
  readonly browsers: BrowserService;
  private readonly codexHomeDirectory: string;
  private readonly claudeHomeDirectory: string;
  private readonly runtime: Runtime;
  private readonly conversationStarts: ConversationStarts;
  readonly executionPreferences: ConversationExecutionPreferencesService;
  private readonly files: AgentFiles;
  private readonly memory: AgentMemory;
  private readonly documents: AgentDocumentService;
  private readonly adapters = new Map<string, NativeAdapter>();
  private readonly available = new Set<string>();
  private readonly listeners = new Set<(event: RuntimeEventEnvelope) => void>();
  private readonly liveIds = new Set<string>();
  private browserTimer?: ReturnType<typeof setTimeout>;
  private readonly traceArchive: TraceContextArchive;
  private readonly nativeCompletions = new Map<
    string,
    { completion: Promise<unknown>; attempt: number; settled: boolean; coreTerminal: boolean }
  >();
  private fault?: unknown;
  private closing = false;
  private remoteDetachAllowed = false;

  constructor(options: RuntimeServiceOptions) {
    this.instanceId = options.instanceId ?? randomUUID();
    this.connectionRole = options.groupCoordinator === false ? "worker" : "primary";
    this.store = options.store;
    this.traceArchive = new TraceContextArchive(
      this.store,
      () => this.codexHomeDirectory,
      () => [...this.engineConfigurations.store.secretValues(), ...this.resources.secrets()],
      (id) => this.toolSecrets(id),
    );
    this.preferences = new WorkbenchSettings(
      this.store,
      resolve(options.agentDataDirectory, ".."),
      (id) => this.store.agents().find((agent) => agent.id === id),
      (engine) => this.available.has(engine),
    );
    this.remotes = new RemoteHostService(options.remoteDirectory ?? resolve(options.agentDataDirectory, "../remotes"), {
      saveNativeDirectory: (...args) => this.store.nativeSessions.saveRemoteNativeDirectory(...args),
    });
    this.store.initializeOwnedEngineConfiguration();
    this.claudeHomeDirectory = options.claudeHomeDirectory ?? resolve(options.agentDataDirectory, "../claude-homes");
    this.codexHomeDirectory = options.codexHomeDirectory ?? resolve(options.agentDataDirectory, "../codex-homes");
    this.engineConfigurations = new EngineConfigurationService(
      options.engineConfigurationDirectory ?? resolve(options.agentDataDirectory, "../engine-configuration"),
      () => process.env,
      Date.now,
      (id) => {
        this.assertWritable();
        if (
          this.store.configurationBound(id) ||
          [...this.retainedConfigurationVersions()].some((reference) => reference.startsWith(id + ":"))
        )
          throw new EngineConfigurationError("配置仍被 Agent 或未完成执行引用，不能删除。", 409);
      },
      () => this.retainedConfigurationVersions(),
      (known) => this.traceArchive.preserve(known),
    );
    const programs = (this.engineDiagnostics = new EngineDiagnosticService(
      this.store,
      this.engineConfigurations,
      { codex: options.executable, claude: options.claudeExecutable },
      options.explicitPrograms ?? [],
      (engine, path) => (path ? this.available.add(engine) : this.available.delete(engine)),
      () => this.assertWritable(),
      undefined,
      undefined,
      () => this.pruneConfigurations(),
    ));
    this.resources = new ResourceService(
      options.resourceDirectory ?? resolve(options.agentDataDirectory, "../resources"),
      this.store,
      () => this.assertWritable(),
      (operation) => this.write(operation),
    );
    this.knowledge = new KnowledgeService({
      directory: options.knowledgeDirectory ?? resolve(options.agentDataDirectory, "../knowledge"),
      store: this.store,
      assertWritable: () => this.assertWritable(),
      write: (operation) => this.write(operation),
    });
    this.projects = new ProjectService({
      store: this.store,
      assertWritable: () => this.assertWritable(),
      commit: (operation) => this.commit(operation),
    });
    this.nativeSessions = new NativeSessionService({
      ledger: this.store.nativeSessions,
      deviceId: this.store.groups.identity(),
      instanceId: this.instanceId,
      project: (id) => this.projects.read(id),
      beforeRemove: ({ id, engine }) => {
        const driver = engine === "codex" ? this.nativeCodex : this.nativeClaude;
        if (driver.holds(id) || this.nativeExecution.hasExclusive(id))
          throw new RuntimeServiceError("原生会话仍有本机回合，请先停止或等待本轮结束。", 409);
      },
      beforeMove: ({ id }) => {
        if (this.nativeExecution.hasManagement(id))
          throw new RuntimeServiceError("原生会话正在变更，请先核对管理结果。", 409);
      },
      onRemove: (id, association, queued) => {
        for (const requestId of queued) this.nativeAttachments.release(requestId);
        this.nativeSessionCache.releaseAssociation(id);
        this.nativeHistory.releaseSkills(id);
        this.nativeCommands.release(id);
        this.nativeTransport.releaseAssociation(id);
        if (association) this.nativeExecution.releaseAssociation(association);
      },
      assertWritable: () => this.assertWritable(),
      write: (operation) => this.write(operation),
    });
    this.nativeHistory = new NativeHistoryService({
      instanceId: this.instanceId,
      links: this.nativeSessions,
      cwd: resolve(options.agentDataDirectory, ".."),
      managedRoots: [this.codexHomeDirectory, this.claudeHomeDirectory],
      executable: (engine) => programs.executable(engine),
      managedNativeIds: (engine) => new Set(this.store.managedNativeSessionIds(engine)),
    });
    this.nativeSessionCache = new NativeSessionCacheService({
      links: this.nativeSessions,
      history: this.nativeHistory,
      ledger: this.store.nativeSessions,
      write: (operation) => this.write(operation),
    });
    const nativeExecution = NativeSessionExecutionService.forRuntime({
      links: this.nativeSessions,
      history: this.nativeHistory,
      cache: this.nativeSessionCache,
      preferences: () => this.nativePreferences,
      instanceId: this.instanceId,
      project: (id: string) => this.projects.read(id),
      assertWritable: () => this.assertWritable(),
    });
    this.nativeCodex = nativeExecution.codex;
    this.nativeClaude = nativeExecution.claude;
    this.nativeAttachments = new NativeAttachments(
      resolve(options.agentDataDirectory, "../native-attachments"),
      (requestId) => this.store.nativeSessions.executionRequest(requestId)?.state,
      () => this.assertWritable(),
    );
    this.nativeExecution = new NativeExecutionControl({
      attachments: this.nativeAttachments,
      drivers: nativeExecution,
      links: this.nativeSessions,
      cache: this.nativeSessionCache,
      history: this.nativeHistory,
      ledger: this.store.nativeSessions,
      write: (operation) => this.write(operation),
      assertWritable: () => this.assertWritable(),
    });
    this.nativePreferences = new NativeSessionPreferences({
      links: this.nativeSessions,
      history: this.nativeHistory,
      control: this.nativeExecution,
      ledger: this.store.nativeSessions,
      write: (operation) => this.write(operation),
      assertWritable: () => this.assertWritable(),
    });
    this.nativeCommands = new NativeCommands({
      links: this.nativeSessions,
      control: this.nativeExecution,
      preferences: this.nativePreferences,
      history: this.nativeHistory,
      ledger: this.store.nativeSessions,
      write: (operation) => this.write(operation),
    });
    this.nativeManagement = new NativeSessionManagement(this, (work) => this.write(work));
    this.nativeTransport = new NativeSessionTransport(this);
    this.workspaces = new WorkspaceService(
      () => this.conversationProjection(),
      (id, after, limit) => this.store.workspaceToolEvents(id, after, limit),
    );
    this.knowledgeTools = new KnowledgeTools({
      canRemember: (conversation, execution) => this.memory.canRemember(conversation, execution),
      canRememberProactively: (conversation, execution) => this.memory.canRememberProactively(conversation, execution),
      remember: (conversation, execution, args) => this.memory.remember(conversation, execution, args),
      store: this.store,
      knowledge: this.knowledge,
      cron: (execution, name, input) => {
        this.assertWritable();
        return this.cronManagement.call(execution, name, input);
      },
      assertReadable: () => this.assertHealthy(),
      active: (id, attempt) => this.liveAttempt(id, attempt),
      commit: (operation) => this.commit(operation),
      safe: (id, value) => this.redactValue(id, value),
    });
    this.conversationImages = new ConversationImages(this.store, this.workspaces, () => this.assertWritable());
    const groupAttachments = new GroupAttachmentAccessService({
      store: this.store,
      knowledge: (key) => {
        const head = this.store.knowledgeHistory.byKey(key);
        if (!head || head.deleted) throw groupAttachmentDenied();
        const document = this.knowledge.read(head.last.id);
        if (document.historyKey !== key) throw groupAttachmentDenied();
        return document.text;
      },
      workspace: (groupId, reference) => this.groupAttachmentFrames(groupId, reference),
      localWorkspace: (groupId, reference) => {
        const { member, binding } = this.groups.pathMember(groupId, reference.memberId, reference.conversationId);
        if (member.remote) return;
        return this.workspaces.directGroupPath(
          reference.sourceConversationId ?? binding.conversationId,
          reference.scopeId,
          reference,
          reference.sourceConversationId ? undefined : binding,
        );
      },
    });
    this.groupTools = new GroupTools({
      store: this.store,
      directory: resolve(options.agentDataDirectory, "../group-tools"),
      attachments: groupAttachments,
      workerLocalPath: (groupId, coordinatorId, descriptor) =>
        this.groupWorkers.directAttachmentPath(groupId, coordinatorId, descriptor),
      assertWritable: () => this.assertWritable(),
      write: (operation) => this.write(operation),
    });
    this.files = new AgentFiles(options.agentDataDirectory);
    this.documents = new AgentDocumentService(this.store, this.files, {
      assertWritable: () => this.assertWritable(),
      write: (operation) => this.write(operation),
      fault: (error) => {
        this.fault = error;
      },
    });
    this.memory = new AgentMemory(this.store, this.files, this.documents);
    this.documents.recover();
    this.store.recover();
    this.runtime = new Runtime({
      onEvent: (event) => {
        if (
          event.type === "execution.updated" &&
          ["completed", "failed", "cancelled", "configuration-blocked"].includes(event.execution.status)
        ) {
          const record = this.nativeCompletions.get(event.execution.id);
          if (
            record &&
            (record.attempt === event.execution.attempts || event.execution.status === "configuration-blocked")
          ) {
            record.coreTerminal = true;
            if (record.settled) this.nativeCompletions.delete(event.execution.id);
          }
        }
      },
      authorize: (execution) => {
        this.assertHealthy();
        const continuation = this.store.browsers.forExecution(execution.id);
        if (
          continuation &&
          this.browsers.isSuppressed(continuation) &&
          this.suppressBrowserContinuation(continuation, false)
        ) {
          throw new BeforeStartCancellation("原任务已取消，不再执行浏览器继续消息。");
        }
        if (continuation && (this.closing || !this.browsers.acceptsContinuations)) {
          this.commit(() =>
            this.store.browsers.atomic(() => {
              this.store.browsers.saveContinuation({
                ...continuation,
                shutdownDeferred: this.closing,
                state: this.closing ? continuation.state : "await-review",
              });
              return this.store.saveExecution({
                ...this.store.execution(execution.id)!,
                status: this.closing ? "cancelled" : "paused",
              });
            }),
          );
          throw new BeforeStartCancellation("服务退出，保留未开始的继续消息。");
        }
        if (this.store.hasUnknown(execution.agentId)) {
          const current = this.store.execution(execution.id)!;
          this.commit(() =>
            this.store.saveExecution({
              ...current,
              status: "paused",
              error: "Agent has an unresolved previous execution",
            }),
          );
          throw new RuntimeServiceError("Agent requires native state review");
        }
      },
    });
    const callbacks: LocalCodexOptions = {
      get executable() {
        return programs.executable("codex") ?? "";
      },
      prepareLaunch: (request) => {
        const profile = this.executionConfiguration(request.execution.id),
          home = agentNativeHome(this.codexHomeDirectory, request.execution.agentId);
        if (profile.engine !== "codex") throw new EngineConfigurationError("执行引擎与配置不匹配。", 409);
        prepareOwnedHome(home, profile);
        return {
          environment: ownedEnvironment(home, profile, [
            ...this.engineConfigurations.store.secretValues(),
            ...this.resources.secrets(),
          ]),
          ...this.nativeResources(request),
          ...(profile.authentication.kind === "chatgpt" ? { chatgptAuth: profile.authentication } : {}),
          model: profile.model,
          reasoningEffort:
            this.store.execution(request.execution.id)?.resolvedReasoningEffort ?? profile.reasoningEffort,
        };
      },
      onAuthenticationRequired: (id) => {
        const profile = this.executionConfiguration(id);
        if (profile.authentication.kind === "chatgpt")
          this.write(() => this.engineConfigurations.store.invalidate(profile.id, profile.revision));
      },
      onReasoningEffortResolved: async (id, effort) =>
        persistResolvedExecutionEffort(this.store, (work) => this.commit(work), id, effort),
      prepareInspection: (conversationId, nativeTurnId) => {
        const execution = this.store
          .executions()
          .find((value) => value.conversationId === conversationId && value.nativeTurnId === nativeTurnId);
        if (!execution?.configuration)
          throw new EngineConfigurationError("缺少应用配置版本，不能核对旧版原生会话。", 409);
        const profile = this.executionConfiguration(execution.id),
          home = agentNativeHome(this.codexHomeDirectory, execution.agentId, false);
        if (profile.engine !== "codex") throw new EngineConfigurationError("核对引擎不匹配。", 409);
        readMarkdown(join(home, "config.toml"));
        return {
          environment: ownedEnvironment(home, profile, this.engineConfigurations.store.secretValues()),
          model: profile.model,
          reasoningEffort: profile.reasoningEffort,
        };
      },
      prepareImages: (request) => this.conversationImages.prepare(request),
      beforeTurn: (id) => {
        this.assertHealthy();
        const execution = this.store.execution(id)!;
        if (this.store.hasUnknown(execution.agentId)) throw new RuntimeServiceError("Agent requires review");
      },
      sessions: {
        load: async (id) => this.store.nativeThreadId(id),
        save: async (id, nativeId) => this.write(() => this.store.bindNativeThread(id, nativeId)),
      },
      onToolCompleted: (completion) => this.toolCompleted(completion),
      onTrace: (observation) => this.traceObserved(observation),
      onTraceContext: (observation) => this.traceContextObserved(observation),
      onTurnStarted: async (id, _nativeThreadId, nativeTurnId) => {
        this.commit(() => this.store.bindNativeTurn(id, nativeTurnId));
        try {
          const execution = this.store.execution(id);
          const info = execution && this.store.traces.attempt(id, execution.attempts);
          if (info) this.store.traces.saveAttempt(id, execution!.attempts, { ...info, nativeStarted: true });
        } catch {
          // Optional trace metadata never changes native turn admission.
        }
      },
      onPendingRequest: async (request) =>
        this.commit(() =>
          this.store.savePending({
            ...request,
            engine: "codex",
            kind: request.method === "item/tool/requestUserInput" ? "input" : "approval",
            params: this.redactValue(request.executionId, request.params) as typeof request.params,
          }),
        ),
      onRequestResolved: async (id, requestId, target) =>
        this.commit(() => this.store.resolvePending(id, requestId, target)),
      onLifecycleError: (_id, error) => {
        this.fault = error;
      },
    };
    if (options.adapterFactory || process.platform !== "win32") {
      this.adapters.set("codex", options.adapterFactory?.(callbacks) ?? new LocalCodexAdapter(callbacks));
      if (options.adapterFactory || programs.executable("codex")) this.available.add("codex");
    }
    if (process.platform !== "win32") {
      const claude: LocalClaudeOptions = {
        executable: "",
        executableForStart: () => {
          const path = programs.executable("claude");
          if (!path) throw new EngineFailure("Claude executable is unavailable");
          return path;
        },
        sessions: callbacks.sessions,
        beforeTurn: callbacks.beforeTurn,
        prepareImages: callbacks.prepareImages,
        onTurnStarted: callbacks.onTurnStarted!,
        onRequestResolved: callbacks.onRequestResolved,
        onLifecycleError: callbacks.onLifecycleError,
        onToolCompleted: callbacks.onToolCompleted,
        onTrace: callbacks.onTrace,
        onTraceContext: callbacks.onTraceContext,
        prepareLaunch: (request) => {
          const profile = this.executionConfiguration(request.execution.id);
          if (profile.engine !== "claude") throw new EngineConfigurationError("执行引擎与配置不匹配。", 409);
          return {
            homeDirectory: agentNativeHome(this.claudeHomeDirectory, request.execution.agentId),
            environment: sanitizedEngineEnvironment([
              ...this.engineConfigurations.store.secretValues(),
              ...this.resources.secrets(),
            ]),
            ...this.nativeResources(request),
            model: profile.model,
            baseUrl: profile.baseUrl,
            authentication: profile.authentication,
          };
        },
        onPendingRequest: async (request) => this.persistClaudeRequest(request),
      };
      this.adapters.set("claude", new LocalClaudeAdapter(claude));
      if (programs.executable("claude")) this.available.add("claude");
    }
    for (const engine of ["codex", "claude"]) {
      if (!this.adapters.has(engine))
        this.adapters.set(engine, {
          id: engine,
          capabilities: {
            changeDirectoryInSession: false,
            insertAtToolBoundary: false,
            releaseExecutionWhileWaiting: false,
          },
          start: () => {
            throw new EngineFailure(`${engine} executable is unavailable`);
          },
          respondApproval: async () => {
            throw new EngineFailure(`${engine} executable is unavailable`);
          },
          respondUserInput: async () => {
            throw new EngineFailure(`${engine} executable is unavailable`);
          },
        });
      const adapter = this.adapters.get(engine)!;
      this.runtime.registerEngine({
        id: engine,
        capabilities: adapter.capabilities,
        start: (request) => this.startDurable(request, adapter),
      });
    }
    const agents = this.store.agents();
    const pausedAgents = new Set(agents.filter((agent) => agent.manuallyPaused).map((agent) => agent.id));
    for (const agent of agents) this.runtime.createAgent(agent);
    for (const conversation of this.store.conversations()) this.runtime.createConversation(conversation);
    const configurationBlocked = new Set<string>();
    for (const execution of this.store.executions()) {
      const status = execution.status;
      if (status === "configuration-blocked") configurationBlocked.add(execution.conversationId);
      if (
        status !== "configuration-blocked" &&
        !(
          status === "queued" &&
          (configurationBlocked.has(execution.conversationId) || pausedAgents.has(execution.agentId))
        )
      )
        continue;
      this.runtime.restoreUnstartedExecution({ ...execution, status });
      this.liveIds.add(execution.id);
    }
    this.conversationStarts = new ConversationStarts({
      instanceId: this.instanceId,
      store: this.store,
      available: this.available,
      projects: this.projects,
      runtime: this.runtime,
      liveIds: this.liveIds,
      assertWritable: () => this.assertWritable(),
      workbenchPreferences: () => this.workbenchPreferences(),
      agentConfiguration: (id) => this.agentConfiguration(id),
      agentDocuments: (id) => this.agentDocuments(id),
      projectConversation: (value) => this.projectConversation(value),
      write: (work) => this.write(work),
      commit: (work) => this.commit(work),
    });
    this.executionPreferences = new ConversationExecutionPreferencesService({
      storageFailure: (error) =>
        this.write(() => {
          throw error;
        }),
      store: this.store,
      assertWritable: () => this.assertWritable(),
      projectConversation: (value) => this.projectConversation(value),
      publish: (work) => this.commit(work),
      project: (id, value) => this.runtime.updateConversationExecutionPreferences(id, value),
    });
    this.titles = new ConversationTitles({
      store: this.store,
      timeoutMs: options.titleTimeoutMs,
      factory:
        options.titleFactory ??
        nativeTitleEngine({
          get codexExecutable() {
            return programs.executable("codex");
          },
          get claudeExecutable() {
            return programs.executable("claude");
          },
        }),
      publish: (conversation) => {
        this.commit(() => {
          const event = this.store.updateConversation(conversation);
          this.runtime.updateConversationTitleGeneration(conversation.id, conversation.titleGeneration!);
          if (conversation.title !== undefined)
            this.runtime.updateConversationTitle(
              conversation.id,
              conversation.title,
              conversation.titleRevision ?? 0,
              conversation.titleSource ?? "provisional",
            );
          return event;
        });
      },
      cleanupUnknown: (id) => {
        const current = this.store.execution(id);
        if (current)
          this.commit(() =>
            this.store.saveExecution({
              ...current,
              status: "unknown",
              error: "主回复已返回，但标题辅助进程的收尾尚未确认；请重试停止。",
            }),
          );
      },
    });
    this.titles.recover();
    this.cron = registerRuntimeCron({
      store: this.store,
      runtime: this.runtime,
      liveIds: this.liveIds,
      agentConfiguration: (id) => this.agentConfiguration(id),
      enqueue: (request, source) => this.enqueueConversationMessage(request, "cron", source),
      assertWritable: () => this.assertWritable(),
      commit: (operation) => this.commit(operation),
      write: (operation) => this.write(operation),
    });
    this.cronProposals = new CronProposals(this.store, this.cron, (operation) => this.commit(operation));
    this.cronManagement = new CronManagement(this.store, this.cron, this.cronProposals);
    this.groupWorkers = new GroupWorkerService({
      store: this.store,
      history: this.groupTools.history,
      attachments: this.groupTools.attachments,
      onCronBindingFrozen: (id) => this.cronProposals.invalidateConversation(id),
      workspaces: this.workspaces,
      steer: (input) => this.steer(input, "group"),
      write: (operation) => this.write(operation),
      assertWritable: () => this.assertWritable(),
      create: (binding) => this.createWorkerBinding(binding),
      admit: (binding, receipt, input) => this.admitWorkerDelivery(binding, receipt, input),
    });
    this.groups = new GroupService({
      store: this.store,
      enabled: options.groupCoordinator,
      attachments: groupAttachments,
      workspaces: this.workspaces,
      readKnowledge: (id) => this.knowledge.readSavedText(id),
      describeKnowledge: (id) => {
        const document = this.knowledge.read(id);
        if (!document.historyKey) throw new RuntimeServiceError("知识库文档身份不可用。", 409);
        return {
          documentKey: document.historyKey,
          title: document.title.slice(0, 200),
          summary: document.text.trim().slice(0, 240),
        };
      },
      remotes: this.remotes,
      fault: (error) => {
        this.fault = error;
      },
      assertWritable: () => this.assertWritable(),
      write: (operation) => this.write(operation),
      ...groupConversations({
        store: this.store,
        requireAgent: (id) => this.requireAgentForNewWork(id),
        prompt: (id) => this.agentDocuments(id).prompt,
        register: (conversation) => this.runtime.createConversation(conversation),
        emit: (event) => this.commit(() => event),
        write: (operation) => this.write(operation),
      }),
      admit: (delivery) => this.admitGroupDelivery(delivery),
      onCronBindingFrozen: (id) => this.cronProposals.invalidateConversation(id),
      steer: (input) => this.steer(input, "group"),
    });
    this.browsers = new BrowserService({
      store: this.store,
      instanceId: this.instanceId,
      host: options.browserHost,
      assertWritable: () => this.assertWritable(),
      write: (operation) => this.write(operation),
      activeOwner: (agentId, owner) => {
        const execution = this.store.execution(owner.executionId);
        return (
          !!execution &&
          this.liveIds.has(execution.id) &&
          execution.agentId === agentId &&
          execution.conversationId === owner.conversationId &&
          execution.attempts === owner.attempt &&
          execution.status === "running" &&
          this.runtime.getExecution(execution.id).status === "running"
        );
      },
      continuationReady: () => this.drainBrowserContinuations(),
      publishTakeover: (operation) => this.commit(operation),
      freezeHumanHandoff: (agentId, selected) => this.freezeHumanHandoff(agentId, selected),
      humanHandoffTarget: (agentId) => this.humanHandoffTarget(agentId),
      humanReady: () => this.drainHumanHandoffs(),
    });
    this.browserTools = new BrowserTools({
      store: this.store,
      safeReason: (id, reason) => this.redactValue(id, reason) as string,
      directory: resolve(options.agentDataDirectory, "../browser-tools"),
      browsers: this.browsers,
      assertWritable: () => this.assertWritable(),
      write: (operation) => this.write(operation),
      active: (id, attempt) => this.liveAttempt(id, attempt),
    });
    try {
      this.traceArchive.initialize(this.engineConfigurations.store.versions());
    } catch {
      // Keep the existing startup path when configuration cannot be read safely.
    }
    this.pruneConfigurations();
  }
  private liveAttempt(id: string, attempt: number) {
    return (
      this.liveIds.has(id) &&
      this.runtime.getExecution(id).status === "running" &&
      this.store.execution(id)?.attempts === attempt
    );
  }
  /** Trusted provider lifecycle; intentionally absent from public HTTP APIs. */
  attachBrowserProvider(host: BrowserHostPort): string {
    return this.browsers.attachProvider(host);
  }
  detachBrowserProvider(hostInstanceId: string): Promise<void> {
    return this.browsers.detachProvider(hostInstanceId, () => this.browserTools.drainProvider());
  }
  startBrowserContinuations(): void {
    if (this.browserTimer || this.closing || !this.browsers.continuationCoordinatorOpen) return;
    this.drainHumanHandoffs();
    this.drainBrowserContinuations();
    this.browserTimer = setTimeout(() => {
      this.browserTimer = undefined;
      try {
        this.startBrowserContinuations();
      } catch (error) {
        this.fault = error;
        this.browsers.seal();
      }
    }, 200);
    this.browserTimer.unref();
  }
  private suppressBrowserContinuation(intent: BrowserContinuation, cancelCore: boolean): boolean {
    const execution = this.store.execution(intent.executionId);
    if (execution?.status === "cancelled" && intent.state === "suppressed-cancelled") return true;
    const retryBoundary =
      execution?.status === "retrying" &&
      this.liveIds.has(execution.id) &&
      this.runtime.getExecution(execution.id).status === "retrying" &&
      this.runtime.getExecution(execution.id).attempts === execution.attempts;
    if (execution && (execution.attempts !== 0 || execution.nativeTurnId) && !retryBoundary) return false;
    let event: RuntimeEventEnvelope | undefined;
    this.write(() =>
      this.store.browsers.atomic(() => {
        this.store.browsers.saveContinuation({
          ...intent,
          state: "suppressed-cancelled",
          shutdownDeferred: false,
          error: undefined,
        });
        if (execution && execution.status !== "cancelled")
          event = this.store.saveExecution({
            ...execution,
            status: "cancelled",
            error: "原任务已取消，不再发送继续消息。",
          });
        if (intent.group) {
          const delivery = this.store.groups.delivery(intent.group.deliveryId);
          if (delivery && delivery.state !== "completed") {
            this.store.groups.save({
              ...delivery,
              state: "cancelled",
              error: "原任务已取消，不再发送浏览器继续消息。",
            });
            if (execution?.attempts === 0 && !execution.nativeTurnId)
              this.store.groups.refundUnstartedBrowserContinuation(delivery.id, execution.id);
          }
        }
      }),
    );
    if (
      cancelCore &&
      execution &&
      this.liveIds.has(execution.id) &&
      ["queued", "retrying"].includes(this.runtime.getExecution(execution.id).status)
    )
      void this.runtime.cancel(execution.id).catch((error) => {
        this.fault = error;
      });
    this.commit(() => event);
    return true;
  }
  private humanHandoffTarget(agentId: string, selected?: string) {
    const executions = this.store.executions().filter((e) => e.agentId === agentId);
    const running = executions.find((e) => e.status === "running" && this.liveIds.has(e.id));
    const execution = selected
      ? executions.filter(({ conversationId }) => conversationId === selected).at(-1)
      : (running ?? executions.at(-1));
    const conversation =
      selected || execution
        ? this.store.conversation(selected ?? execution!.conversationId)
        : this.store
            .conversations()
            .filter(
              (c) =>
                c.agentId === agentId &&
                !this.store.groups.conversation(c.id) &&
                !this.store.groups.workerConversation(c.id),
            )
            .at(-1);
    if (!conversation || conversation.agentId !== agentId || this.store.groups.workerConversation(conversation.id))
      return;
    const member = this.store.groups.conversation(conversation.id);
    const source = member && this.store.groups.deliveryForExecution(execution?.id ?? "");
    if (member && (!source || source.memberId !== member.id || this.store.groups.member(member.id)?.departedAt)) return;
    return {
      conversationId: conversation.id,
      label: member ? (this.store.groups.group(member.groupId)?.name ?? "原群") : (conversation.title ?? "会话"),
      sourceDeliveryId: source?.id,
    };
  }
  private freezeHumanHandoff(
    agentId: string,
    selected?: string,
  ): NonNullable<import("@cwb/runtime-core").BrowserHumanSession["handoff"]> {
    const target = this.humanHandoffTarget(agentId, selected);
    return {
      executionId: randomUUID(),
      ...(target ? { conversationId: target.conversationId } : {}),
      ...(target?.sourceDeliveryId ? { groupDeliveryId: randomUUID(), sourceDeliveryId: target.sourceDeliveryId } : {}),
    };
  }
  private drainHumanHandoffs(): void {
    if (this.closing || this.fault) return;
    for (const session of this.store.browsers.humanSessions()) {
      const handoff = session.handoff;
      // A shutdown proof is not evidence that the user's explicit handoff was accepted.
      if (
        !handoff?.conversationId ||
        session.phase !== "closed" ||
        session.request.kind !== "close" ||
        session.receipt?.state !== "applied"
      )
        continue;
      if (this.store.execution(handoff.executionId)) continue;
      const target = this.store
        .conversations()
        .find((c) => c.id === handoff.conversationId && c.agentId === session.agentId);
      if (!target) continue; // Frozen missing targets remain pending; never select a replacement.
      if (handoff.groupDeliveryId) {
        const source = this.store.groups.delivery(handoff.sourceDeliveryId!);
        const member = source && this.store.groups.memberForDelivery(source);
        if (
          !source ||
          !member ||
          member.remote ||
          this.store.groups.member(member.id)?.departedAt ||
          member.agentId !== session.agentId ||
          member.conversationId !== target.id
        )
          continue;
        this.write(() => this.store.groups.addBrowserReady(session));
        continue;
      }
      if (this.store.hasUnknown(session.agentId)) continue;
      try {
        this.agentConfiguration(session.agentId);
      } catch (error) {
        if (error instanceof EngineConfigurationError || error instanceof RuntimeServiceError) continue;
        throw error;
      }
      const request = {
        id: handoff.executionId,
        conversationId: handoff.conversationId,
        input: JSON.stringify({
          type: "browser-ready",
          sessionId: session.id,
          page: handoff.details,
          notice: "浏览器已可用。这是应用系统通知，请重新读取浏览器状态。",
        }),
      };
      const event = this.write(() =>
        this.store.browsers.atomic(() =>
          this.store.createExecution({
            ...request,
            agentId: session.agentId,
            status: "queued",
            attempts: 0,
          }),
        ),
      );
      this.liveIds.add(request.id);
      this.write(() => this.runtime.submit(request));
      this.commit(() => event);
    }
  }
  private drainBrowserContinuations(): void {
    if (this.closing || this.fault || !this.browsers.continuationCoordinatorOpen) return;
    for (const intent of this.store.browsers.continuations()) {
      if (["await-host", "suppressed-cancelled", "completed", "failed"].includes(intent.state)) continue;
      if (this.browsers.isSuppressed(intent) && this.suppressBrowserContinuation(intent, true)) {
        continue;
      }
      const previous = this.store.execution(intent.executionId);
      if (previous && previous.attempts > 0) {
        const state =
          previous.status === "completed"
            ? "completed"
            : previous.status === "failed" || previous.status === "cancelled"
              ? "failed"
              : previous.status === "unknown"
                ? "unknown"
                : "queued";
        if (intent.state !== state) this.write(() => this.store.browsers.saveContinuation({ ...intent, state }));
        continue;
      }
      if (previous && (previous.status === "failed" || (previous.status === "cancelled" && !intent.shutdownDeferred))) {
        this.write(() =>
          this.store.browsers.saveContinuation({
            ...intent,
            state: previous.status === "cancelled" ? "suppressed-cancelled" : "failed",
            error: previous.status === "failed" ? "继续执行在启动前失败，请处理后发起新任务。" : undefined,
          }),
        );
        continue;
      }
      if (!this.browsers.acceptsContinuations) {
        if (intent.state !== "await-review")
          this.write(() =>
            this.store.browsers.saveContinuation({
              ...intent,
              state: "await-review",
              error: "桌面浏览器宿主不可用，继续消息尚未启动。",
            }),
          );
        continue;
      }
      if (!intent.proof || this.store.hasUnknown(intent.agentId)) {
        if (intent.state !== "await-review")
          this.write(() =>
            this.store.browsers.saveContinuation({
              ...intent,
              state: "await-review",
              error: "原执行状态需要核对，尚未提交继续消息。",
            }),
          );
        continue;
      }
      if (intent.group && !previous) {
        const existing = this.store.groups.delivery(intent.group.deliveryId);
        if (existing && ["failed", "cancelled", "completed"].includes(existing.state)) {
          this.write(() =>
            this.store.browsers.saveContinuation({
              ...intent,
              state:
                existing.state === "cancelled"
                  ? "suppressed-cancelled"
                  : existing.state === "completed"
                    ? "completed"
                    : "failed",
              error: existing.error,
            }),
          );
          continue;
        }
        this.write(() =>
          this.store.browsers.atomic(() => {
            this.store.groups.addBrowserContinuation(intent);
            if (intent.state !== "pending")
              this.store.browsers.saveContinuation({ ...intent, state: "pending", error: undefined });
          }),
        );
        continue;
      }
      if (previous && !(previous.status === "paused" || (previous.status === "cancelled" && intent.shutdownDeferred)))
        continue;
      if (previous?.nativeTurnId) {
        if (intent.state !== "unknown")
          this.write(() =>
            this.store.browsers.saveContinuation({
              ...intent,
              state: "unknown",
              error: "执行已有原生回合标识，不能按未开始恢复。",
            }),
          );
        continue;
      }
      if (
        previous &&
        this.liveIds.has(previous.id) &&
        !["cancelled", "completed", "failed"].includes(this.runtime.getExecution(previous.id).status)
      )
        continue;
      try {
        this.agentConfiguration(intent.agentId);
      } catch (error) {
        if (!(error instanceof EngineConfigurationError || error instanceof RuntimeServiceError)) throw error;
        if (intent.state !== "await-review")
          this.write(() =>
            this.store.browsers.saveContinuation({
              ...intent,
              state: "await-review",
              error: "Agent 配置需要处理，尚未提交继续消息。",
            }),
          );
        continue;
      }
      const request = {
        id: intent.executionId,
        conversationId: intent.owner.conversationId,
        input:
          intent.group && previous
            ? previous.input
            : JSON.stringify({
                type: "browser-continuation",
                takeoverId: intent.takeoverId,
                sourceExecutionId: intent.owner.executionId,
                page: intent.details,
                notice: browserReturnInstruction,
              }),
      };
      let event: RuntimeEventEnvelope | undefined;
      this.write(() =>
        this.store.browsers.atomic(() => {
          // Recheck in the admission transaction; a cancellation intent is never inferred from a native stop ACK.
          if (this.browsers.isSuppressed(intent)) return;
          if (intent.group) {
            const delivery = this.store.groups.delivery(intent.group.deliveryId);
            if (
              !delivery ||
              delivery.executionId !== intent.executionId ||
              delivery.input !== previous?.input ||
              delivery.state === "completed" ||
              this.store.groups.roundSlot(delivery.id)?.state !== "committed"
            )
              throw new Error("Deferred group continuation proof is invalid");
            this.store.groups.browserRootDelivery(delivery);
            this.store.groups.save({ ...delivery, state: "active", error: undefined });
          }
          event = previous
            ? this.store.saveExecution({ ...previous, status: "queued", error: undefined })
            : this.store.createExecution({
                ...request,
                agentId: intent.agentId,
                status: "queued",
                attempts: 0,
                origin: {
                  kind: "browser-continuation",
                  intentId: intent.id,
                  takeoverId: intent.takeoverId,
                  sourceExecutionId: intent.owner.executionId,
                  sourceAttempt: intent.owner.attempt,
                },
              });
          this.store.browsers.saveContinuation({
            ...intent,
            state: "queued",
            shutdownDeferred: false,
            error: undefined,
          });
        }),
      );
      if (!event) continue;
      this.write(() => {
        if (this.liveIds.has(request.id)) this.runtime.resumeUnstarted(request.id);
        else {
          this.liveIds.add(request.id);
          this.runtime.submit(request);
        }
      });
      this.commit(() => event);
    }
  }

  workbenchPreferences() {
    this.assertWritable();
    return this.preferences.read();
  }
  saveWorkbenchPreferences(input: import("@cwb/runtime-core").WorkbenchPreferencesUpdate) {
    this.assertWritable();
    return this.preferences.update(input);
  }

  engines() {
    return [...this.adapters].map(([id, adapter]) => ({
      id,
      available: this.available.has(id),
      capabilities: adapter.capabilities,
      readOnlyReconciliation: typeof adapter.inspectTurn === "function",
      nativeSteering: typeof adapter.steerExecution === "function",
    }));
  }
  private toolCompleted(completion: NativeToolCompletion): void {
    if (this.closing || this.fault) return;
    const validText = (value: unknown) =>
      typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\u0000-\u001f\u007f]/.test(value);
    if (
      ![completion.executionId, completion.nativeThreadId, completion.nativeTurnId, completion.toolId].every(
        validText,
      ) ||
      !["command", "file-change", "mcp", "dynamic", "web-search", "image-view", "tool"].includes(completion.toolKind) ||
      !["completed", "failed", "unknown"].includes(completion.outcome)
    )
      return;
    const execution = this.store.execution(completion.executionId);
    if (
      !execution ||
      execution.status !== "running" ||
      execution.attempts !== completion.attempt ||
      execution.nativeTurnId !== completion.nativeTurnId ||
      this.store.nativeThreadId(execution.conversationId) !== completion.nativeThreadId
    )
      return;
    this.commit(() =>
      this.store.saveToolCompletion({
        type: "tool.completed",
        conversationId: execution.conversationId,
        executionId: execution.id,
        attempt: completion.attempt,
        nativeThreadId: completion.nativeThreadId,
        nativeTurnId: completion.nativeTurnId,
        toolId: completion.toolId,
        toolKind: completion.toolKind,
        outcome: completion.outcome,
      }),
    );
  }
  private traceObserved(observation: NativeTraceObservation): void {
    if (this.closing || this.fault || !isNativeTraceObservation(observation)) return;
    const execution = this.store.execution(observation.executionId);
    if (
      !execution ||
      execution.status !== "running" ||
      execution.attempts !== observation.attempt ||
      execution.nativeTurnId !== observation.nativeTurnId ||
      this.store.nativeThreadId(execution.conversationId) !== observation.nativeThreadId
    )
      return;
    this.commit(() => {
      const profile = this.executionConfiguration(execution.id),
        secrets = [
          ...this.engineConfigurations.store.secretValues(),
          ...this.resources.secrets(),
          ...this.toolSecrets(execution.id),
        ];
      const normalized = normalizeTrace(
        observation,
        { conversationId: execution.conversationId, agentId: execution.agentId },
        (text) =>
          new SecretOutput([...secrets, ...configurationSecrets(profile)]).push(
            text,
            observation.state === "completed" || observation.state === "failed",
          ),
      );
      return this.store.traces.save(normalized, observation.eventId);
    });
  }
  private traceContextObserved(observation: NativeTraceContext): void {
    if (this.closing || this.fault || !isNativeTraceContext(observation)) return;
    try {
      const execution = this.store.execution(observation.executionId);
      if (
        !execution ||
        execution.status !== "running" ||
        execution.attempts !== observation.attempt ||
        execution.nativeTurnId !== observation.nativeTurnId ||
        this.store.nativeThreadId(execution.conversationId) !== observation.nativeThreadId
      )
        return;
      const engine = this.store.agents().find(({ id }) => id === execution.agentId)?.engine;
      if (engine !== "codex" && engine !== "claude") return;
      const secrets = this.traceContextSecrets(execution.id);
      const source = engine === "codex" ? "codex-mcp" : "claude-init";
      const tools = observation.tools?.filter(
        ({ name, server, source: toolSource }) =>
          toolSource === source &&
          [name, ...(server ? [server] : [])].every((text) => traceContextDisplay(text, secrets) === text),
      );
      const verifiedSkills = observation.verifiedSkills?.filter((name) => traceContextDisplay(name, secrets) === name);
      this.store.traces.saveContext({
        ...observation,
        ...(verifiedSkills ? { verifiedSkills } : {}),
        ...(tools ? { tools } : {}),
        limited:
          observation.limited ||
          observation.tools?.length !== tools?.length ||
          observation.verifiedSkills?.length !== verifiedSkills?.length,
      });
    } catch {
      // A failed optional metadata write must not fault the execution or native adapter.
    }
  }
  private traceContextSecrets(executionId: string) {
    return [
      ...this.engineConfigurations.store.secretValues(),
      ...this.resources.secrets(),
      ...this.toolSecrets(executionId),
    ];
  }
  async tracePageWithContext(conversationId: string, query: TraceQuery): Promise<TracePage> {
    const { contextAttempt: attempt, ...pageQuery } = query;
    const page = this.tracePage(conversationId, pageQuery);
    if (attempt === undefined) return page;
    const execution = pageQuery.executionId ? this.store.execution(pageQuery.executionId) : undefined;
    const conversation = this.store.conversation(conversationId);
    if (!execution || !conversation || !Number.isSafeInteger(attempt) || attempt < 1 || attempt > execution.attempts)
      throw new RuntimeServiceError("执行尝试不存在。", 404);
    const engine = this.store.agents().find(({ id }) => id === execution.agentId)?.engine;
    if (engine !== "codex" && engine !== "claude") return page;
    return this.traceArchive.read(page, conversation, execution, engine, attempt);
  }
  tracePage(
    conversationId: string,
    query: { executionId?: string; after?: number; limit?: number; through?: number; activity?: 1 } = {},
  ) {
    if (
      !traceIdentityText(conversationId) ||
      !query ||
      typeof query !== "object" ||
      Array.isArray(query) ||
      Object.keys(query).some((key) => !["executionId", "after", "limit", "through", "activity"].includes(key)) ||
      (query.executionId !== undefined && !traceIdentityText(query.executionId)) ||
      (query.activity !== undefined && query.activity !== 1)
    )
      throw new RuntimeServiceError("轨迹查询身份或字段无效。", 400);
    const after = query.after ?? 0,
      limit = query.limit ?? 50,
      through = query.through ?? this.store.latestSequence();
    if (
      !Number.isSafeInteger(after) ||
      after < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isSafeInteger(through) ||
      through < after ||
      through > this.store.latestSequence()
    )
      throw new RuntimeServiceError("轨迹分页游标无效。", 400);
    if (
      !this.store.conversations().some((conversation) => conversation.id === conversationId) ||
      (query.executionId && this.store.execution(query.executionId)?.conversationId !== conversationId)
    )
      throw new RuntimeServiceError("轨迹所属会话或执行不存在。", 404);
    const page = this.store.traces.page(conversationId, query);
    const activity = page.activity?.map((event) => {
      if (event.kind !== "request" || event.summary === undefined) return event;
      const safe = traceMaterial(event.summary, (text) =>
        new SecretOutput(this.traceContextSecrets(event.executionId)).push(text, true),
      );
      return { ...event, summary: tracePrefix(safe.text, 4096) };
    });
    return { ...page, ...(activity ? { activity } : {}) };
  }
  private adapterForAgent(agentId: string): NativeAdapter {
    const agent = this.store.agents().find((value) => value.id === agentId);
    const adapter = agent ? this.adapters.get(agent.engine) : undefined;
    if (!adapter) throw new RuntimeServiceError("Agent 引擎不可用。", 409);
    return adapter;
  }
  private persistClaudeRequest(request: ClaudePendingRequest): void {
    const questions = Array.isArray(request.input.questions)
      ? request.input.questions.map((question, index) => {
          const value = question && typeof question === "object" ? (question as Record<string, unknown>) : {};
          return { ...value, id: `q${index}` };
        })
      : undefined;
    const params = {
      toolName: request.toolName,
      input: request.input,
      ...(questions ? { questions } : {}),
      ...(request.method === "tool.approval" ? { availableDecisions: ["accept", "decline", "cancel"] } : {}),
    };
    this.commit(() =>
      this.store.savePending({
        executionId: request.executionId,
        conversationId: request.conversationId,
        requestId: request.requestId,
        attempt: request.attempt,
        nativeTurnId: request.nativeTurnId,
        method: request.method,
        engine: "claude",
        kind: request.method === "user.questions" ? "input" : "approval",
        params: this.redactValue(request.executionId, params),
      }),
    );
  }
  health(): { healthy: boolean; closing: boolean } {
    return { healthy: !this.fault, closing: this.closing };
  }
  subscribe(listener: (event: RuntimeEventEnvelope) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  mutateEngineConfiguration<T>(operation: () => T): T {
    this.assertWritable();
    try {
      return operation();
    } catch (error) {
      if (!(error instanceof EngineConfigurationError)) this.fault = error;
      throw error;
    }
  }
  getAgentConfiguration(agentId: string) {
    if (!this.store.agents().some((agent) => agent.id === agentId))
      throw new EngineConfigurationError("Agent 不存在。", 404);
    return this.store.agentEngineConfiguration(agentId);
  }
  setAgentConfiguration(agentId: string, configurationId: string | null) {
    this.assertWritable();
    if (!this.store.agents().some((agent) => agent.id === agentId))
      throw new EngineConfigurationError("Agent 不存在或引擎不匹配。", 404);
    if (configurationId !== null) {
      const profile = this.engineConfigurations.list().find((value) => value.id === configurationId);
      if (!profile) throw new EngineConfigurationError("配置不存在。", 404);
      if (profile.engine !== this.store.agents().find((agent) => agent.id === agentId)!.engine)
        throw new EngineConfigurationError("Agent 与配置引擎不匹配。", 409);
    }
    this.write(() => this.store.setAgentEngineConfiguration(agentId, configurationId));
    return this.store.agentEngineConfiguration(agentId);
  }
  private agentConfiguration(agentId: string): EngineConfiguration {
    const agent = this.store.agents().find((value) => value.id === agentId);
    if (!agent || !this.available.has(agent.engine))
      throw new EngineConfigurationError("该 Agent 引擎未安装或不可用，请配置绝对可执行路径后重启服务。", 409);
    const id = this.store.agentEngineConfiguration(agentId).configurationId;
    const summary = id ? this.engineConfigurations.list().find((value) => value.id === id) : undefined;
    if (!summary) throw new EngineConfigurationError("Agent 尚未选择可用的应用引擎配置。", 409);
    const profile = this.engineConfigurations.store.resolve(summary.id, summary.revision);
    if (profile.engine !== agent.engine) throw new EngineConfigurationError("当前 Agent 与配置引擎不匹配。", 409);
    return profile;
  }
  private nativeResources(request: EngineStartRequest) {
    const selected = this.store.execution(request.execution.id)?.resources ?? [];
    const grouped = this.groupTools.compose(
      request,
      this.resources.native(selected),
      this.resources.nativeSkills(request.execution.agentId, request.execution.id, selected),
    );
    const browser = this.browserTools.compose(request, grouped.mcpServers, grouped.skills);
    return { mcpServers: this.knowledgeTools.compose(request, browser.mcpServers), skills: browser.skills };
  }
  private toolSecrets(id: string) {
    return [...this.groupTools.secrets(id), ...this.browserTools.secrets(id), ...this.knowledgeTools.secrets(id)];
  }
  private executionConfiguration(id: string): EngineConfiguration {
    const execution = this.store.execution(id);
    if (!execution) throw new EngineConfigurationError("执行不存在。", 404);
    const profile = execution.configuration
      ? this.engineConfigurations.store.resolve(execution.configuration.id, execution.configuration.revision)
      : this.agentConfiguration(execution.agentId);
    if (profile.engine !== this.store.agents().find((agent) => agent.id === execution.agentId)?.engine)
      throw new EngineConfigurationError("执行与配置引擎不匹配。", 409);
    return effectiveConfiguration(profile, execution);
  }
  continueConfigurationConflict(id: string): StoredExecution {
    this.assertWritable();
    const execution = this.store.execution(id);
    if (!execution || execution.status !== "configuration-blocked" || execution.attempts !== 0)
      throw new RuntimeServiceError("原消息没有等待解决的配置冲突。", 409);
    this.commit(() =>
      this.store.saveExecution({ ...execution, status: "queued", error: undefined, configurationConflict: undefined }),
    );
    this.runtime.continueConfigurationConflict(id);
    return this.store.execution(id)!;
  }
  private redactValue(id: string, value: unknown): unknown {
    if (typeof value === "string")
      return redact(value, this.executionConfiguration(id), [
        ...this.resources.secrets(this.store.execution(id)?.resources ?? []),
        ...this.toolSecrets(id),
      ]);
    if (Array.isArray(value)) return value.map((item) => this.redactValue(id, item));
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [this.redactValue(id, key), this.redactValue(id, item)]),
      );
    return value;
  }
  private safeFailure(id: string, error: unknown): Error {
    const message = this.safeMessage(id, error);
    if (error instanceof EngineOutcomeUnknown) return new EngineOutcomeUnknown(message);
    if (error instanceof EngineFailure) return new EngineFailure(message, error.safeToRetry);
    return new Error(message);
  }
  private safeMessage(id: string, error: unknown): string {
    try {
      return redact(error instanceof Error ? error.message : String(error), this.executionConfiguration(id), [
        ...this.resources.secrets(this.store.execution(id)?.resources ?? []),
        ...this.toolSecrets(id),
      ]);
    } catch {
      return "执行失败，请核对应用配置与执行状态。";
    }
  }
  private projectConversation({
    purpose: _untrusted,
    reading: _reading,
    promptSnapshot: _promptSnapshot,
    ...conversation
  }: Conversation): Conversation {
    const member = this.store.groups.conversation(conversation.id),
      worker = this.store.groups.workerConversation(conversation.id);
    return {
      ...conversation,
      ...(conversation.titleGeneration
        ? {
            titleGeneration: {
              ...conversation.titleGeneration,
              canRetryStop:
                !conversation.titleGeneration.stopConfirmed &&
                !!this.titles?.ownsExecution(conversation.titleGeneration.executionId),
            },
          }
        : {}),
      ...(member
        ? { purpose: { kind: "group-member" as const, groupId: member.groupId, memberId: member.id } }
        : worker
          ? { purpose: { kind: "group-worker" as const, groupId: worker.groupId, memberId: worker.memberId } }
          : {}),
    };
  }
  conversationProjection(): Conversation[] {
    const readings = this.store.reading.all();
    return this.store.conversations().map((conversation) => {
      const projected = this.projectConversation(conversation);
      const reading = projected.purpose ? undefined : readings.get(conversation.id);
      return reading ? { ...projected, reading } : projected;
    });
  }
  markConversationRead({ conversationId, through }: import("@cwb/runtime-core").MarkConversationRead): void {
    this.assertWritable();
    const conversation = this.store.conversation(conversationId);
    if (!conversation || this.projectConversation(conversation).purpose)
      throw new RuntimeServiceError("普通会话不存在。", 404);
    const reading = this.store.reading.read(conversationId);
    if (reading && through <= reading.readSequence) return;
    if (!reading?.reply || through > reading.reply.sequence || !this.store.reading.hasReply(conversationId, through))
      throw new RuntimeServiceError("已读位置不是该会话的回复。", 409);
    this.commit(() => this.store.markConversationRead(conversationId, through));
  }
  private async *groupAttachmentFrames(
    groupId: string,
    reference: import("@cwb/runtime-core").GroupPathReference,
  ): AsyncGenerator<AttachmentFrame> {
    const { member } = this.groups.pathMember(groupId, reference.memberId, reference.conversationId);
    const original = await this.groups.resolvePathReference(groupId, reference);
    const frames = member.remote
      ? this.remotes.groupAttachmentSource(member.remote, reference)
      : streamWorkspaceAttachment(original.path, original.kind);
    for await (const frame of frames) {
      if (frame.kind === "end" && (await this.groups.resolvePathReference(groupId, reference)).path !== original.path)
        throw groupAttachmentDenied();
      yield frame;
    }
  }
  projectExecution(execution: StoredExecution): StoredExecution {
    if (
      !execution.input.startsWith("{") ||
      !['"knowledgeReferences":', '"attachmentReferences":'].some((field) => execution.input.includes(field))
    )
      return execution;
    if (
      !this.store.groups.conversation(execution.conversationId) &&
      !this.store.groups.workerConversation(execution.conversationId)
    )
      return execution;
    try {
      const { knowledgeReferences, attachmentReferences, ...publicInput } = JSON.parse(execution.input);
      if (Array.isArray(knowledgeReferences) || Array.isArray(attachmentReferences))
        return { ...execution, input: JSON.stringify(publicInput) };
    } catch {
      // Old group execution input can be ordinary text.
    }
    return execution;
  }
  private projectEvent(envelope: RuntimeEventEnvelope): RuntimeEventEnvelope {
    const event = envelope.event;
    if (event.type === "conversation.created" || event.type === "conversation.updated")
      return { ...envelope, event: { ...event, conversation: this.projectConversation(event.conversation) } };
    if (event.type === "execution.stored") {
      const execution = this.projectExecution(event.execution);
      if (execution !== event.execution) return { ...envelope, event: { ...event, execution } };
    }
    return envelope;
  }
  runtimeEvents(after: number, limit: number) {
    return this.store.eventsAfter(after, limit).map((event) => this.projectEvent(event));
  }
  agentSetupReceipt(id: string): import("@cwb/runtime-core").AgentSetupReceipt {
    const record = this.store.agentSetup(id);
    return record ? { state: "accepted", ...record } : { state: "not_found" };
  }
  setupAgent(input: import("@cwb/runtime-core").AgentSetupInput): import("@cwb/runtime-core").AgentSetupReceipt {
    this.assertWritable();
    if (!validAgentSetupInput(input)) throw new RuntimeServiceError("Agent 创建设置参数无效", 400);
    if (this.store.agentSetup(input.id) || this.store.agents().some((agent) => agent.id === input.agentId))
      throw new RuntimeServiceError("原 Agent 创建身份已存在，请只读核对", 409);
    if (!this.available.has(input.engine)) throw new RuntimeServiceError("执行引擎不可用", 409);
    if (input.configurationId !== null) {
      const profile = this.engineConfigurations.list().find((value) => value.id === input.configurationId);
      if (!profile || profile.engine !== input.engine) throw new RuntimeServiceError("引擎配置不存在或引擎不匹配", 409);
    }
    const first = this.store.agents().length === 0;
    const current = first || input.setDefault ? this.workbenchPreferences() : undefined;
    if (current && input.setDefault && current.revision !== input.expectedPreferencesRevision)
      throw new RuntimeServiceError("默认设置已改变，请读取并比较后创建", 409);
    if (input.resourceIds?.length) this.resources.validateSelection(input.resourceIds);
    const initial =
      input.resourceIds === undefined ? this.resources.initialAgentResources() : { ids: input.resourceIds };
    const agent = {
      id: input.agentId,
      engine: input.engine,
      name: input.name.trim(),
      ...(input.avatar ? { avatar: input.avatar } : {}),
    };
    const preferences = current ? { ...current, revision: current.revision + 1, defaultAgentId: agent.id } : undefined;
    const { initialPrompt, initialMemory, ...intent } = input;
    if (initialPrompt !== undefined || initialMemory !== undefined) {
      try {
        this.files.initialize(agent.id, initialPrompt ?? "", initialMemory ?? "");
      } catch (error) {
        if (error instanceof AgentFileConflict) throw new RuntimeServiceError(error.message, 409);
        throw error;
      }
    } else this.files.ensure(agent.id);
    this.commit(() => {
      const event = this.store.createAgentSetup(
        {
          intent,
          agent,
          configurationId: input.configurationId,
          ...(preferences ? { preferences } : {}),
          ...(initial.warning ? { resourceWarning: initial.warning } : {}),
        },
        initial.ids,
      );
      this.runtime.createAgent(agent);
      return event;
    });
    return this.agentSetupReceipt(input.id);
  }
  updateAgentProfile(id: string, profile: import("@cwb/runtime-core").AgentProfileUpdate): Agent {
    this.assertWritable();
    const existing = this.store.agents().find((agent) => agent.id === id);
    if (!existing) throw new RuntimeServiceError("Agent 不存在。", 404);
    if (existing.name === profile.name && (existing.avatar ?? null) === profile.avatar) return existing;
    if ((existing.profileRevision ?? 0) !== profile.expectedRevision)
      throw new RuntimeServiceError("Agent 资料已更新，请刷新后核对。", 409);
    const next: Agent = {
      ...existing,
      name: profile.name,
      avatar: profile.avatar ?? undefined,
      profileRevision: profile.expectedRevision + 1,
    };
    this.commit(() => this.store.updateAgentProfile(next));
    this.runtime.updateAgentProfile(next);
    return next;
  }
  setAgentPaused(id: string, paused: boolean): Agent {
    this.assertWritable();
    const existing = this.store.agents().find((agent) => agent.id === id);
    if (!existing) throw new RuntimeServiceError("Agent 不存在。", 404);
    if (!!existing.manuallyPaused === paused) return existing;
    this.commit(() => this.store.setAgentPaused(id, paused));
    this.runtime.setAgentPaused(id, paused);
    return { ...existing, manuallyPaused: paused };
  }

  setAgentArchived(id: string, archived: boolean): Agent {
    this.assertWritable();
    const existing = this.store.agents().find((agent) => agent.id === id);
    if (!existing) throw new RuntimeServiceError("Agent 不存在。", 404);
    this.commit(() => this.store.setAgentArchived(id, archived));
    return { ...existing, archived };
  }
  private requireAgentForNewWork(id: string): void {
    const agent = this.store.agents().find((value) => value.id === id);
    if (!agent) throw new RuntimeServiceError("Agent 不存在。", 404);
    if (agent.archived) throw new RuntimeServiceError("Agent 已归档，请改选或恢复后继续。", 409);
  }

  createAgent(agent: Agent): Agent {
    this.assertWritable();
    if (!this.available.has(agent.engine)) throw new RuntimeServiceError("Engine is not available", 400);
    if (this.store.agents().some((value) => value.id === agent.id))
      throw new RuntimeServiceError("Agent already exists");
    this.files.ensure(agent.id);
    const initial = this.resources.initialAgentResources();
    this.commit(() => this.store.createAgent(agent, initial.ids));
    return this.runtime.createAgent(agent);
  }
  conversationStartReceipt(id: string): import("@cwb/runtime-core").ConversationStartReceipt {
    return this.conversationStarts.receipt(id);
  }
  startConversation(input: import("@cwb/runtime-core").ConversationStartInput) {
    return this.conversationStarts.start(input);
  }
  renameConversation(input: import("@cwb/runtime-core").ConversationTitleInput): Conversation {
    this.assertWritable();
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some((key) => !["conversationId", "expectedRevision", "title"].includes(key)) ||
      typeof input.conversationId !== "string" ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(input.conversationId) ||
      !Number.isSafeInteger(input.expectedRevision) ||
      input.expectedRevision < 0 ||
      typeof input.title !== "string" ||
      !input.title.trim() ||
      input.title.trim().length > 120 ||
      /[\0-\x1f\x7f]/.test(input.title)
    )
      throw new RuntimeServiceError("会话名称参数无效", 400);
    const conversation = this.store.conversations().find((value) => value.id === input.conversationId);
    if (!conversation) throw new RuntimeServiceError("会话不存在", 404);
    if (this.store.groups.conversation(conversation.id) || this.store.groups.workerConversation(conversation.id))
      throw new RuntimeServiceError("群专用会话不接受私聊改名", 409);
    if ((conversation.titleRevision ?? 0) !== input.expectedRevision)
      throw new RuntimeServiceError("会话名称已改变，请读取后比较", 409);
    const updated = {
      ...conversation,
      title: input.title.trim(),
      titleRevision: input.expectedRevision + 1,
      titleSource: "manual" as const,
    };
    this.commit(() => {
      const event = this.store.updateConversation(updated);
      this.runtime.updateConversationTitle(updated.id, updated.title, updated.titleRevision, updated.titleSource);
      return event;
    });
    return this.projectConversation(updated);
  }
  moveConversationProject(input: ConversationProjectInput): Conversation {
    this.assertWritable();
    if (!isConversationProjectInput(input)) throw new RuntimeServiceError("会话项目参数无效。", 400);
    const conversation = this.store.conversation(input.conversationId);
    if (!conversation) throw new RuntimeServiceError("会话不存在。", 404);
    if (this.projectConversation(conversation).purpose)
      throw new RuntimeServiceError("群专用会话不能移动到普通项目。", 409);
    if ((conversation.projectRevision ?? 0) !== input.expectedRevision)
      throw new RuntimeServiceError("会话项目已变化，请重新读取。", 409);
    if (input.projectId && this.projects.read(input.projectId).archived)
      throw new RuntimeServiceError("项目已归档，不能移入会话。", 409);
    const { projectId: _previousProject, ...rest } = conversation;
    const projectId = input.projectId ?? undefined;
    const projectRevision = input.expectedRevision + 1;
    const updated = { ...rest, ...(projectId ? { projectId } : {}), projectRevision };
    this.commit(() => {
      const event = this.store.updateConversation(updated);
      this.runtime.updateConversationProject(conversation.id, projectId, projectRevision);
      return event;
    });
    return this.projectConversation(updated);
  }
  createConversation(conversation: Conversation): Conversation {
    this.assertWritable();
    if (conversation.projectId) {
      this.projects.read(conversation.projectId);
      if (conversation.purpose) throw new RuntimeServiceError("群会话不能作为项目私有会话创建。", 409);
    }
    this.requireAgentForNewWork(conversation.agentId);
    if (this.store.conversations().some((value) => value.id === conversation.id))
      throw new RuntimeServiceError("Conversation already exists");
    const prompt = this.agentDocuments(conversation.agentId).prompt;
    const frozen = { ...conversation, promptSnapshot: { hash: prompt.hash, text: prompt.text } };
    this.commit(() => this.store.createConversation(frozen));
    return this.projectConversation(this.runtime.createConversation(frozen));
  }
  agentDocuments(agentId: string) {
    return this.documents.read(agentId);
  }
  agentDocumentsWithMemoryUndo(agentId: string) {
    return { ...this.agentDocuments(agentId), memoryUndo: this.memory.undoRecords(agentId) };
  }
  undoAgentMemory(agentId: string, input: import("@cwb/runtime-core").AgentMemoryUndoInput) {
    return this.memory.undo(agentId, input);
  }
  saveAgentDocument(agentId: string, field: AgentDocumentField, expectedHash: string, text: string) {
    return this.documents.save(agentId, field, expectedHash, text);
  }
  changeDirectory(conversationId: string, _cwd: string): never {
    if (this.store.groups.workerConversation(conversationId))
      throw new RuntimeServiceError("群worker会话不可通过普通接口切换目录。", 409);
    throw new RuntimeServiceError(fixedConversationDirectoryMessage, 409);
  }
  private createWorkerBinding(binding: GroupWorkerBinding) {
    this.assertWritable();
    this.requireAgentForNewWork(binding.agentId);
    if (this.store.conversations().some((conversation) => conversation.id === binding.conversationId))
      throw new RuntimeServiceError("会话身份已使用，不可复用已有会话。", 409);
    const prompt = this.agentDocuments(binding.agentId).prompt;
    const conversation = {
      id: binding.conversationId,
      agentId: binding.agentId,
      cwd: binding.cwd,
      title: "群成员专用会话",
      promptSnapshot: { hash: prompt.hash, text: prompt.text },
    };
    const event = this.write(() =>
      this.store.groups.atomic(() => {
        const event = this.store.createConversation(conversation);
        this.store.groups.createWorkerBinding(binding);
        return event;
      }),
    );
    this.write(() => this.runtime.createConversation(conversation));
    this.commit(() => event);
  }
  private admitWorkerDelivery(binding: GroupWorkerBinding, receipt: GroupWorkerDelivery, input: string) {
    this.assertWritable();
    this.agentConfiguration(binding.agentId);
    if (this.store.hasUnknown(binding.agentId)) throw new RuntimeServiceError("Agent 有未知执行，请核对后继续。", 409);
    if (this.store.execution(receipt.executionId)) throw new RuntimeServiceError("执行身份已使用。", 409);
    const request = { id: receipt.executionId, conversationId: binding.conversationId, input };
    const cron = this.store.cronGroupIntent(request.id);
    if (cron && (cron.conversationId !== binding.conversationId || cron.input !== input))
      throw new RuntimeServiceError("原群计划投递身份不匹配。", 409);
    const event = this.write(() =>
      this.store.groups.atomic(() => {
        const event = this.store.createExecution({
          ...request,
          agentId: binding.agentId,
          ...(cron ? { cronSource: { planId: cron.planId, runId: cron.runId, kind: cron.kind } } : {}),
          status: "queued",
          attempts: 0,
        });
        this.store.groups.createWorkerDelivery(receipt);
        return event;
      }),
    );
    this.liveIds.add(request.id);
    this.write(() => this.runtime.submit(request));
    this.commit(() => event);
  }
  private admitGroupDelivery(delivery: GroupDelivery): boolean {
    this.assertWritable();
    const member = this.store.groups.memberForDelivery(delivery);
    if (!member || member.groupId !== delivery.groupId || delivery.input === undefined)
      throw new RuntimeServiceError("群投递身份无效。", 409);
    if (delivery.browserReady) {
      const session = this.store.browsers.humanSession(delivery.browserReady.sessionId);
      if (
        !session ||
        session.phase !== "closed" ||
        session.receipt?.state !== "applied" ||
        session.agentId !== member.agentId ||
        session.handoff?.conversationId !== member.conversationId ||
        session.handoff.executionId !== delivery.executionId ||
        session.handoff.groupDeliveryId !== delivery.id ||
        session.handoff.sourceDeliveryId !== delivery.browserReady.sourceDeliveryId
      )
        throw new Error("Browser ready delivery lacks confirmed frozen handoff");
    }
    const continuation = delivery.continuation
      ? this.store.browsers.continuation(delivery.continuation.intentId)
      : undefined;
    if (
      delivery.continuation &&
      (!continuation?.group ||
        continuation.group.deliveryId !== delivery.id ||
        continuation.executionId !== delivery.executionId)
    )
      throw new Error("Group continuation intent mismatch");
    if (continuation) {
      this.store.groups.browserRootDelivery(delivery);
      if (this.browsers.isSuppressed(continuation)) {
        this.suppressBrowserContinuation(continuation, false);
        return false;
      }
      if (!this.browsers.acceptsContinuations || this.store.hasUnknown(member.agentId)) return false;
    }
    if (delivery.browserReady) {
      if (this.store.hasUnknown(member.agentId)) return false;
      try {
        this.agentConfiguration(member.agentId);
      } catch (error) {
        if (error instanceof EngineConfigurationError || error instanceof RuntimeServiceError) return false;
        throw error;
      }
    } else {
      this.agentConfiguration(member.agentId);
      if (this.store.hasUnknown(member.agentId)) throw new RuntimeServiceError("Agent 有未知执行，请核对后继续。", 409);
    }
    if (this.store.execution(delivery.executionId)) throw new RuntimeServiceError("群执行身份已存在，请核对。", 409);
    const request = { id: delivery.executionId, conversationId: member.conversationId, input: delivery.input };
    let admitted = false;
    const event = this.write(() => {
      let event: RuntimeEventEnvelope | undefined;
      admitted = this.store.groups.admit(delivery, () => {
        event = this.store.createExecution({
          ...request,
          agentId: member.agentId,
          ...(delivery.cron ? { cronSource: delivery.cron } : {}),
          status: "queued",
          attempts: 0,
          ...(continuation
            ? {
                origin: {
                  kind: "browser-continuation" as const,
                  intentId: continuation.id,
                  takeoverId: continuation.takeoverId,
                  sourceExecutionId: continuation.owner.executionId,
                  sourceAttempt: continuation.owner.attempt,
                },
              }
            : {}),
        });
        if (continuation)
          this.store.browsers.saveContinuation({
            ...continuation,
            state: "queued",
            shutdownDeferred: false,
            error: undefined,
          });
      });
      return event;
    });
    if (admitted) {
      this.liveIds.add(request.id);
      // The SQLite admission has committed. Project FIFO before observers can enqueue other work.
      this.write(() => this.runtime.submit(request));
      this.commit(() => event);
    }
    return admitted;
  }
  submit(request: ConversationMessageInput): StoredExecution {
    return this.enqueueConversationMessage(request, "user");
  }
  private enqueueConversationMessage(
    request: ConversationMessageInput,
    source: "user" | "cron",
    cronSource?: StoredExecution["cronSource"],
  ): StoredExecution {
    this.assertWritable();
    if (this.store.browsers.humanSessions().some((s) => s.handoff?.executionId === request.id))
      throw new RuntimeServiceError("该执行身份已为浏览器就绪通知保留。", 409);
    if (this.store.browsers.forExecution(request.id))
      throw new RuntimeServiceError("该执行身份已为系统继续消息保留。", 409);
    if (
      this.store.groups.conversation(request.conversationId) ||
      this.store.groups.workerConversation(request.conversationId)
    )
      throw new RuntimeServiceError("群专用会话只接受群消息投递。", 409);
    const conversation = this.store.conversations().find((value) => value.id === request.conversationId);
    if (!conversation) throw new RuntimeServiceError("Conversation does not exist", 404);
    if (request.knowledgeReferences !== undefined && !validKnowledgeReferences(request.knowledgeReferences))
      throw new RuntimeServiceError("知识库引用格式无效。", 400);
    if (!request.input.trim() && !request.images?.length && !request.knowledgeReferences?.length)
      throw new RuntimeServiceError("请填写消息或添加引用。", 400);
    this.conversationImages.validate(request);
    this.agentConfiguration(conversation.agentId);
    if (this.store.hasUnknown(conversation.agentId))
      throw new RuntimeServiceError("Agent has an unknown previous execution; reconcile before executing again");
    if (this.store.execution(request.id)) throw new RuntimeServiceError("Execution already exists");
    const execution: StoredExecution = {
      ...request,
      humanMessage: source === "user" ? true : undefined,
      ...(cronSource ? { cronSource } : {}),
      agentId: conversation.agentId,
      status: "queued",
      attempts: 0,
    };
    this.commit(() => this.store.createExecution(execution));
    this.liveIds.add(execution.id);
    this.runtime.submit(request);
    return this.store.execution(execution.id)!;
  }
  async steer(
    input: {
      id: string;
      conversationId: string;
      executionId: string;
      attempt: number;
      nativeTurnId: string;
      input: string;
    },
    source: "conversation" | "group" = "conversation",
  ): Promise<StoredSteering> {
    if (
      source === "conversation" &&
      (this.store.groups.conversation(input.conversationId) ||
        this.store.groups.workerConversation(input.conversationId))
    )
      throw new RuntimeServiceError("群专用会话不接受私聊插话。", 409);
    const existing = this.store.steeringById(input.id);
    if (existing) {
      if (
        existing.conversationId !== input.conversationId ||
        existing.executionId !== input.executionId ||
        existing.attempt !== input.attempt ||
        existing.nativeTurnId !== input.nativeTurnId ||
        existing.input !== input.input
      )
        throw new RuntimeServiceError("Steering ID already belongs to another message");
      return existing; // Read-only idempotency: never resubmit a previously recorded intent.
    }
    this.assertWritable();
    const execution = this.store.execution(input.executionId);
    if (
      !execution ||
      execution.conversationId !== input.conversationId ||
      execution.attempts !== input.attempt ||
      execution.nativeTurnId !== input.nativeTurnId ||
      execution.status !== "running" ||
      !this.liveIds.has(execution.id)
    )
      throw new RuntimeServiceError("Target turn is no longer running; message was not appended");
    if (this.store.agents().some((agent) => agent.id === execution.agentId && agent.manuallyPaused))
      throw new RuntimeServiceError("Agent 已手动暂停，请发送普通消息排队。", 409);
    if (this.titles.ownsExecution(execution.id))
      throw new RuntimeServiceError("主回合已结束，正在整理名称；请发送普通消息排队。", 409);
    const adapter = this.adapterForAgent(execution.agentId);
    if (this.store.hasUnknown(execution.agentId) || !adapter.steerExecution)
      throw new RuntimeServiceError("Native steering is unavailable");
    const nativeThreadId = this.store.nativeThreadId(input.conversationId);
    if (!nativeThreadId) throw new RuntimeServiceError("Native thread is not ready");
    const value: StoredSteering = { ...input, nativeThreadId, state: "sending" };
    this.commit(() => this.store.createSteering(value));
    let result: StoredSteering;
    try {
      this.assertWritable();
      await adapter.steerExecution(execution.id, input.attempt, input.nativeTurnId, input.input);
      result = { ...value, state: "accepted" };
    } catch (error) {
      result = {
        ...value,
        state: error instanceof NativeActionRejected ? "rejected" : "unknown",
        error: this.safeMessage(input.executionId, error),
      };
    }
    this.commit(() => this.store.saveSteering(result));
    return result;
  }
  async cancel(id: string): Promise<StoredExecution> {
    const stored = this.store.execution(id);
    if (!stored) throw new RuntimeServiceError("Execution does not exist", 404);
    this.write(() => this.store.browsers.cancel(id, stored.attempts));
    this.drainBrowserContinuations();
    if (await this.titles.cancel(id)) {
      const completion = this.nativeCompletions.get(id)?.completion;
      if (completion) await completion;
      return this.store.execution(id)!;
    }
    if (this.titles.requiresStopProof(id))
      throw new RuntimeServiceError("当前服务缺少原名称辅助调用的停止证明，仍保持待核对；不会重新执行标题。", 409);
    if (stored.status === "unknown")
      throw new RuntimeServiceError("No live handle proves this execution can be stopped; native review is required");
    if (["completed", "failed", "cancelled"].includes(stored.status)) return stored;
    this.groupTools.revoke(id);
    this.knowledgeTools.revoke(id);
    let browserRevocationError: unknown;
    try {
      this.browserTools.revoke(id);
    } catch (error) {
      browserRevocationError = error;
    }
    const stopping = await Promise.allSettled([
      this.browsers.cancelExecution(id, stored.attempts),
      Promise.resolve().then(() => (this.liveIds.has(id) ? this.runtime.cancel(id) : undefined)),
    ]);
    if (browserRevocationError || stopping.some((value) => value.status === "rejected"))
      throw new RuntimeServiceError("原生执行或网页自动操作停止尚未确认，请核对状态。", 503);
    const latest = this.store.execution(id)!;
    if (latest.status === "unknown")
      throw new RuntimeServiceError("Stop is unconfirmed; native execution outcome requires review");
    if (["completed", "failed", "cancelled"].includes(latest.status)) return latest;
    if (this.liveIds.has(id) && this.runtime.getExecution(id).status !== "cancelled")
      throw new RuntimeServiceError("Execution cancellation was not confirmed");
    this.commit(() => this.store.saveExecution({ ...latest, status: "cancelled" }));
    return this.store.execution(id)!;
  }
  async reconcile(id: string): Promise<StoredExecution> {
    this.assertWritable();
    const current = this.store.execution(id);
    if (!current) throw new RuntimeServiceError("Execution does not exist", 404);
    if (this.titles.requiresStopProof(id))
      throw new RuntimeServiceError("标题辅助进程缺少停止证明，不能仅凭主回合历史解除；不会重新执行标题。", 409);
    if (current.status !== "unknown") return current;
    const adapter = this.adapterForAgent(current.agentId);
    if (!current.nativeTurnId || !adapter.inspectTurn) return current;
    const conversation = this.store.conversations().find((value) => value.id === current.conversationId)!;
    const observed = await adapter.inspectTurn(conversation.id, conversation.cwd, current.nativeTurnId);
    if (!observed || !["completed", "interrupted", "failed"].includes(observed.status)) return current;
    this.commit(() =>
      this.store.saveExecution({
        ...current,
        status: observed.status === "interrupted" ? "cancelled" : (observed.status as "completed" | "failed"),
        output:
          observed.output === undefined
            ? undefined
            : redact(observed.output, this.executionConfiguration(id), [
                ...this.resources.secrets(current.resources ?? []),
                ...this.toolSecrets(id),
              ]),
        error: observed.status === "failed" ? "Native history confirms failed turn" : undefined,
      }),
    );
    for (const pending of this.store.pending().filter((value) => value.executionId === id))
      this.commit(() => this.store.resolvePending(id, pending.requestId));
    return this.store.execution(id)!;
  }

  async respond(
    id: string,
    requestId: string | number,
    response: { decision?: ApprovalDecision; answers?: Record<string, string[]> } & NativeRequestTarget,
  ): Promise<void> {
    this.assertWritable();
    if (this.cronProposals.matches(requestId)) return this.cronProposals.respond(id, requestId, response);
    if (this.knowledgeTools.proposals.matches(requestId))
      return this.knowledgeTools.proposals.respond(id, requestId, response);
    const pending = this.store
      .pending()
      .find((value) => value.executionId === id && value.requestId === requestId && value.state === "pending");
    const execution = this.store.execution(id);
    if (
      !pending ||
      !execution ||
      !this.liveIds.has(id) ||
      execution.status !== "running" ||
      pending.attempt !== response.attempt ||
      pending.nativeTurnId !== response.nativeTurnId ||
      execution.attempts !== response.attempt ||
      execution.nativeTurnId !== response.nativeTurnId
    )
      throw new RuntimeServiceError("Request is stale or belongs to another execution attempt");
    if (response.decision && !["accept", "decline", "cancel"].includes(response.decision))
      throw new RuntimeServiceError("当前仅支持单次原生审批，不支持本会话或永久授权。", 400);
    const approval =
      pending.kind === "approval" ||
      ["tool.approval", "item/commandExecution/requestApproval", "item/fileChange/requestApproval"].includes(
        pending.method,
      );
    if (
      approval
        ? !response.decision || !!response.answers
        : !(pending.kind === "input" || ["user.questions", "item/tool/requestUserInput"].includes(pending.method)) ||
          !response.answers ||
          !!response.decision
    )
      throw new RuntimeServiceError("Response type does not match the pending request", 400);
    const params =
      pending.params && typeof pending.params === "object" ? (pending.params as Record<string, unknown>) : {};
    if (
      response.decision &&
      Array.isArray(params.availableDecisions) &&
      !params.availableDecisions.includes(response.decision)
    )
      throw new RuntimeServiceError("Decision is not available for this native request", 400);
    if (
      response.decision?.startsWith("accept") &&
      pending.method === "item/fileChange/requestApproval" &&
      params.grantRoot != null
    )
      throw new RuntimeServiceError("该申请涉及会话目录授权，当前尚不支持批准。", 409);
    const adapter = this.adapterForAgent(execution.agentId);
    try {
      adapter.validateResponse?.(id, requestId, response);
    } catch (error) {
      throw new RuntimeServiceError(this.safeMessage(id, error), 400);
    }
    this.commit(() =>
      this.store.transitionPending(id, requestId, ["pending"], "responding", {
        kind: approval ? "approval" : "input",
        ...(response.decision ? { decision: response.decision } : {}),
      }),
    );
    try {
      if (response.decision) await adapter.respondApproval(id, requestId, response.decision, response);
      else await adapter.respondUserInput(id, requestId, response.answers!, response);
    } catch (error) {
      if (error instanceof NativeActionRejected) {
        this.commit(() => this.store.transitionPending(id, requestId, ["responding"], "pending"));
        throw new RuntimeServiceError(this.safeMessage(id, error), 409);
      }
      this.commit(() => this.store.transitionPending(id, requestId, ["responding"], "unknown"));
      throw new RuntimeServiceError("回答发送结果未知，请核对执行状态，不要重复发送。", 502);
    }
    this.commit(() =>
      approval
        ? this.store.transitionPending(id, requestId, ["responding"], "submitted")
        : this.store.acceptInputResponse(id, requestId, response.attempt, response.nativeTurnId),
    );
  }

  /** Confirm all owned execution stops before the API/DB owner closes those resources. */
  async stopOwnedExecutions(detachRemotes = false): Promise<void> {
    if (detachRemotes) {
      if (!this.canDetachRemotes())
        throw new RuntimeShutdownError([new Error("Local owned shutdown is not confirmed")], false);
      await this.remotes.detachForExit();
      if (!this.canDetachRemotes()) throw new RuntimeShutdownError([new Error("Local shutdown proof changed")], false);
      this.remoteDetachAllowed = false;
      this.closing = true;
      this.nativeTransport.close();
      this.nativeExecution.seal();
      this.nativeSessionCache.close();
      await Promise.all([this.nativeCodex.close(), this.nativeClaude.close()]);
      await this.nativeExecution.drained();
      await this.nativeTransport.drained();
      await this.nativeManagement.drained();
      await this.workspaces.close();
      return;
    }
    this.remoteDetachAllowed = false;
    this.cron.seal();
    const bashStop = this.cron.closeBash().then(
      () => undefined,
      (error: unknown) => ({ error }),
    );
    this.titles.seal();
    if (this.browserTimer) clearTimeout(this.browserTimer);
    this.browserTimer = undefined;
    this.browsers.seal();
    const groupStop = this.groups.seal();
    for (const tools of [this.groupTools, this.browserTools, this.knowledgeTools]) tools.seal();
    this.closing = true;
    this.nativeTransport.close();
    this.nativeExecution.seal();
    this.nativeSessionCache.close();
    const failures: unknown[] = [];
    let nativeShutdownConfirmed = true;
    const nativeStop = Promise.all(
      [this.nativeCodex, this.nativeClaude].map((engine) =>
        engine.close().catch((error: unknown) => {
          nativeShutdownConfirmed = false;
          failures.push(error);
        }),
      ),
    );
    const bashFailure = await bashStop;
    if (bashFailure) failures.push(bashFailure.error);
    try {
      await this.engineDiagnostics.close();
    } catch (error) {
      failures.push(error);
    }
    await this.workspaces.close();
    try {
      await this.browsers.close();
    } catch (error) {
      failures.push(error);
    }
    try {
      await groupStop;
    } catch (error) {
      failures.push(error);
    }
    await nativeStop;
    if (nativeShutdownConfirmed) {
      await this.nativeExecution.drained();
      await this.nativeTransport.drained();
      await this.nativeManagement.drained();
    }
    const remoteStop = this.remotes.sealAndStop().then(
      () => undefined,
      (error) => error as unknown,
    );
    const cronShutdown = {
      store: this.store,
      runtime: this.runtime,
      write: <T>(operation: () => T) => this.write(operation),
      commit: (operation: () => RuntimeEventEnvelope | undefined) => this.commit(operation),
    };
    const ids = [...this.liveIds];
    for (const states of [["queued"], ["running", "retrying"]]) {
      for (const id of ids) {
        if (
          !states.includes(this.runtime.getExecution(id).status) ||
          this.runtime.heldByConfiguration(id) ||
          this.runtime.heldByManualPause(id)
        )
          continue;
        try {
          const before = this.store.execution(id)!;
          const continuation = this.store.browsers.forExecution(id);
          if (
            continuation &&
            before.attempts === 0 &&
            !before.nativeTurnId &&
            this.runtime.getExecution(id).status === "queued" &&
            !this.browsers.isSuppressed(continuation)
          ) {
            await this.runtime.cancel(id);
            this.commit(() =>
              this.store.browsers.atomic(() => {
                this.store.browsers.saveContinuation({ ...continuation, shutdownDeferred: true });
                return this.store.saveExecution({ ...before, status: "cancelled" });
              }),
            );
          } else if (!(await deferCronOnShutdown(cronShutdown, before))) await this.cancel(id);
        } catch (error) {
          failures.push(error);
        }
      }
    }
    // A native result can already be committed while its browser cleanup is
    // settling. Do not mistake that short durable/core boundary for a live stop.
    const settling = [...this.nativeCompletions]
      .filter(
        ([id, record]) =>
          record.coreTerminal || ["completed", "failed", "cancelled"].includes(this.store.execution(id)?.status ?? ""),
      )
      .map(([, record]) => record.completion);
    let settlementTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (!failures.length)
        await Promise.race([
          Promise.allSettled(settling),
          new Promise<never>((_resolve, reject) => {
            settlementTimer = setTimeout(
              () => reject(new RuntimeServiceError("原生执行的浏览器收尾尚未确认，服务保持可核对。", 503)),
              10000,
            );
          }),
        ]);
    } catch (error) {
      failures.push(error);
    } finally {
      if (settlementTimer) clearTimeout(settlementTimer);
    }
    const stillOwned = [...this.liveIds].some(
      (id) =>
        !["completed", "failed", "cancelled", "configuration-blocked"].includes(this.runtime.getExecution(id).status) &&
        !this.runtime.heldByConfiguration(id) &&
        !this.runtime.heldByManualPause(id),
    );
    if (stillOwned || this.titles.hasOwnedJobs)
      failures.push(new Error("Local owned process or persistence/lifecycle state is unconfirmed"));
    let localConfirmed = failures.length === 0 && !this.fault;
    const remoteFailure = await remoteStop;
    if (remoteFailure) failures.push(remoteFailure);
    if (!stillOwned)
      for (const tools of [this.groupTools, this.browserTools, this.knowledgeTools]) {
        try {
          await tools.close();
        } catch (error) {
          failures.push(error);
          localConfirmed = false;
        }
      }
    if (failures.length) {
      this.closing = false;
      this.remoteDetachAllowed = localConfirmed && !!remoteFailure;
      throw new RuntimeShutdownError(failures, this.canDetachRemotes());
    }
  }

  private canDetachRemotes() {
    return (
      this.remoteDetachAllowed &&
      !this.fault &&
      !this.titles.hasOwnedJobs &&
      !this.nativeCodex.hasOwnedAttempts &&
      !this.nativeClaude.hasOwnedAttempts &&
      ![...this.liveIds].some(
        (id) =>
          !["completed", "failed", "cancelled", "configuration-blocked"].includes(
            this.runtime.getExecution(id).status,
          ) &&
          !this.runtime.heldByConfiguration(id) &&
          !this.runtime.heldByManualPause(id),
      )
    );
  }

  private startDurable(request: EngineStartRequest, adapter: NativeAdapter) {
    return startDurable(
      {
        store: this.store,
        resources: this.resources,
        groupTools: this.groupTools,
        browserTools: this.browserTools,
        browsers: this.browsers,
        titles: this.titles,
        knowledge: this.knowledge,
        knowledgeTools: this.knowledgeTools,
        memory: this.memory,
        engineConfigurations: this.engineConfigurations,
        assertHealthy: () => this.assertHealthy(),
        executionConfiguration: (id) => this.executionConfiguration(id),
        commit: (work) => this.commit(work),
        safeFailure: (id, error) => this.safeFailure(id, error),
        persistFailure: (id, error) => this.persistFailure(id, error),
        trackNativeCompletion: (id, attempt, completion) => this.trackNativeCompletion(id, attempt, completion),
      },
      request,
      adapter,
    );
  }
  private trackNativeCompletion<T>(id: string, attempt: number, completion: Promise<T>): Promise<T> {
    const record = { completion, attempt, settled: false, coreTerminal: false };
    this.nativeCompletions.set(id, record);
    const settled = () => {
      record.settled = true;
      if (record.coreTerminal && this.nativeCompletions.get(id) === record) this.nativeCompletions.delete(id);
    };
    void completion.then(settled, settled);
    return completion;
  }
  private persistFailure(id: string, error: unknown): void {
    const current = this.store.execution(id)!;
    const retryable = error instanceof EngineFailure && error.safeToRetry && current.attempts <= 3;
    const status = error instanceof EngineOutcomeUnknown ? "unknown" : retryable ? "retrying" : "failed";
    this.commit(() => this.store.saveExecution({ ...current, status, error: this.safeMessage(id, error) }));
  }
  private assertHealthy(): void {
    if (this.fault)
      throw new RuntimeServiceError(
        "Runtime persistence/lifecycle is faulted; execution is disabled until state is reviewed",
        503,
      );
  }
  private assertWritable(): void {
    this.assertHealthy();
    if (this.closing) throw new RuntimeServiceError("Runtime is shutting down", 503);
  }
  private write<T>(operation: () => T): T {
    try {
      return operation();
    } catch (error) {
      this.fault = error;
      throw error;
    }
  }
  private retainedConfigurationVersions(): ReadonlySet<string> {
    const titleJobs = new Set(
      this.store
        .conversations()
        .flatMap(({ titleGeneration }) =>
          titleGeneration && !titleGeneration.stopConfirmed ? [titleGeneration.executionId] : [],
        ),
    );
    const retained = new Set(
      this.store
        .executions()
        .flatMap(({ id, configuration, status }) =>
          configuration && (titleJobs.has(id) || !["completed", "failed", "cancelled"].includes(status))
            ? [`${configuration.id}:${configuration.revision}`]
            : [],
        ),
    );
    const modelCheck = this.engineDiagnostics.activeConfiguration();
    if (modelCheck) retained.add(`${modelCheck.id}:${modelCheck.revision}`);
    return retained;
  }
  private pruneConfigurations(): void {
    try {
      this.engineConfigurations.store.prune();
    } catch {
      // Keep an unreadable/conflicting file untouched. A subsequent configuration write or startup rechecks it.
    }
  }
  private commit(operation: () => RuntimeEventEnvelope | undefined): void {
    const persisted = this.write(operation);
    if (!persisted) return;
    const event = this.write(() => this.projectEvent(persisted));
    const change = event.event;
    if (
      (change.type === "execution.stored" &&
        change.execution.configuration &&
        ["completed", "failed", "cancelled"].includes(change.execution.status)) ||
      (change.type === "conversation.updated" && change.conversation.titleGeneration?.stopConfirmed)
    )
      this.pruneConfigurations();
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        /* Observation is outside the commit. */
      }
    }
  }
}

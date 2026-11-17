import { ConversationTitles } from "./conversation-titles.js";
import { nativeTitleEngine, type TitleEngineFactory } from "./title-engine.js";
import { isAbsolute } from "node:path";
import { realpath, stat } from "node:fs/promises";
import { WorkbenchSettings } from "./workbench-preferences.js";
import { reimportChatgptMessage } from "./engine-configuration/chatgpt-auth.js";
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
  type AgentFileWrite,
  type Conversation,
  type EngineAdapter,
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
  BeforeStartCancellation,
} from "@cwb/runtime-core";
import { randomUUID } from "node:crypto";
import { AgentFiles, AgentFileConflict, contentHash, agentDocumentLimit } from "./agent-files.js";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { LocalCodexAdapter, type LocalCodexOptions } from "@cwb/codex-runtime";
import { LocalClaudeAdapter, type LocalClaudeOptions, type ClaudePendingRequest } from "@cwb/claude-runtime";

import { RuntimeServiceError } from "./service-errors.js";
import { KnowledgeService } from "./knowledge-service.js";
import { resolve, join } from "node:path";
import { EngineConfigurationService } from "./engine-configuration/service.js";
import {
  EngineConfigurationError,
  type CodexConfiguration,
  type EngineConfiguration,
} from "./engine-configuration/types.js";
import {
  agentNativeHome,
  ownedEnvironment,
  sanitizedEngineEnvironment,
  prepareOwnedHome,
  redact,
  SecretOutput,
} from "./engine-configuration/launch.js";
import { readMarkdown } from "./markdown-files.js";
import { CronService } from "./cron/service.js";
import { CronActionRegistry } from "./cron/actions.js";
import { ResourceService } from "./resources/service.js";
import { GroupWorkerService } from "./groups/worker.js";
import { BrowserTools } from "./browser/tools.js";
import { WorkspaceService } from "./workspaces/service.js";
import { ProjectService } from "./projects/service.js";
import { GroupTools } from "./groups/tools.js";
import { GroupService } from "./groups/service.js";
import { ResourceError } from "./resources/mcp-definition.js";
import { BrowserService } from "./browser/service.js";
import { normalizeTrace } from "./traces.js";
import { isNativeTraceObservation, traceIdentityText, type NativeTraceObservation } from "@cwb/runtime-core";
export { RuntimeServiceError };
export interface RuntimeServiceOptions {
  store: RuntimeStorage;
  titleFactory?: TitleEngineFactory;
  titleTimeoutMs?: number;
  executable?: string;
  claudeExecutable?: string;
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
  readonly projects: ProjectService;
  readonly workspaces: WorkspaceService;
  readonly cron: CronService;
  readonly groups: GroupService;
  readonly groupWorkers: GroupWorkerService;
  readonly groupTools: GroupTools;
  readonly browserTools: BrowserTools;
  readonly engineConfigurations: EngineConfigurationService;
  readonly resources: ResourceService;
  readonly remotes: RemoteHostService;
  readonly browsers: BrowserService;
  private readonly codexHomeDirectory: string;
  private readonly claudeHomeDirectory: string;
  private readonly runtime: Runtime;
  private readonly files: AgentFiles;
  private readonly documentErrors = new Map<string, string>();
  private readonly adapters = new Map<string, NativeAdapter>();
  private readonly available = new Set<string>();
  private readonly listeners = new Set<(event: RuntimeEventEnvelope) => void>();
  private readonly liveIds = new Set<string>();
  private browserTimer?: ReturnType<typeof setTimeout>;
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
    this.preferences = new WorkbenchSettings(
      this.store,
      resolve(options.agentDataDirectory, ".."),
      (id) => this.store.agents().find((agent) => agent.id === id),
      (engine) => this.available.has(engine),
    );
    this.remotes = new RemoteHostService(options.remoteDirectory ?? resolve(options.agentDataDirectory, "../remotes"));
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
          this.store
            .executions()
            .some(
              (execution) =>
                execution.configuration?.id === id && !["completed", "failed", "cancelled"].includes(execution.status),
            )
        )
          throw new EngineConfigurationError("配置仍被 Agent 或未完成执行引用，不能删除。", 409);
      },
    );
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
    this.workspaces = new WorkspaceService(
      () => this.conversationProjection(),
      (id, after, limit) => this.store.workspaceToolEvents(id, after, limit),
    );
    this.groupTools = new GroupTools({
      store: this.store,
      directory: resolve(options.agentDataDirectory, "../group-tools"),
      assertWritable: () => this.assertWritable(),
      write: (operation) => this.write(operation),
    });
    this.files = new AgentFiles(options.agentDataDirectory);
    for (const agent of this.store.agents()) {
      try {
        this.files.ensure(agent.id);
      } catch (error) {
        this.documentErrors.set(agent.id, error instanceof Error ? error.message : "Agent文件不可读取");
      }
    }
    for (const pending of this.store.fileWrites().filter((item) => item.state === "pending")) {
      let hash: string;
      try {
        hash = this.files.read(pending.agentId, pending.field).hash;
      } catch (error) {
        this.documentErrors.set(pending.agentId, error instanceof Error ? error.message : "Agent文件需要检查");
        continue;
      }
      this.store.finishFileWrite({
        ...pending,
        state: hash === pending.afterHash ? "applied" : hash === pending.beforeHash ? "not_applied" : "conflict",
      });
    }
    this.store.recover();
    this.runtime = new Runtime({
      onEvent: (event) => {
        if (
          event.type === "execution.updated" &&
          ["completed", "failed", "cancelled"].includes(event.execution.status)
        ) {
          const record = this.nativeCompletions.get(event.execution.id);
          if (record?.attempt === event.execution.attempts) {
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
        try {
          this.executionConfiguration(execution.id);
        } catch (error) {
          this.commit(() =>
            this.store.saveExecution({
              ...this.store.execution(execution.id)!,
              status: "failed",
              error: "Agent 未选择可用的应用配置，请重新配置后继续。",
            }),
          );
          throw error;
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
      executable: options.executable ?? "",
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
      onReasoningEffortResolved: async (id, effort) => {
        const current = this.store.execution(id)!;
        if (current.resolvedReasoningEffort && current.resolvedReasoningEffort !== effort)
          throw new EngineFailure("执行的已冻结推理档位不匹配，尚未提交新回合。");
        if (!current.resolvedReasoningEffort)
          this.commit(() => this.store.saveExecution({ ...current, resolvedReasoningEffort: effort }));
      },
      prepareInspection: (conversationId, nativeTurnId) => {
        const execution = this.store
          .executions()
          .find((value) => value.conversationId === conversationId && value.nativeTurnId === nativeTurnId);
        if (!execution?.configuration)
          throw new EngineConfigurationError("缺少应用配置版本，不能核对旧版原生会话。", 409);
        const profile = this.engineConfigurations.store.resolve(
            execution.configuration.id,
            execution.configuration.revision,
          ),
          home = agentNativeHome(this.codexHomeDirectory, execution.agentId, false);
        if (profile.engine !== "codex") throw new EngineConfigurationError("核对引擎不匹配。", 409);
        readMarkdown(join(home, "config.toml"));
        return {
          environment: ownedEnvironment(home, profile, this.engineConfigurations.store.secretValues()),
          model: profile.model,
          reasoningEffort: profile.reasoningEffort,
        };
      },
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
      onTurnStarted: async (id, _nativeThreadId, nativeTurnId) =>
        this.commit(() => this.store.bindNativeTurn(id, nativeTurnId)),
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
    if (options.adapterFactory || (options.executable && process.platform !== "win32")) {
      this.adapters.set("codex", options.adapterFactory?.(callbacks) ?? new LocalCodexAdapter(callbacks));
      this.available.add("codex");
    }
    if (options.claudeExecutable && process.platform !== "win32") {
      const claude: LocalClaudeOptions = {
        executable: options.claudeExecutable,
        sessions: callbacks.sessions,
        beforeTurn: callbacks.beforeTurn,
        onTurnStarted: callbacks.onTurnStarted!,
        onRequestResolved: callbacks.onRequestResolved,
        onLifecycleError: callbacks.onLifecycleError,
        onToolCompleted: callbacks.onToolCompleted,
        onTrace: callbacks.onTrace,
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
      this.available.add("claude");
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
    for (const agent of this.store.agents()) this.runtime.createAgent(agent);
    for (const conversation of this.store.conversations()) this.runtime.createConversation(conversation);
    this.titles = new ConversationTitles({
      store: this.store,
      timeoutMs: options.titleTimeoutMs,
      factory:
        options.titleFactory ??
        nativeTitleEngine({
          codexExecutable: options.executable,
          claudeExecutable: options.claudeExecutable,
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
    const registry = new CronActionRegistry();
    registry.register({
      type: "agent.message",
      retryOwner: "runtime",
      validate: (payload) => {
        if (
          typeof payload.conversationId !== "string" ||
          typeof payload.input !== "string" ||
          !payload.input.trim() ||
          payload.input.length > 1_000_000 ||
          Object.keys(payload).some((key) => !["conversationId", "input"].includes(key))
        )
          throw new RuntimeServiceError("Agent 定时动作需要已有会话与非空消息", 400);
        if (!this.store.conversations().some((item) => item.id === payload.conversationId))
          throw new RuntimeServiceError("绑定会话不存在", 404);
        if (
          this.store.groups.conversation(payload.conversationId) ||
          this.store.groups.workerConversation(payload.conversationId)
        )
          throw new RuntimeServiceError("群专用会话不能绑定普通定时消息，请通过群消息分派。", 409);
      },
      canDispatch: (run) => {
        this.assertWritable();
        const conversation = this.store.conversations().find((item) => item.id === run.action.payload.conversationId)!;
        this.agentConfiguration(conversation.agentId);
        return !this.store.hasUnknown(conversation.agentId);
      },
      inspect: (run) => {
        const execution = this.store.execution(run.executionId);
        if (!execution) return { state: "absent" };
        if (
          execution.attempts === 0 &&
          (execution.status === "paused" || (execution.status === "cancelled" && run.shutdownDeferred))
        )
          return { state: "deferred" };
        if (["queued", "running", "retrying", "paused"].includes(execution.status)) return { state: "active" };
        return { state: execution.status as "completed" | "failed" | "cancelled" | "unknown", error: execution.error };
      },
      dispatch: (run) => {
        const request = {
          id: run.executionId,
          conversationId: run.action.payload.conversationId as string,
          input: run.action.payload.input as string,
        };
        const previous = this.store.execution(run.executionId);
        if (!previous) this.submit(request);
        else {
          if (
            previous.attempts !== 0 ||
            !(previous.status === "paused" || (previous.status === "cancelled" && run.shutdownDeferred))
          )
            throw new RuntimeServiceError("该执行不满足安全未开始恢复条件");
          this.assertWritable();
          if (
            this.liveIds.has(previous.id) &&
            !["failed", "cancelled"].includes(this.runtime.getExecution(previous.id).status)
          )
            throw new RuntimeServiceError("未开始执行仍在收尾，请稍后核对");
          this.commit(() => this.store.resumeCronExecution({ ...previous, status: "queued", error: undefined }, run));
          if (this.liveIds.has(previous.id)) this.runtime.resumeUnstarted(previous.id);
          else {
            this.liveIds.add(previous.id);
            this.runtime.submit(request);
          }
        }
      },
    });
    this.cron = new CronService({
      store: this.store,
      registry,
      assertWritable: () => this.assertWritable(),
      write: (operation) => this.write(operation),
    });
    this.groupWorkers = new GroupWorkerService({
      store: this.store,
      write: (operation) => this.write(operation),
      assertWritable: () => this.assertWritable(),
      create: (binding) => this.createWorkerBinding(binding),
      admit: (binding, receipt, input) => this.admitWorkerDelivery(binding, receipt, input),
    });
    this.groups = new GroupService({
      store: this.store,
      enabled: options.groupCoordinator,
      remotes: this.remotes,
      fault: (error) => {
        this.fault = error;
      },
      assertWritable: () => this.assertWritable(),
      write: (operation) => this.write(operation),
      create: (input, group, members) => {
        this.assertWritable();
        if (
          new Set(input.members.map((m) => m.id)).size !== members.length ||
          new Set(input.members.map((m) => m.agentId)).size !== members.length ||
          new Set(input.members.map((m) => m.conversationId)).size !== members.length
        )
          throw new RuntimeServiceError("群成员和专用会话不可重复。", 400);
        const conversations = input.members.map((member) => {
          if (!this.store.agents().some((agent) => agent.id === member.agentId))
            throw new RuntimeServiceError("Agent 不存在。", 404);
          if (
            this.store.groups.member(member.id) ||
            this.store.conversations().some((c) => c.id === member.conversationId)
          )
            throw new RuntimeServiceError("群成员或会话身份已使用，不可复用个人会话。", 409);
          const prompt = this.agentDocuments(member.agentId).prompt;
          return {
            id: member.conversationId,
            agentId: member.agentId,
            cwd: member.cwd,
            title: `${input.name} · 群会话`,
            promptSnapshot: { hash: prompt.hash, text: prompt.text },
          };
        });
        const events: RuntimeEventEnvelope[] = [];
        this.write(() =>
          this.store.groups.atomic(() => {
            for (const conversation of conversations) events.push(this.store.createConversation(conversation));
            this.store.groups.create(group, members);
          }),
        );
        this.write(() => {
          for (const conversation of conversations) this.runtime.createConversation(conversation);
        });
        for (const event of events) this.commit(() => event);
      },
      admit: (delivery) => this.admitGroupDelivery(delivery),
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
      freezeHumanHandoff: (agentId) => this.freezeHumanHandoff(agentId),
      humanReady: () => this.drainHumanHandoffs(),
    });
    this.browserTools = new BrowserTools({
      store: this.store,
      directory: resolve(options.agentDataDirectory, "../browser-tools"),
      browsers: this.browsers,
      assertWritable: () => this.assertWritable(),
      write: (operation) => this.write(operation),
      active: (id, attempt) =>
        this.liveIds.has(id) &&
        this.runtime.getExecution(id).status === "running" &&
        this.store.execution(id)?.attempts === attempt,
    });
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
  private freezeHumanHandoff(agentId: string): NonNullable<import("@cwb/runtime-core").BrowserHumanSession["handoff"]> {
    const executions = this.store.executions().filter((e) => e.agentId === agentId);
    const running = executions.find((e) => e.status === "running" && this.liveIds.has(e.id));
    // Durable insertion order defines recent use; untouched private conversations fall back to creation order.
    const execution = running ?? executions.at(-1);
    const conversation = execution
      ? this.store.conversations().find((c) => c.id === execution.conversationId)
      : this.store
          .conversations()
          .filter(
            (c) =>
              c.agentId === agentId &&
              !this.store.groups.conversation(c.id) &&
              !this.store.groups.workerConversation(c.id),
          )
          .at(-1);
    const member = conversation && this.store.groups.conversation(conversation.id);
    const source =
      member &&
      this.store.groups
        .deliveries(member.groupId)
        .filter((d) => d.memberId === member.id && d.executionId === execution?.id)
        .at(-1);
    return {
      executionId: randomUUID(),
      ...(conversation && !this.store.groups.workerConversation(conversation.id) && (!member || source)
        ? { conversationId: conversation.id }
        : {}),
      ...(source ? { groupDeliveryId: randomUUID(), sourceDeliveryId: source.id } : {}),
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
        const member = source && this.store.groups.member(source.memberId);
        if (
          !source ||
          !member ||
          member.remote ||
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
                notice: "人工接管已完成。这是应用系统通知，请重新读取浏览器状态后继续原任务。",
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
          ...this.groupTools.secrets(execution.id),
          ...this.browserTools.secrets(execution.id),
        ];
      const normalized = normalizeTrace(
        observation,
        { conversationId: execution.conversationId, agentId: execution.agentId },
        (text) =>
          new SecretOutput([
            ...secrets,
            ...(profile.authentication.kind === "api-key"
              ? [profile.authentication.key]
              : profile.authentication.kind === "chatgpt"
                ? [profile.authentication.accessToken]
                : []),
          ]).push(text, observation.state === "completed" || observation.state === "failed"),
      );
      return this.store.traces.save(normalized, observation.eventId);
    });
  }
  tracePage(
    conversationId: string,
    query: { executionId?: string; after?: number; limit?: number; through?: number } = {},
  ) {
    if (
      !traceIdentityText(conversationId) ||
      !query ||
      typeof query !== "object" ||
      Array.isArray(query) ||
      Object.keys(query).some((key) => !["executionId", "after", "limit", "through"].includes(key)) ||
      (query.executionId !== undefined && !traceIdentityText(query.executionId))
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
    return this.store.traces.page(conversationId, query);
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
    return this.browserTools.compose(request, grouped.mcpServers, grouped.skills);
  }
  private executionConfiguration(id: string): EngineConfiguration {
    const execution = this.store.execution(id);
    if (!execution) throw new EngineConfigurationError("执行不存在。", 404);
    const profile = execution.configuration
      ? this.engineConfigurations.store.resolve(execution.configuration.id, execution.configuration.revision)
      : this.agentConfiguration(execution.agentId);
    if (profile.engine !== this.store.agents().find((agent) => agent.id === execution.agentId)?.engine)
      throw new EngineConfigurationError("执行与配置引擎不匹配。", 409);
    return profile;
  }
  private redactValue(id: string, value: unknown): unknown {
    if (typeof value === "string")
      return redact(value, this.executionConfiguration(id), [
        ...this.resources.secrets(this.store.execution(id)?.resources ?? []),
        ...this.groupTools.secrets(id),
        ...this.browserTools.secrets(id),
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
        ...this.groupTools.secrets(id),
        ...this.browserTools.secrets(id),
      ]);
    } catch {
      return "执行失败，请核对应用配置与执行状态。";
    }
  }
  private projectConversation({ purpose: _untrusted, ...conversation }: Conversation): Conversation {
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
    return this.store.conversations().map((conversation) => this.projectConversation(conversation));
  }
  private projectEvent(envelope: RuntimeEventEnvelope): RuntimeEventEnvelope {
    const event = envelope.event;
    return event.type === "conversation.created" || event.type === "conversation.updated"
      ? { ...envelope, event: { ...event, conversation: this.projectConversation(event.conversation) } }
      : envelope;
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
    const validId = (value: unknown): value is string =>
      typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some(
        (key) =>
          !["id", "agentId", "engine", "name", "configurationId", "setDefault", "expectedPreferencesRevision"].includes(
            key,
          ),
      ) ||
      !validId(input.id) ||
      !validId(input.agentId) ||
      !["codex", "claude"].includes(input.engine) ||
      typeof input.name !== "string" ||
      !input.name.trim() ||
      input.name.trim().length > 100 ||
      /[\x00-\x1f\x7f]/.test(input.name) ||
      (input.configurationId !== null && !validId(input.configurationId)) ||
      typeof input.setDefault !== "boolean" ||
      (input.setDefault
        ? !Number.isSafeInteger(input.expectedPreferencesRevision) || (input.expectedPreferencesRevision as number) < 0
        : input.expectedPreferencesRevision !== undefined)
    )
      throw new RuntimeServiceError("Agent 创建设置参数无效", 400);
    if (this.store.agentSetup(input.id) || this.store.agents().some((agent) => agent.id === input.agentId))
      throw new RuntimeServiceError("原 Agent 创建身份已存在，请只读核对", 409);
    if (!this.available.has(input.engine)) throw new RuntimeServiceError("执行引擎不可用", 409);
    if (input.configurationId !== null) {
      const profile = this.engineConfigurations.list().find((value) => value.id === input.configurationId);
      if (!profile || profile.engine !== input.engine) throw new RuntimeServiceError("引擎配置不存在或引擎不匹配", 409);
    }
    const current = input.setDefault ? this.workbenchPreferences() : undefined;
    if (current && current.revision !== input.expectedPreferencesRevision)
      throw new RuntimeServiceError("默认设置已改变，请读取并比较后创建", 409);
    const agent = { id: input.agentId, engine: input.engine, name: input.name.trim() };
    const preferences = current ? { ...current, revision: current.revision + 1, defaultAgentId: agent.id } : undefined;
    this.files.ensure(agent.id);
    this.commit(() => {
      const event = this.store.createAgentSetup({
        intent: input,
        agent,
        configurationId: input.configurationId,
        ...(preferences ? { preferences } : {}),
      });
      this.runtime.createAgent(agent);
      return event;
    });
    return this.agentSetupReceipt(input.id);
  }
  createAgent(agent: Agent): Agent {
    this.assertWritable();
    if (!this.available.has(agent.engine)) throw new RuntimeServiceError("Engine is not available", 400);
    if (this.store.agents().some((value) => value.id === agent.id))
      throw new RuntimeServiceError("Agent already exists");
    this.files.ensure(agent.id);
    this.commit(() => this.store.createAgent(agent));
    return this.runtime.createAgent(agent);
  }
  conversationStartReceipt(id: string): import("@cwb/runtime-core").ConversationStartReceipt {
    const record = this.store.conversationStart(id);
    if (!record) return { state: "not_found" };
    const execution = this.store.execution(record.request.executionId);
    const conversation = this.store.conversations().find((value) => value.id === record.request.conversationId);
    if (!execution || !conversation) throw new RuntimeServiceError("首消息记录需要核对", 503);
    return {
      state: "accepted",
      intent: { ...record.request, input: execution.input },
      resolved: record.resolved,
      conversation: this.projectConversation(conversation),
      execution,
    };
  }
  async startConversation(
    input: import("@cwb/runtime-core").ConversationStartInput,
  ): Promise<import("@cwb/runtime-core").ConversationStartReceipt> {
    this.assertWritable();
    const validId = (value: unknown): value is string =>
      typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some(
        (key) =>
          ![
            "id",
            "conversationId",
            "executionId",
            "agentId",
            "projectId",
            "cwd",
            "preferencesRevision",
            "input",
          ].includes(key),
      ) ||
      ![input.id, input.conversationId, input.executionId].every(validId) ||
      (input.agentId !== undefined && !validId(input.agentId)) ||
      (input.projectId !== undefined && !validId(input.projectId)) ||
      typeof input.input !== "string" ||
      !input.input.trim() ||
      input.input.length > 1_000_000 ||
      (input.preferencesRevision !== undefined &&
        (!Number.isSafeInteger(input.preferencesRevision) || input.preferencesRevision < 0))
    )
      throw new RuntimeServiceError("首消息参数无效", 400);
    if (this.store.browsers.forExecution(input.executionId)) throw new RuntimeServiceError("执行身份已被系统保留", 409);
    if (
      this.store.conversationStart(input.id) ||
      this.store.execution(input.executionId) ||
      this.store.conversations().some((value) => value.id === input.conversationId)
    )
      throw new RuntimeServiceError("原首消息身份已存在，请只读核对；不会再次创建或发送", 409);
    const defaults =
      !input.agentId || (!input.cwd && !input.projectId) || input.preferencesRevision !== undefined
        ? this.workbenchPreferences()
        : undefined;
    if (input.preferencesRevision !== undefined && input.preferencesRevision !== defaults?.revision)
      throw new RuntimeServiceError("默认设置已改变，请重新核对首消息的 Agent 和工作目录", 409);
    const agentId = input.agentId ?? defaults?.defaultAgentId;
    const agent = this.store.agents().find((value) => value.id === agentId);
    if (!agent || !this.available.has(agent.engine)) throw new RuntimeServiceError("请先设置可用的默认 Agent", 409);
    this.agentConfiguration(agent.id);
    if (this.store.hasUnknown(agent.id)) throw new RuntimeServiceError("Agent 尚有结果未知的执行，请先核对", 409);
    const project = input.projectId ? this.projects.read(input.projectId) : undefined;
    const requestedCwd = input.cwd ?? project?.cwd ?? defaults?.defaultCwd;
    if (
      typeof requestedCwd !== "string" ||
      !isAbsolute(requestedCwd) ||
      requestedCwd.length > 4096 ||
      /[\0\r\n]/.test(requestedCwd)
    )
      throw new RuntimeServiceError("工作目录必须是执行设备上的绝对目录", 400);
    let cwd: string;
    try {
      cwd = await realpath(requestedCwd);
      if (!(await stat(cwd)).isDirectory()) throw Error();
    } catch {
      throw new RuntimeServiceError("工作目录不存在或不可访问", 400);
    }
    this.assertWritable();
    if (project && this.projects.read(project.id).revision !== project.revision)
      throw new RuntimeServiceError("项目默认目录已改变，请重新核对", 409);
    if (defaults && this.workbenchPreferences().revision !== defaults.revision)
      throw new RuntimeServiceError("默认设置已改变，请重新核对", 409);
    // No IO or await after this preflight: all durable rows commit together before core scheduling.
    if (
      this.store.conversationStart(input.id) ||
      this.store.execution(input.executionId) ||
      this.store.conversations().some((value) => value.id === input.conversationId)
    )
      throw new RuntimeServiceError("首消息身份已存在，请只读核对", 409);
    if (this.store.hasUnknown(agent.id)) throw new RuntimeServiceError("Agent 尚有结果未知的执行，请先核对", 409);
    this.agentConfiguration(agent.id);
    const prompt = this.agentDocuments(agent.id).prompt;
    const conversation: Conversation = {
      id: input.conversationId,
      agentId: agent.id,
      cwd,
      ...(project ? { projectId: project.id } : {}),
      title:
        Array.from(
          input.input
            .trim()
            .replace(/[\x00-\x1f\x7f]/g, " ")
            .replace(/\s+/g, " ")
            .trim(),
        )
          .slice(0, 40)
          .join("") || "新会话",
      titleRevision: 0,
      titleSource: "provisional",
      promptSnapshot: { hash: prompt.hash, text: prompt.text },
    };
    const execution: Execution = {
      id: input.executionId,
      conversationId: conversation.id,
      agentId: agent.id,
      input: input.input,
      status: "queued",
      attempts: 0,
    };
    const { input: _message, ...request } = input;
    const resolved = {
      id: conversation.id,
      agentId: conversation.agentId,
      cwd: conversation.cwd,
      title: conversation.title,
      ...(conversation.projectId ? { projectId: conversation.projectId } : {}),
    };
    const events = this.write(() => this.store.createConversationStart({ request, resolved }, conversation, execution));
    this.write(() => this.runtime.createConversation(conversation));
    for (const event of events) this.commit(() => event);
    this.liveIds.add(execution.id);
    this.write(() =>
      this.runtime.submit({ id: execution.id, conversationId: conversation.id, input: execution.input }),
    );
    return this.conversationStartReceipt(input.id);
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
  createConversation(conversation: Conversation): Conversation {
    this.assertWritable();
    if (conversation.projectId) {
      this.projects.read(conversation.projectId);
      if (conversation.purpose) throw new RuntimeServiceError("群会话不能作为项目私有会话创建。", 409);
    }
    if (!this.store.agents().some((value) => value.id === conversation.agentId))
      throw new RuntimeServiceError("Agent does not exist", 404);
    if (this.store.conversations().some((value) => value.id === conversation.id))
      throw new RuntimeServiceError("Conversation already exists");
    const prompt = this.agentDocuments(conversation.agentId).prompt;
    const frozen = { ...conversation, promptSnapshot: { hash: prompt.hash, text: prompt.text } };
    this.commit(() => this.store.createConversation(frozen));
    return this.runtime.createConversation(frozen);
  }
  agentDocuments(agentId: string) {
    if (!this.store.agents().some((item) => item.id === agentId))
      throw new RuntimeServiceError("Agent does not exist", 404);
    try {
      const result = {
        agentId,
        prompt: this.files.read(agentId, "prompt"),
        memory: this.files.read(agentId, "memory"),
        paths: this.files.paths(agentId),
        writes: this.store.fileWrites(agentId).filter((item) => item.state !== "applied"),
      };
      this.documentErrors.delete(agentId);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Agent文件不可读取";
      this.documentErrors.set(agentId, message);
      throw new RuntimeServiceError(message, 422);
    }
  }

  saveAgentDocument(agentId: string, field: AgentDocumentField, expectedHash: string, text: string) {
    this.assertWritable();
    this.agentDocuments(agentId);
    if (Buffer.byteLength(text, "utf8") > agentDocumentLimit)
      throw new RuntimeServiceError("Document exceeds size limit", 400);
    if (this.files.read(agentId, field).hash !== expectedHash)
      throw new RuntimeServiceError("文件已变化，请重新读取并比较后保存。", 409);
    const intent: AgentFileWrite = {
      id: randomUUID(),
      agentId,
      field,
      beforeHash: expectedHash,
      afterHash: contentHash(text),
      state: "pending",
    };
    this.write(() => this.store.createFileWrite(intent));
    try {
      const saved = this.files.save(agentId, field, expectedHash, text);
      this.write(() => this.store.finishFileWrite({ ...intent, state: "applied" }));
      return saved;
    } catch (error) {
      if (error instanceof AgentFileConflict) {
        this.write(() => this.store.finishFileWrite({ ...intent, state: "conflict" }));
        throw new RuntimeServiceError(error.message, 409);
      }
      this.fault = error;
      throw error;
    }
  }
  changeDirectory(conversationId: string, cwd: string): Conversation {
    if (this.store.groups.workerConversation(conversationId))
      throw new RuntimeServiceError("群worker会话不可通过普通接口切换目录。", 409);
    this.assertWritable();
    const conversation = this.store.conversations().find((item) => item.id === conversationId);
    if (!conversation) throw new RuntimeServiceError("Conversation does not exist", 404);
    if (
      this.store
        .executions()
        .some(
          (item) =>
            item.conversationId === conversationId && !["completed", "failed", "cancelled"].includes(item.status),
        )
    )
      throw new RuntimeServiceError("Wait until unfinished executions have ended before changing directory");
    try {
      this.runtime.validateDirectoryChange(conversationId);
    } catch (error) {
      throw new RuntimeServiceError(error instanceof Error ? error.message : "Directory change unavailable");
    }
    const updated = { ...conversation, cwd };
    let value!: Conversation;
    this.commit(() => {
      const event = this.store.updateConversation(updated);
      // No observer may enqueue work between durable update and core projection.
      value = this.runtime.changeDirectory(conversationId, cwd);
      this.workspaces.invalidate(conversationId);
      return event;
    });
    return value;
  }
  private createWorkerBinding(binding: GroupWorkerBinding) {
    this.assertWritable();
    if (!this.store.agents().some((agent) => agent.id === binding.agentId))
      throw new RuntimeServiceError("远端 Agent 不存在。", 404);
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
    const event = this.write(() =>
      this.store.groups.atomic(() => {
        const event = this.store.createExecution({
          ...request,
          agentId: binding.agentId,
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
    const member = this.store.groups.member(delivery.memberId);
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
  submit(request: { id: string; conversationId: string; input: string }): StoredExecution {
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
    this.agentConfiguration(conversation.agentId);
    if (this.store.hasUnknown(conversation.agentId))
      throw new RuntimeServiceError("Agent has an unknown previous execution; reconcile before executing again");
    if (this.store.execution(request.id)) throw new RuntimeServiceError("Execution already exists");
    const execution: Execution = { ...request, agentId: conversation.agentId, status: "queued", attempts: 0 };
    this.commit(() => this.store.createExecution(execution));
    this.liveIds.add(execution.id);
    this.runtime.submit(request);
    return this.store.execution(execution.id)!;
  }
  async steer(input: {
    id: string;
    conversationId: string;
    executionId: string;
    attempt: number;
    nativeTurnId: string;
    input: string;
  }): Promise<StoredSteering> {
    if (
      this.store.groups.conversation(input.conversationId) ||
      this.store.groups.workerConversation(input.conversationId)
    )
      throw new RuntimeServiceError("群专用会话不接受私聊插话。", 409);
    const existing = this.store.steering().find((item) => item.id === input.id);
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
                ...this.groupTools.secrets(id),
                ...this.browserTools.secrets(id),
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
    this.commit(() => this.store.transitionPending(id, requestId, ["responding"], "submitted"));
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
      await this.workspaces.close();
      return;
    }
    this.remoteDetachAllowed = false;
    this.cron.seal();
    this.titles.seal();
    if (this.browserTimer) clearTimeout(this.browserTimer);
    this.browserTimer = undefined;
    this.browsers.seal();
    const groupStop = this.groups.seal();
    this.groupTools.seal();
    this.browserTools.seal();
    this.closing = true;
    const failures: unknown[] = [];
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
    const remoteStop = this.remotes.sealAndStop().then(
      () => undefined,
      (error) => error as unknown,
    );
    const ids = [...this.liveIds];
    for (const states of [["queued"], ["running", "retrying"]]) {
      for (const id of ids) {
        if (!states.includes(this.runtime.getExecution(id).status)) continue;
        try {
          const before = this.store.execution(id)!;
          const cronRun = this.store.cronRunForExecution(id);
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
          } else if (cronRun && before.attempts === 0 && this.runtime.getExecution(id).status === "queued") {
            await this.runtime.cancel(id);
            if (this.runtime.getExecution(id).status !== "cancelled")
              throw new RuntimeServiceError("未开始执行未确认停止");
            this.commit(() => this.store.saveExecution({ ...before, status: "cancelled" }, cronRun));
          } else await this.cancel(id);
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
      (id) => !["completed", "failed", "cancelled"].includes(this.runtime.getExecution(id).status),
    );
    if (stillOwned || this.titles.hasOwnedJobs)
      failures.push(new Error("Local owned process or persistence/lifecycle state is unconfirmed"));
    let localConfirmed = failures.length === 0 && !this.fault;
    const remoteFailure = await remoteStop;
    if (remoteFailure) failures.push(remoteFailure);
    if (!stillOwned) {
      try {
        await this.groupTools.close();
      } catch (error) {
        failures.push(error);
        localConfirmed = false;
      }
      try {
        await this.browserTools.close();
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
      ![...this.liveIds].some(
        (id) => !["completed", "failed", "cancelled"].includes(this.runtime.getExecution(id).status),
      )
    );
  }

  private startDurable(request: EngineStartRequest, adapter: NativeAdapter) {
    this.assertHealthy();
    if (this.store.hasUnknown(request.execution.agentId)) throw new RuntimeServiceError("Agent requires review");
    let profile: EngineConfiguration;
    let resources: ReturnType<ResourceService["freeze"]>;
    try {
      profile = this.executionConfiguration(request.execution.id);
      if (
        profile.authentication.kind === "chatgpt" &&
        (profile.authentication.expiresAt <= Date.now() ||
          this.engineConfigurations.store.invalidated(profile.id, profile.revision))
      )
        throw new EngineConfigurationError(reimportChatgptMessage, 422);
      resources = this.resources.freeze(
        request.execution.agentId,
        this.store.execution(request.execution.id)?.resources,
        request.execution.id,
      );
      this.groupTools.prepare(request);
      this.browserTools.prepare(request);
    } catch (error) {
      this.groupTools.release(request.execution.id, request.execution.attempts);
      this.browserTools.release(request.execution.id, request.execution.attempts);
      const failure = new EngineFailure(
        error instanceof ResourceError || error instanceof EngineConfigurationError
          ? error.message
          : "应用引擎或资源配置不可用，尚未启动原生执行。",
        false,
      );
      this.commit(() =>
        this.store.saveExecution({
          ...this.store.execution(request.execution.id)!,
          status: "failed",
          error: failure.message,
        }),
      );
      throw failure;
    }
    const resourceSecrets = [
      ...this.resources.secrets(resources),
      ...this.groupTools.secrets(request.execution.id),
      ...this.browserTools.secrets(request.execution.id),
    ];
    const output = new SecretOutput([
      ...(profile.authentication.kind === "api-key"
        ? [profile.authentication.key]
        : profile.authentication.kind === "chatgpt"
          ? [profile.authentication.accessToken]
          : []),
      ...resourceSecrets,
    ]);
    this.commit(() =>
      this.store.saveExecution({
        ...this.store.execution(request.execution.id)!,
        configuration: { id: profile.id, revision: profile.revision },
        resources,
        status: "running",
        attempts: request.execution.attempts,
        error: undefined,
      }),
    );
    let handle;
    try {
      handle = adapter.start({
        ...request,
        emitOutput: (text) => {
          const safe = output.push(text);
          if (safe) {
            this.commit(() => this.store.appendOutput(request.execution.id, safe));
            request.emitOutput(safe);
          }
        },
      });
    } catch (error) {
      const safe = this.safeFailure(request.execution.id, error);
      this.persistFailure(request.execution.id, safe);
      this.groupTools.release(request.execution.id, request.execution.attempts);
      this.browserTools.release(request.execution.id, request.execution.attempts);
      throw safe;
    }
    let browserSettledEarly = false;
    return {
      cancel: async () => {
        this.groupTools.revoke(request.execution.id);
        let revocationError: unknown;
        try {
          this.browserTools.revoke(request.execution.id);
        } catch (error) {
          revocationError = error;
        }
        const stopped = await Promise.allSettled([Promise.resolve().then(() => handle.cancel())]);
        if (revocationError || stopped[0]?.status === "rejected")
          throw new RuntimeServiceError("原生执行或浏览器取消收尾尚未确认。", 503);
      },
      completion: this.trackNativeCompletion(
        request.execution.id,
        request.execution.attempts,
        handle.completion
          .then(
            async (result) => {
              const tail = output.push("", true);
              if (tail) {
                this.commit(() => this.store.appendOutput(request.execution.id, tail));
                request.emitOutput(tail);
              }
              const safeResult = {
                ...result,
                ...(result.output !== undefined ? { output: redact(result.output, profile, resourceSecrets) } : {}),
              };
              if (
                !result.cancelled &&
                this.titles.shouldGenerate(this.store.execution(request.execution.id)!, safeResult.output ?? "")
              ) {
                this.groupTools.release(request.execution.id, request.execution.attempts);
                this.browserTools.release(request.execution.id, request.execution.attempts);
                await this.browsers.executionEnded(request.execution.id, request.execution.attempts);
                browserSettledEarly = true;
                this.commit(() =>
                  this.store.saveExecution({
                    ...this.store.execution(request.execution.id)!,
                    output: safeResult.output,
                  }),
                );
                await this.titles.generate(
                  this.store.execution(request.execution.id)!,
                  profile,
                  safeResult.output ?? "",
                  [...resourceSecrets, ...this.engineConfigurations.store.secretValues(), ...this.resources.secrets()],
                );
              }
              this.commit(() =>
                this.store.saveExecution({
                  ...this.store.execution(request.execution.id)!,
                  status: result.cancelled ? "cancelled" : "completed",
                  output: safeResult.output,
                  error: undefined,
                }),
              );
              this.groupTools.release(request.execution.id, request.execution.attempts);
              this.browserTools.release(request.execution.id, request.execution.attempts);
              return safeResult;
            },
            (error) => {
              const tail = output.push("", true);
              if (tail) {
                this.commit(() => this.store.appendOutput(request.execution.id, tail));
                request.emitOutput(tail);
              }
              const safe = this.safeFailure(request.execution.id, error);
              this.persistFailure(request.execution.id, safe);
              this.groupTools.release(request.execution.id, request.execution.attempts);
              this.browserTools.release(request.execution.id, request.execution.attempts);
              throw safe;
            },
          )
          .finally(() =>
            browserSettledEarly
              ? undefined
              : this.browsers.executionEnded(request.execution.id, request.execution.attempts),
          ),
      ),
    };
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
  private commit(operation: () => RuntimeEventEnvelope | undefined): void {
    const persisted = this.write(operation);
    if (!persisted) return;
    const event = this.write(() => this.projectEvent(persisted));
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        /* Observation is outside the commit. */
      }
    }
  }
}

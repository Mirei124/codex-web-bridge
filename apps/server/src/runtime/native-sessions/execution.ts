import type { ConversationImageData } from "@cwb/runtime-core";
import { createHash } from "node:crypto";
import { LocalCodexAdapter, CodexNativeWriterBusy, type CodexPendingRequest } from "@cwb/codex-runtime";
import {
  ClaudeNativeAuthenticationError,
  ClaudeNativePreferencesRejected,
  LocalClaudeAdapter,
  type ClaudePendingRequest,
} from "@cwb/claude-runtime";
import {
  EngineOutcomeUnknown,
  NativeSkillUnavailable,
  parseNativeCommand,
  type EngineExecution,
  type NativeApprovalDecision,
  type NativeClaudePermission,
  type NativeCodexSettings,
  type NativeModelPreferences,
  type NativeSessionAssociation,
  type NativeSessionEngine,
  type NativeSessionCacheTarget,
  type NativeSessionSource,
  type NativeUserAnswers,
  type Project,
} from "@cwb/runtime-core";
import { selectRuntimeDirectory } from "../directories.js";
import { RuntimeServiceError } from "../service-errors.js";
import type { NativeSessionCacheService } from "./cache.js";
import type { NativeHistoryService } from "./history.js";
import { NativeEndpointChanged, selectNativePreferences, type NativeSessionPreferences } from "./preferences.js";
import type { NativeSessionService } from "./service.js";

interface UserTurn {
  readonly requestId: string;
  readonly input: string;
  readonly preferences?: NativeModelPreferences;
  readonly permissionMode?: NativeClaudePermission;
  readonly confirmDangerous?: true;
  readonly skillId?: string;
  readonly images?: ConversationImageData[];
}
type NewTurn = UserTurn & { readonly cwd: string; readonly projectId: string | null };
type AssociatedTurn = UserTurn & NativeSessionCacheTarget;
export type NativeTurnResult = {
  readonly state: "completed" | "cancelled" | "failed" | "read-only" | "unknown";
  readonly association?: NativeSessionAssociation;
  readonly native?: {
    readonly nativeId: string;
    readonly cwd: string;
    readonly provider?: string;
    readonly source: NativeSessionSource;
  };
  readonly nativeTurnId?: string;
  readonly message?: string;
  readonly reason?: "configuration" | "skill";
};
export type NativeExecutionNotice =
  | { type: "linked"; association: NativeSessionAssociation }
  | { type: "started"; nativeId: string; nativeTurnId: string }
  | { type: "output"; delta: string }
  | { type: "permission"; mode: NativeClaudePermission }
  | { type: "settings"; actual: NativeCodexSettings }
  | { type: "request"; request: CodexPendingRequest | ClaudePendingRequest }
  | { type: "request-resolved"; requestId: string | number; nativeTurnId: string };
type Listener = (notice: NativeExecutionNotice) => void;
type RequestTarget = { requestId: string | number; nativeTurnId: string };
export type NativeExecutionHandle = { readonly completion: Promise<NativeTurnResult>; cancel(): Promise<void> };
type Entry = {
  engine: NativeSessionEngine;
  fingerprint: string;
  listeners: Set<Listener>;
  handle: NativeExecutionHandle;
  adapter?: LocalCodexAdapter | LocalClaudeAdapter;
  execution?: EngineExecution;
  stopping: boolean;
  done: boolean;
  association?: NativeSessionAssociation;
  native?: NativeTurnResult["native"];
  nativeTurnId?: string;
  lock?: string;
  admission?: { verify(ownedPid?: number): Promise<void>; commit(): void };
};
const id = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const sourceKey = (source: NativeSessionSource) => [source.deviceId, source.engine, source.environmentId];
const nativeKey = (source: NativeSessionSource, nativeId: string) => JSON.stringify([...sourceKey(source), nativeId]);
const bad = (message: string) => new RuntimeServiceError(message, 400);
const conflict = (message: string) => new RuntimeServiceError(message, 409);

interface ExecutionOptions {
  links: NativeSessionService;
  history: NativeHistoryService;
  preferences(): NativeSessionPreferences;
  cache: NativeSessionCacheService;
  instanceId: string;
  project(id: string): Project;
  assertWritable(): void;
}

/** Independent native attempts. Their state never enters the managed Agent runtime. */
export class NativeSessionExecutionService {
  private readonly activeLinks = new Set<string>();
  private readonly uncertainLinks = new Set<string>();
  private closed = false;

  static forRuntime(options: ExecutionOptions) {
    const entries = new Map<string, Entry>();
    return {
      codex: new NativeSessionExecutionService("codex", options, entries),
      claude: new NativeSessionExecutionService("claude", options, entries),
    };
  }

  private constructor(
    private readonly engine: NativeSessionEngine,
    private readonly options: ExecutionOptions,
    private readonly entries: Map<string, Entry>,
  ) {}

  get hasOwnedAttempts() {
    return [...this.entries.values()].some((value) => value.engine === this.engine && !value.done);
  }

  start(input: NewTurn, listener?: Listener): NativeExecutionHandle {
    this.validate(input, [
      "requestId",
      "input",
      "cwd",
      "projectId",
      "preferences",
      "permissionMode",
      "confirmDangerous",
      "images",
    ]);
    if (typeof input.cwd !== "string" || (input.projectId !== null && !id(input.projectId)))
      throw bad("原生会话的工作目录或项目无效。");
    const frozen = { ...input, images: input.images?.map((image) => ({ ...image })) };
    return this.begin(
      frozen,
      [
        "start",
        frozen.cwd,
        frozen.projectId,
        frozen.input,
        frozen.preferences,
        frozen.permissionMode,
        frozen.skillId,
        frozen.images,
      ],
      listener,
    );
  }

  continue(
    input: AssociatedTurn,
    listener?: Listener,
    admission?: { verify(ownedPid?: number): Promise<void>; commit(): void },
  ): NativeExecutionHandle {
    this.validate(input, [
      "requestId",
      "input",
      "associationId",
      "source",
      "preferences",
      "permissionMode",
      "confirmDangerous",
      "skillId",
      "images",
    ]);
    if (!id(input.associationId) || !input.source || input.source.engine !== this.engine)
      throw bad("继续会话要求同一原生引擎的原关联。");
    const frozen = { ...input, source: { ...input.source }, images: input.images?.map((image) => ({ ...image })) };
    return this.begin(
      frozen,
      [
        "continue",
        sourceKey(frozen.source),
        frozen.associationId,
        frozen.input,
        frozen.preferences,
        frozen.permissionMode,
        frozen.skillId,
        frozen.images,
      ],
      listener,
      admission,
    );
  }

  async stop(requestId: string) {
    const entry = this.entries.get(requestId);
    if (entry?.engine !== this.engine) throw new RuntimeServiceError("原生会话请求不存在。", 404);
    if (entry.done) return;
    entry.stopping = true;
    if (entry.execution) {
      try {
        await entry.execution.cancel();
      } catch {
        // Interrupt may have lost its ACK. Release only the owned process and retain the unknown result.
        if (entry.adapter instanceof LocalCodexAdapter) await entry.adapter.releaseNative(requestId);
        else await entry.execution.cancel();
      }
    }
    await entry.handle.completion;
  }

  respondApproval(requestId: string, target: RequestTarget, decision: NativeApprovalDecision) {
    if (!["accept", "decline", "cancel"].includes(decision)) throw bad("原生审批选择无效。");
    return this.owned(requestId, target).respondApproval(requestId, target.requestId, decision, {
      attempt: 1,
      nativeTurnId: target.nativeTurnId,
    });
  }

  respondUserInput(requestId: string, target: RequestTarget, answers: NativeUserAnswers) {
    return this.owned(requestId, target).respondUserInput(requestId, target.requestId, answers, {
      attempt: 1,
      nativeTurnId: target.nativeTurnId,
    });
  }

  steer(requestId: string, nativeTurnId: string, input: string) {
    const adapter = this.owned(requestId, { requestId, nativeTurnId });
    if (!(adapter instanceof LocalCodexAdapter)) throw bad("当前原生引擎不支持插话。");
    return adapter.steerExecution(requestId, 1, nativeTurnId, input);
  }

  nativeMcp(associationId: string) {
    for (const [requestId, entry] of this.entries) {
      if (
        entry.association?.id === associationId &&
        !entry.done &&
        !entry.stopping &&
        entry.adapter instanceof LocalClaudeAdapter
      )
        return entry.adapter.nativeMcp(requestId);
    }
  }

  setClaudePermission(requestId: string, nativeTurnId: string, mode: NativeClaudePermission) {
    const adapter = this.owned(requestId, { requestId, nativeTurnId });
    if (!(adapter instanceof LocalClaudeAdapter)) throw bad("当前引擎不支持此 Claude 权限操作。");
    return adapter.setNativePermission(requestId, nativeTurnId, mode);
  }

  holds(associationId: string) {
    return [...this.entries.values()].some(
      (entry) =>
        entry.engine === this.engine && entry.association?.id === associationId && !!entry.execution && !entry.done,
    );
  }

  releaseAssociation(association: NativeSessionAssociation) {
    this.uncertainLinks.delete(nativeKey(association, association.nativeId));
  }

  confirmUnknown(target: NativeSessionCacheTarget) {
    const link = this.options.links.read(target.source, target.associationId);
    if (link.engine !== this.engine) throw conflict("原生会话属于不同引擎。");
    this.uncertainLinks.delete(nativeKey(target.source, link.nativeId));
  }

  forget(requestId: string) {
    const entry = this.entries.get(requestId);
    if (entry?.engine === this.engine && entry.done) this.entries.delete(requestId);
  }

  async close() {
    this.closed = true;
    const settled = await Promise.allSettled(
      [...this.entries].flatMap(([id, entry]) => (entry.engine !== this.engine || entry.done ? [] : [this.stop(id)])),
    );
    const failures = settled.flatMap((value) => (value.status === "rejected" ? [value.reason] : []));
    if (failures.length) throw new AggregateError(failures, "Native session owned attempts could not be stopped");
  }

  private owned(requestId: string, target: RequestTarget) {
    const entry = this.entries.get(requestId);
    if (
      entry?.engine !== this.engine ||
      !entry.adapter ||
      !entry.nativeTurnId ||
      target.nativeTurnId !== entry.nativeTurnId ||
      entry.stopping
    )
      throw conflict("原生请求不再属于当前回合。");
    return entry.adapter;
  }

  private validate(input: UserTurn, allowed: string[]) {
    if (input?.permissionMode === "bypassPermissions" && input.confirmDangerous !== true)
      throw bad("启用 Claude 跳过权限检查需要为本次发送单独确认。");
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some((key) => !allowed.includes(key)) ||
      !id(input.requestId) ||
      typeof input.input !== "string" ||
      (!input.input.trim() && !input.skillId && !input.images?.length) ||
      (!input.skillId && parseNativeCommand(input.input).kind !== "message") ||
      input.input.length > 1_000_000
    )
      throw bad("原生会话请求参数无效。");
  }

  private begin(
    input: NewTurn | AssociatedTurn,
    intent: unknown,
    listener?: Listener,
    admission?: { verify(ownedPid?: number): Promise<void>; commit(): void },
  ) {
    const { requestId } = input;
    const fingerprint = createHash("sha256").update(JSON.stringify(intent)).digest("hex");
    const previous = this.entries.get(input.requestId);
    if (previous) {
      if (previous.engine !== this.engine || previous.fingerprint !== fingerprint)
        throw conflict("原生会话请求 ID 已用于不同内容。");
      if (listener && !previous.done) previous.listeners.add(listener);
      return previous.handle;
    }
    if (this.closed) throw new RuntimeServiceError("原生会话服务正在关闭。", 503);
    this.options.assertWritable();
    if (this.options.links.receipt(input.requestId)) throw conflict("原请求已有关联回执，请只读核对。");
    let lock: string | undefined;
    let association: NativeSessionAssociation | undefined;
    if ("source" in input) {
      association = this.options.links.read(input.source, input.associationId);
      lock = nativeKey(input.source, association.nativeId);
      if (this.activeLinks.has(lock)) throw conflict("此原生会话已有本机在途回合。");
      if (this.uncertainLinks.has(lock)) throw conflict("此原生会话的上轮结果待核对。");
      this.activeLinks.add(lock);
    }
    const entry: Entry = {
      engine: this.engine,
      fingerprint,
      listeners: new Set(listener ? [listener] : []),
      stopping: false,
      done: false,
      association,
      lock,
      admission,
      handle: {
        completion: Promise.resolve()
          .then(() => this.execute(input, entry))
          .finally(() => {
            if (entry.lock) this.activeLinks.delete(entry.lock);
            entry.done = true;
            entry.listeners.clear();
            entry.adapter = undefined;
            entry.execution = undefined;
          }),
        cancel: () => this.stop(requestId),
      },
    };
    this.entries.set(input.requestId, entry);
    return entry.handle;
  }

  private notify(entry: Entry, notice: NativeExecutionNotice) {
    for (const listener of entry.listeners) {
      try {
        listener(notice);
      } catch {
        /* Consumers do not control the native lifecycle. */
      }
    }
  }

  private validateProject(projectId: string | null) {
    if (projectId !== null && this.options.project(projectId).archived)
      throw conflict("不能把新原生会话关联到已归档的项目。");
  }

  private async execute(input: NewTurn | AssociatedTurn, entry: Entry): Promise<NativeTurnResult> {
    let state: NativeTurnResult["state"] = "failed";
    let message: string | undefined;
    let reason: NativeTurnResult["reason"];
    const linked = entry.association;
    try {
      const cwd = linked?.cwd ?? (input as NewTurn).cwd;
      const directory = await selectRuntimeDirectory(cwd);
      if (linked && directory.path !== cwd) throw conflict("原生会话工作目录已改变。");
      if ("cwd" in input) this.validateProject(input.projectId);
      const environment = await this.options.history.executionEnvironment(this.engine, !linked, directory.path);
      if (linked && "source" in input)
        this.options.links.checkIndex(input.source, linked.id, environment.indexFingerprint);
      let provider: string | undefined;
      let actualSettings: NativeCodexSettings | undefined;
      let configuration = linked
        ? undefined
        : await this.options.history.readDefaults(environment.source, directory.path).catch(() => undefined);
      let preferences = selectNativePreferences(configuration, undefined, input.preferences);
      if (linked && "source" in input) {
        const target = { source: input.source, associationId: input.associationId };
        let session: NativeCodexSettings | undefined;
        const view = await this.options.cache.refresh(target, (records) => {
          session = records.nativePreferences;
        });
        let summary = view.state === "ready" ? view.cache?.session : undefined;
        if (view.state === "unverified") {
          // An overlapping status read must not invalidate independent source verification.
          const verified = await this.options.history.readAssociated(target);
          session = verified.nativePreferences;
          summary = verified.session;
        }
        if (!summary || summary.archived) throw conflict("无法确认可继续的原生会话，请先重新核对。");
        provider = summary.provider;
        if (this.engine === "codex" && !provider) throw conflict("无法确认原生 Codex 会话的 Provider，请先重新核对。");
        if (linked.environmentId !== environment.source.environmentId) throw conflict("原生会话来源已改变。");
        configuration = await this.options.history
          .readDefaults(environment.source, directory.path, provider)
          .catch(() => undefined);
        preferences = this.options.preferences().select(target, session, configuration, input.preferences);
      }
      if (entry.stopping || this.closed) return { state: "cancelled", ...(linked ? { association: linked } : {}) };

      const chosenSkill =
        input.skillId && linked && "source" in input
          ? await this.options.history.resolveSkill(
              { source: input.source, associationId: input.associationId },
              input.skillId,
            )
          : undefined;
      let skills: Parameters<NativeHistoryService["observeClaudeSkills"]>[1] | undefined;
      const lifecycle = {
        purpose: "native" as const,
        executable: environment.executable,
        indexRoot: environment.indexRoot,
        environment: environment.env,
        onNativeSettings: (actual: NativeCodexSettings) => {
          actualSettings = {
            ...actualSettings,
            ...Object.fromEntries(Object.entries(actual).filter(([, value]) => value !== undefined)),
          };
          this.notify(entry, { type: "settings", actual: actualSettings });
        },
        onThreadReady: async (thread: { nativeId: string; cwd: string; provider?: string }, ownedPid?: number) => {
          if (!linked && !entry.lock) {
            const lock = nativeKey(environment.source, thread.nativeId);
            if (
              this.activeLinks.has(lock) ||
              this.uncertainLinks.has(lock) ||
              this.options.links.list(environment.source).some(({ nativeId }) => nativeId === thread.nativeId)
            )
              throw conflict("新建原生会话返回了已经使用的会话身份。");
            entry.lock = lock;
            this.activeLinks.add(lock);
          }
          entry.native = { ...thread, source: environment.source };
          const latest = await this.options.history.executionEnvironment(this.engine, false, directory.path);
          if (
            latest.source.environmentId !== environment.source.environmentId ||
            latest.indexFingerprint !== environment.indexFingerprint ||
            latest.executable !== environment.executable ||
            (await selectRuntimeDirectory(directory.path)).path !== directory.path
          )
            throw conflict("原生会话来源或工作目录在发送前已改变。");
          const refreshed = await this.options.history
            .readDefaults(environment.source, directory.path, thread.provider)
            .catch(() => undefined);
          try {
            this.options
              .preferences()
              .assertEndpoint(configuration?.endpointFingerprint, refreshed?.endpointFingerprint);
          } catch (error) {
            if (error instanceof NativeEndpointChanged) reason = "configuration";
            throw error;
          }
          if (linked && "source" in input) {
            this.options.links.read(input.source, linked.id);
            await entry.admission?.verify(ownedPid);
          } else if ("cwd" in input) this.validateProject(input.projectId);
        },
        beforeTurn: () => {
          if (entry.stopping || this.closed) throw conflict("本轮已取消，尚未提交原生回合。");
          this.options.assertWritable();
          entry.admission?.commit();
        },
        onTurnStarted: async (_executionId: string, nativeId: string, nativeTurnId: string) => {
          entry.nativeTurnId = nativeTurnId;
          if (!linked && "cwd" in input) {
            const proof = await this.options.links.confirmDiscovered({
              ...environment.source,
              instanceId: this.options.instanceId,
              nativeId,
              cwd: directory.path,
              kind: "top-level",
              indexFingerprint: environment.indexFingerprint,
            });
            const receipt = this.options.links.associate(
              {
                requestId: input.requestId,
                source: environment.source,
                projectId: input.projectId,
                proof,
              },
              {
                defaults:
                  configuration || actualSettings?.provider
                    ? {
                        model: configuration?.model,
                        effort: configuration?.effort,
                        provider: configuration?.provider ?? actualSettings?.provider,
                      }
                    : undefined,
                session: actualSettings,
                endpointFingerprint: configuration?.endpointFingerprint,
              },
            );
            entry.association = this.options.links.read(environment.source, receipt.associationId);
            if (skills) this.options.history.observeClaudeSkills(entry.association.id, skills);
            this.notify(entry, { type: "linked", association: entry.association });
          }
          this.notify(entry, { type: "started", nativeId, nativeTurnId });
        },
        onPendingRequest: async (request: CodexPendingRequest | ClaudePendingRequest) =>
          this.notify(entry, { type: "request", request }),
        onRequestResolved: async (_id: string, requestId: string | number, target: { nativeTurnId: string }) =>
          this.notify(entry, {
            type: "request-resolved",
            requestId,
            nativeTurnId: target.nativeTurnId,
          }),
      };
      const turn = {
        requestId: input.requestId,
        cwd: directory.path,
        text: input.images?.length && !input.input.trim() ? "" : input.input,
        preferences,
        images: input.images,
      };
      const onOutput = (delta: string) => this.notify(entry, { type: "output", delta });
      if (this.engine === "codex") {
        const adapter = new LocalCodexAdapter(lifecycle);
        entry.adapter = adapter;
        entry.execution = adapter.startNative(
          {
            ...turn,
            ...(chosenSkill?.engine === "codex" ? { skill: chosenSkill.choice } : {}),
            ...(linked && provider ? { existing: { nativeId: linked.nativeId, provider } } : {}),
          },
          onOutput,
        );
      } else {
        const adapter = new LocalClaudeAdapter({
          ...lifecycle,
          onPermission: (mode: NativeClaudePermission) => this.notify(entry, { type: "permission", mode }),
          onNativeSkills: (observed: Parameters<NativeHistoryService["observeClaudeSkills"]>[1]) => {
            skills = observed;
            if (entry.association) this.options.history.observeClaudeSkills(entry.association.id, observed);
          },
        });
        entry.adapter = adapter;
        entry.execution = adapter.startNative(
          {
            ...turn,
            ...(chosenSkill?.engine === "claude" ? { skill: chosenSkill.choice } : {}),
            explicitlySelected: !!input.preferences,
            permissionMode: input.permissionMode,
            ...(linked ? { existing: linked.nativeId } : {}),
          },
          onOutput,
        );
      }
      const result = await entry.execution.completion;
      state = result.cancelled ? "cancelled" : "completed";
    } catch (error) {
      if (error instanceof NativeEndpointChanged || reason === "configuration") {
        reason = "configuration";
        message = new NativeEndpointChanged().message;
      } else if (error instanceof NativeSkillUnavailable) {
        reason = "skill";
        message = error.message;
      } else if (error instanceof CodexNativeWriterBusy) {
        state = "read-only";
        message = error.message;
      } else if (error instanceof ClaudeNativeAuthenticationError || error instanceof ClaudeNativePreferencesRejected) {
        message = error.message;
      } else if (error instanceof EngineOutcomeUnknown) {
        state = "unknown";
        message = "原生会话原回合结果未知，请先核对原记录。";
        if (entry.lock) this.uncertainLinks.add(entry.lock);
      } else {
        message =
          error instanceof RuntimeServiceError ? error.message : "原生引擎未完成本轮，请核对原始会话与原生配置。";
      }
    }
    if (!this.closed && entry.association) {
      const { deviceId, environmentId, engine, id: associationId } = entry.association;
      const target = { source: { deviceId, environmentId, engine }, associationId };
      await Promise.resolve()
        .then(() =>
          this.options.cache.refresh(target, (records) =>
            this.options.preferences().observe(target, records.nativePreferences),
          ),
        )
        .catch(() => {});
    }
    return {
      state,
      ...(message ? { message } : {}),
      ...(reason ? { reason } : {}),
      ...(entry.association ? { association: entry.association } : {}),
      ...(entry.native ? { native: entry.native } : {}),
      ...(entry.nativeTurnId ? { nativeTurnId: entry.nativeTurnId } : {}),
    };
  }
}

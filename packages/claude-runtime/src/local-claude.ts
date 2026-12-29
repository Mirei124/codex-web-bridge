import { listClaudeNativeSkills, type ClaudeSkillCandidate } from "./native-commands.js";
import { ClaudeTraceCollector, claudeToolResultOutcome } from "./traces.js";
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import {
  query,
  type Query,
  type PermissionResult,
  type SDKUserMessage,
  type EffortLevel,
} from "@anthropic-ai/claude-agent-sdk";
import {
  EngineFailure,
  NativeSkillUnavailable,
  nativeClaudePermission,
  nativePreferenceName,
  nativeProviderName,
  type NativeClaudePermission,
  type NativeModelPreferences,
  NativeActionRejected,
  EngineOutcomeUnknown,
  type NativeAdapter,
  type NativeApprovalDecision,
  type NativeUserAnswers,
  type NativeRequestTarget,
  type NativeToolCompletion,
  type NativeTraceObservation,
  type NativeTraceContext,
  traceToolLimit,
  traceToolName,
  type EngineExecution,
  type EngineStartRequest,
  type ConversationImageData,
} from "@cwb/runtime-core";
import { claudeEnvironment, redactClaude, type ClaudeLaunchOptions } from "./environment.js";
import { OwnedClaudeProcess } from "./owned-process.js";
import { assertClaudeMcpReady, writeClaudeMcpFile } from "./mcp.js";
import { assertClaudeSkillsReady } from "./skills.js";
export type ClaudeRequestTarget = NativeRequestTarget;
export interface ClaudePendingRequest extends ClaudeRequestTarget {
  readonly executionId: string;
  readonly conversationId: string;
  readonly requestId: string;
  readonly method: "tool.approval" | "user.questions";
  readonly toolName: string;
  readonly input: Readonly<Record<string, unknown>>;
}
export interface LocalClaudeOptions {
  /** Internal zero-tool auxiliary request; not a user-supplied execution option. */
  purpose?: "title";
  executable: string;
  executableForStart?: () => string;
  prepareImages?(request: EngineStartRequest): Promise<ConversationImageData[]>;
  prepareLaunch(request: EngineStartRequest): ClaudeLaunchOptions | Promise<ClaudeLaunchOptions>;
  sessions: {
    load(conversationId: string): Promise<string | undefined>;
    save(conversationId: string, nativeSessionId: string): Promise<void>;
  };
  onTurnStarted(executionId: string, nativeSessionId: string, nativeTurnId: string): Promise<void>;
  onPendingRequest(request: ClaudePendingRequest): Promise<void>;
  onRequestResolved?(executionId: string, requestId: string, target: ClaudeRequestTarget): Promise<void>;
  beforeTurn?(executionId: string): void;
  onLifecycleError?(executionId: string, error: unknown): void;
  onToolCompleted?(completion: NativeToolCompletion): void;
  onTrace?(observation: NativeTraceObservation): void;
  onTraceContext?(observation: NativeTraceContext): void;
  stopTimeoutMs?: number;
  /** Controlled test seam; production uses the owned POSIX process group. */
  processFactory?: () => OwnedClaudeProcess;
}
export class ClaudeNativeAuthenticationError extends EngineFailure {}
export class ClaudeNativePreferencesRejected extends EngineFailure {}
export type ClaudePermissionResult =
  { state: "confirmed" | "restricted"; actual: NativeClaudePermission } | { state: "rejected" | "unconfirmed" };

export interface ClaudeNativeOptions extends Omit<
  LocalClaudeOptions,
  "purpose" | "sessions" | "prepareLaunch" | "prepareImages"
> {
  readonly purpose: "native";
  readonly environment: NodeJS.ProcessEnv;
  onThreadReady(thread: { nativeId: string; cwd: string }, ownedPid?: number): Promise<void>;
  onPermission?(mode: NativeClaudePermission): void;
  onNativeSettings?(settings: NativeModelPreferences): void;
  onNativeSkills?(skills: ClaudeSkillCandidate[]): void;
}

interface ClaudeAttempt {
  requestId: string;
  conversationId: string;
  cwd: string;
  text: string;
  attempt: number;
  emitOutput(delta: string): void;
  managed?: EngineStartRequest;
  existing?: string;
  preferences?: NativeModelPreferences;
  explicitlySelected?: boolean;
  permissionMode?: NativeClaudePermission;
  skill?: ClaudeSkillCandidate;
  images?: ConversationImageData[];
}
interface Pending {
  request: ClaudePendingRequest;
  ready: Promise<void>;
  submitted: boolean;
  resolve(value: PermissionResult): void;
  input: Record<string, unknown>;
}
interface Active {
  target: ClaudeRequestTarget;
  pending: Map<string, Pending>;
  finishing: boolean;
  setPermission?(mode: NativeClaudePermission): Promise<ClaudePermissionResult>;
  inspectMcp?(): Promise<{ name: string; status: string }[]>;
  cancel(): Promise<void>;
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}
/** One owned SDK process per attempt; session identity is committed before sending its user message. */
export class LocalClaudeAdapter implements NativeAdapter {
  readonly id = "claude";
  readonly capabilities = Object.freeze({
    changeDirectoryInSession: true,
    insertAtToolBoundary: false,
    releaseExecutionWhileWaiting: false,
  });
  private readonly active = new Map<string, Active>();
  constructor(private readonly options: LocalClaudeOptions | ClaudeNativeOptions) {
    if (!options.executableForStart && !isAbsolute(options.executable))
      throw new Error("Claude executable must be absolute");
  }
  private target(executionId: string, requestId: string | number, target: ClaudeRequestTarget): Pending {
    const active = this.active.get(executionId),
      pending = typeof requestId === "string" ? active?.pending.get(requestId) : undefined;
    if (
      !active ||
      active.finishing ||
      !pending ||
      pending.submitted ||
      active.target.attempt !== target.attempt ||
      active.target.nativeTurnId !== target.nativeTurnId
    )
      throw new NativeActionRejected("Native request is no longer pending for this attempt");
    return pending;
  }
  validateResponse(
    executionId: string,
    requestId: string | number,
    response: ClaudeRequestTarget & { decision?: NativeApprovalDecision; answers?: NativeUserAnswers },
  ): void {
    const pending = this.target(executionId, requestId, response);
    if (response.decision !== undefined) {
      if (
        response.answers !== undefined ||
        pending.request.method !== "tool.approval" ||
        !["accept", "decline", "cancel"].includes(response.decision)
      )
        throw new NativeActionRejected("Invalid one-time native approval response");
    } else {
      if (pending.request.method !== "user.questions" || !response.answers)
        throw new NativeActionRejected("This native request requires answers");
      this.nativeAnswers(pending, response.answers);
    }
  }
  private nativeAnswers(pending: Pending, answers: NativeUserAnswers): Record<string, string> {
    const questions = pending.input.questions;
    if (
      !answers ||
      typeof answers !== "object" ||
      Array.isArray(answers) ||
      !Array.isArray(questions) ||
      questions.length === 0
    )
      throw new NativeActionRejected("Invalid native user answers");
    const native: Record<string, string> = Object.create(null),
      titles = new Set<string>();
    for (let index = 0; index < questions.length; index++) {
      const question = questions[index],
        id = `q${index}`,
        values = answers[id];
      if (
        !question ||
        typeof question.question !== "string" ||
        titles.has(question.question) ||
        !Array.isArray(question.options) ||
        question.options.some(
          (option: unknown) =>
            !option || typeof option !== "object" || typeof (option as Record<string, unknown>).label !== "string",
        )
      )
        throw new NativeActionRejected("Native questions are malformed or have duplicate text");
      titles.add(question.question);
      const labels = question.options.map((option: Record<string, string>) => option.label);
      if (
        new Set(labels).size !== labels.length ||
        !Object.hasOwn(answers, id) ||
        !Array.isArray(values) ||
        !values.length ||
        values.length > 64 ||
        new Set(values).size !== values.length ||
        values.some((value) => typeof value !== "string" || !value.trim() || value.length > 8000) ||
        (question.multiSelect !== true && values.length !== 1) ||
        values.filter((value) => !labels.includes(value)).length > 1
      )
        throw new NativeActionRejected("Answers must cover every native question and its selection mode");
      native[question.question] = values.join(", ");
    }
    if (Object.keys(answers).some((id) => !/^q(0|[1-9][0-9]*)$/.test(id) || Number(id.slice(1)) >= questions.length))
      throw new NativeActionRejected("Unknown native question ID");
    return native;
  }
  async respondApproval(
    executionId: string,
    requestId: string | number,
    decision: NativeApprovalDecision,
    target: ClaudeRequestTarget,
  ): Promise<void> {
    this.validateResponse(executionId, requestId, { ...target, decision });
    let pending = this.target(executionId, requestId, target);
    await pending.ready;
    this.validateResponse(executionId, requestId, { ...target, decision });
    pending = this.target(executionId, requestId, target);
    if (decision === "cancel") {
      await this.active.get(executionId)!.cancel();
      return;
    }
    pending.submitted = true;
    pending.resolve(
      decision === "accept"
        ? { behavior: "allow", updatedInput: pending.input }
        : { behavior: "deny", message: "The user denied this operation" },
    );
  }
  async respondUserInput(
    executionId: string,
    requestId: string | number,
    answers: NativeUserAnswers,
    target: ClaudeRequestTarget,
  ): Promise<void> {
    this.validateResponse(executionId, requestId, { ...target, answers });
    let pending = this.target(executionId, requestId, target);
    await pending.ready;
    this.validateResponse(executionId, requestId, { ...target, answers });
    pending = this.target(executionId, requestId, target);
    const native = this.nativeAnswers(pending, answers);
    pending.submitted = true;
    pending.resolve({ behavior: "allow", updatedInput: { ...pending.input, answers: native } });
  }
  nativeMcp(executionId: string) {
    const active = this.active.get(executionId);
    if (this.options.purpose !== "native" || !active?.inspectMcp || active.finishing) return;
    return active.inspectMcp();
  }

  setNativePermission(
    executionId: string,
    nativeTurnId: string,
    mode: NativeClaudePermission,
  ): Promise<ClaudePermissionResult> {
    const active = this.active.get(executionId);
    if (this.options.purpose !== "native" || active?.target.nativeTurnId !== nativeTurnId || !active.setPermission)
      throw new NativeActionRejected("原生权限操作不再属于当前 Claude 回合。");
    return active.setPermission(mode);
  }

  start(request: EngineStartRequest): EngineExecution {
    if (this.options.purpose === "native") throw new EngineFailure("Managed Claude execution is unavailable");
    return this.run({
      requestId: request.execution.id,
      conversationId: request.conversation.id,
      cwd: request.conversation.cwd,
      text: request.execution.input,
      attempt: request.execution.attempts,
      emitOutput: request.emitOutput,
      managed: request,
    });
  }

  startNative(
    input: {
      requestId: string;
      cwd: string;
      text: string;
      existing?: string;
      preferences?: NativeModelPreferences;
      explicitlySelected?: boolean;
      permissionMode?: NativeClaudePermission;
      skill?: ClaudeSkillCandidate;
      images?: ConversationImageData[];
    },
    emitOutput: (delta: string) => void,
  ) {
    if (this.options.purpose !== "native") throw new EngineFailure("Native Claude execution is unavailable");
    return this.run({ ...input, conversationId: input.existing ?? input.requestId, attempt: 1, emitOutput });
  }

  private run(request: ClaudeAttempt): EngineExecution {
    const id = request.requestId;
    const native = this.options.purpose === "native" ? this.options : undefined;
    const managed = this.options.purpose === "native" ? undefined : this.options;
    if (this.active.has(id)) throw new EngineFailure("Execution is already active");
    const executable = this.options.executableForStart?.() ?? this.options.executable;
    const done = deferred<{ output?: string; cancelled?: boolean }>(),
      owner = this.options.processFactory?.() ?? new OwnedClaudeProcess(this.options.stopTimeoutMs);
    const nativeTurnId = randomUUID();
    let cancelNative!: () => Promise<void>;
    const active: Active = {
      target: { attempt: request.attempt, nativeTurnId },
      pending: new Map(),
      finishing: false,
      cancel: () => cancelNative(),
    };
    this.active.set(id, active);
    let nativePermission: NativeClaudePermission | undefined;
    let permissionReport: ((mode?: NativeClaudePermission) => void) | undefined;
    const observePermission = (mode: unknown) => {
      const actual = nativeClaudePermission(mode);
      if (!actual || cancelled || closed || active.finishing) return;
      nativePermission = actual;
      native?.onPermission?.(actual);
      permissionReport?.(actual);
    };
    let handle: Query | undefined,
      launch: ClaudeLaunchOptions | undefined,
      cancelled = false,
      closed = false,
      submitted = false,
      terminal = false,
      output = "";
    const activeTools = new Set<string>();
    let traces: ClaudeTraceCollector | undefined;
    let finishPromise: Promise<void> | undefined,
      outcome: { result?: { output?: string; cancelled?: boolean }; error?: unknown } | undefined;
    let releasePrompt = () => {};
    let mcpFile: ReturnType<typeof writeClaudeMcpFile>;
    const diagnostic = (failure: unknown) => {
      try {
        this.options.onLifecycleError?.(id, failure);
      } catch {
        /* Observation cannot confirm a stop. */
      }
    };
    const nativeSecrets =
      native &&
      Object.entries(native.environment)
        .filter(([name, value]) => !!value && /(?:TOKEN|API_KEY|SECRET|PASSWORD|CREDENTIAL)(?:$|_)/i.test(name))
        .map(([, value]) => value!)
        .sort((a, b) => b.length - a.length);
    const redact = (value: string) =>
      launch
        ? redactClaude(value, launch)
        : (nativeSecrets?.reduce((text, secret) => text.replaceAll(secret, "[redacted]"), value) ?? value);
    let pendingText = "";
    let streamedCharacters = 0;
    let emitted = false;
    const streamText = (delta: string, complete = false) => {
      pendingText += delta;
      let cutoff = pendingText.length;
      if (!complete) {
        // Wait for the rest of a possible credential split across provider events.
        for (const secret of nativeSecrets ?? []) {
          for (let length = Math.min(secret.length - 1, pendingText.length); length > 0; length--) {
            if (pendingText.endsWith(secret.slice(0, length))) {
              cutoff = Math.min(cutoff, pendingText.length - length);
              break;
            }
          }
        }
        let previousCutoff;
        do {
          previousCutoff = cutoff;
          for (const secret of nativeSecrets ?? []) {
            const start = pendingText.lastIndexOf(secret, cutoff - 1);
            if (start >= 0 && start < cutoff && start + secret.length > cutoff) cutoff = start;
          }
        } while (cutoff < previousCutoff);
      }
      const deltaToEmit = redact(pendingText.slice(0, cutoff));
      pendingText = pendingText.slice(cutoff);
      if (deltaToEmit) {
        emitted = true;
        request.emitOutput(deltaToEmit);
      }
    };
    const safeFailure = (failure: unknown) => {
      if (
        failure instanceof ClaudeNativeAuthenticationError ||
        failure instanceof ClaudeNativePreferencesRejected ||
        failure instanceof NativeSkillUnavailable
      )
        return failure;
      const message = native
        ? "原生 Claude 未完成本轮，请核对原始会话与原生配置。"
        : launch
          ? redactClaude(failure instanceof Error ? failure.message : "Claude execution failed", launch)
          : "Claude configuration preparation failed";
      return submitted && !terminal
        ? new EngineOutcomeUnknown(message)
        : new EngineFailure(message, failure instanceof EngineFailure && failure.safeToRetry);
    };
    const resolved = async (requestId: string) => {
      const pending = active.pending.get(requestId);
      if (!pending) return;
      await pending.ready;
      await this.options.onRequestResolved?.(id, requestId, active.target);
      active.pending.delete(requestId);
    };
    const finish = (result?: { output?: string; cancelled?: boolean }, error?: unknown): Promise<void> => {
      if (closed) return Promise.resolve();
      outcome ??= { result, error };
      if (finishPromise) return finishPromise;
      active.finishing = true;
      permissionReport?.();
      releasePrompt();
      finishPromise = (async () => {
        try {
          handle?.close();
          await owner.stop();
          traces?.close();
          mcpFile?.remove();
          mcpFile = undefined;
          for (const [requestId, pending] of active.pending) {
            pending.resolve({ behavior: "deny", message: "The execution has ended" });
            try {
              await pending.ready;
            } catch {
              active.pending.delete(requestId);
              continue;
            }
            await resolved(requestId);
          }
          closed = true;
          this.active.delete(id);
          if (outcome!.error) done.reject(outcome!.error);
          else done.resolve(outcome!.result ?? {});
        } catch (failure) {
          finishPromise = undefined;
          diagnostic(safeFailure(failure));
          throw safeFailure(failure);
        }
      })();
      return finishPromise;
    };
    void (async () => {
      try {
        if (managed && request.managed) launch = await managed.prepareLaunch(request.managed);
        if (cancelled || closed) return;
        const expectedImages = request.images?.length ?? request.managed?.execution.images?.length ?? 0;
        const images =
          request.images ??
          (expectedImages && request.managed ? await managed?.prepareImages?.(request.managed) : undefined);
        if (expectedImages && images?.length !== expectedImages)
          throw new EngineFailure("图片未能完整准备，尚未发送模型请求。");
        if (cancelled || closed) return;
        const resourcesControlled = launch?.mcpServers !== undefined || launch?.skills !== undefined;
        const managedEnvironment = launch && claudeEnvironment(launch);
        if (launch) mcpFile = writeClaudeMcpFile(launch.homeDirectory, launch.mcpServers ?? {});
        const previous = native ? request.existing : await managed!.sessions.load(request.conversationId);
        if (cancelled || closed) return;
        const sessionId = previous ?? randomUUID();
        if (native) await native.onThreadReady({ nativeId: sessionId, cwd: request.cwd });
        else if (!previous && !resourcesControlled && managed!.purpose !== "title")
          await managed!.sessions.save(request.conversationId, sessionId);
        if (cancelled || closed) return;
        if (!native && !resourcesControlled) await this.options.onTurnStarted(id, sessionId, nativeTurnId);
        if (cancelled || closed) return;
        if (!native) this.options.beforeTurn?.(id);
        const admission = deferred<void>();
        let promptText = request.text;
        releasePrompt = admission.resolve;
        async function* prompt(): AsyncGenerator<SDKUserMessage> {
          await admission.promise;
          if (cancelled || closed || active.finishing) return;
          submitted = true;
          yield {
            type: "user",
            uuid: nativeTurnId,
            session_id: sessionId,
            parent_tool_use_id: null,
            message: {
              role: "user",
              content: images?.length
                ? [
                    ...(promptText ? [{ type: "text" as const, text: promptText }] : []),
                    ...images.map(({ mimeType, data }) => ({
                      type: "image" as const,
                      source: { type: "base64" as const, media_type: mimeType, data },
                    })),
                  ]
                : promptText,
            },
          };
        }
        handle = query({
          prompt: prompt(),
          options: {
            pathToClaudeCodeExecutable: executable,
            cwd: request.cwd,
            ...(previous ? { resume: sessionId } : { sessionId }),
            ...(native
              ? {
                  env: native.environment,
                  ...(request.permissionMode === "bypassPermissions" ? { allowDangerouslySkipPermissions: true } : {}),
                  ...(request.preferences?.model ? { model: request.preferences.model } : {}),
                  systemPrompt: { type: "preset" as const, preset: "claude_code" as const },
                  settingSources: ["user" as const, "project" as const, "local" as const],
                  includePartialMessages: true,
                }
              : {
                  env: managedEnvironment,
                  model: launch!.model,
                  systemPrompt:
                    managed!.purpose === "title"
                      ? (request.managed?.conversation.promptSnapshot?.text ??
                        "Return only a short conversation title.")
                      : {
                          type: "preset" as const,
                          preset: "claude_code" as const,
                          append: request.managed?.conversation.promptSnapshot?.text ?? "",
                        },
                  ...(managed!.purpose === "title" ? { persistSession: false, maxTurns: 1 } : {}),
                  settingSources: [],
                  strictMcpConfig: true,
                  mcpServers: {},
                  ...(mcpFile ? { extraArgs: { "mcp-config": mcpFile.path } } : {}),
                  plugins: (launch!.skills ?? []).map((skill) => ({ type: "local" as const, path: skill.pluginPath })),
                  skills: (launch!.skills ?? []).map((skill) => skill.pluginName + ":" + skill.name),
                  tools:
                    managed!.purpose === "title"
                      ? []
                      : [
                          "Bash",
                          "Read",
                          "Write",
                          "Edit",
                          "Glob",
                          "Grep",
                          "AskUserQuestion",
                          ...(launch!.skills?.length ? ["Skill"] : []),
                        ],
                  enableFileCheckpointing: false,
                  settings: { disableAllHooks: true, autoMemoryEnabled: false },
                }),
            spawnClaudeCodeProcess: owner.spawn,
            canUseTool: async (toolName, input, context) => {
              if (this.options.purpose === "title")
                return { behavior: "deny", message: "Title generation has no tools" };
              if (cancelled || active.finishing) return { behavior: "deny", message: "Execution is stopping" };
              const answer = deferred<PermissionResult>();
              const redactInput = (value: unknown): unknown =>
                typeof value === "string"
                  ? redact(value)
                  : Array.isArray(value)
                    ? value.map(redactInput)
                    : value && typeof value === "object"
                      ? Object.fromEntries(Object.entries(value).map(([key, item]) => [redact(key), redactInput(item)]))
                      : value;
              if (redact(context.toolUseID) !== context.toolUseID || redact(toolName) !== toolName)
                throw new EngineFailure("Invalid sensitive native request identity");
              const pendingRequest: ClaudePendingRequest = {
                ...active.target,
                executionId: id,
                conversationId: request.conversationId,
                requestId: context.toolUseID,
                method: toolName === "AskUserQuestion" ? "user.questions" : "tool.approval",
                toolName,
                input: redactInput(input) as Record<string, unknown>,
              };
              const pending: Pending = {
                request: pendingRequest,
                input,
                resolve: answer.resolve,
                submitted: false,
                ready: Promise.resolve(),
              };
              active.pending.set(context.toolUseID, pending);
              pending.ready = Promise.resolve().then(() => this.options.onPendingRequest(pendingRequest));
              const abort = () => {
                pending.submitted = true;
                answer.resolve({ behavior: "deny", message: "Native request was cancelled" });
              };
              context.signal.addEventListener("abort", abort, { once: true });
              if (context.signal.aborted) abort();
              try {
                await pending.ready;
                if (cancelled || active.finishing) abort();
                return await answer.promise;
              } catch (failure) {
                void finish(undefined, safeFailure(failure)).catch(() => {});
                return { behavior: "deny", message: "Unable to persist the permission request" };
              } finally {
                context.signal.removeEventListener("abort", abort);
              }
            },
          },
        });
        if (resourcesControlled && managed && launch) {
          await assertClaudeMcpReady(handle, launch.mcpServers ?? {});
          if (cancelled || closed || active.finishing) return;
          await assertClaudeSkillsReady(handle, launch.skills ?? []);
          if (cancelled || closed || active.finishing) return;
          if (!previous && this.options.purpose !== "title")
            await managed.sessions.save(request.conversationId, sessionId);
          if (cancelled || closed || active.finishing) return;
          await this.options.onTurnStarted(id, sessionId, active.target.nativeTurnId);
          if (cancelled || closed || active.finishing) return;
          this.options.beforeTurn?.(id);
        }
        if (native) {
          const resolved = await handle.initializationResult();
          const provider = nativeProviderName(resolved.account?.apiProvider);
          native.onNativeSettings?.({ provider });
          if (cancelled || closed || active.finishing) return;
          const chosenEffort = request.preferences?.effort as EffortLevel | undefined;
          if (chosenEffort) {
            const known = resolved.models.find(({ value }) => value === request.preferences?.model);
            if (known?.supportsEffort === false && request.explicitlySelected)
              throw new ClaudeNativePreferencesRejected("此原生 Claude 模型不支持所选推理档位。");
            if (known?.supportsEffort !== false) {
              try {
                await handle.applyFlagSettings({ effortLevel: chosenEffort });
              } catch {
                throw new ClaudeNativePreferencesRejected("原生 Claude 拒绝了所选推理档位，尚未提交回合。");
              }
            }
          }
          if (cancelled || closed || active.finishing) return;
          const commands = request.skill ? await handle.supportedCommands() : (resolved.commands ?? []);
          const skills = listClaudeNativeSkills(commands);
          native.onNativeSkills?.(skills);
          if (request.skill) {
            const candidates = commands.filter(({ name }) => name === request.skill!.name);
            if (
              candidates.length !== 1 ||
              !skills.some(({ name, scope }) => name === request.skill!.name && scope === request.skill!.scope)
            )
              throw new NativeSkillUnavailable();
            promptText = `/${request.skill.name}${request.text ? " " + request.text : ""}`;
          }
          active.inspectMcp = async () =>
            (await handle!.mcpServerStatus())
              .flatMap((item) => {
                const name = nativePreferenceName(item.name);
                const status = ["connected", "failed", "needs-auth", "pending", "disabled"].find(
                  (value) => value === item.status,
                );
                return name ? [{ name, status: status ?? "unconfirmed" }] : [];
              })
              .slice(0, 100);
          if (request.permissionMode) {
            try {
              await handle.setPermissionMode(request.permissionMode);
            } catch {
              throw new ClaudeNativePreferencesRejected("原生 Claude 拒绝了所选权限，尚未提交回合。");
            }
          }
          if (cancelled || closed || active.finishing) return;
          await native.onThreadReady({ nativeId: sessionId, cwd: request.cwd }, owner.pid);
          this.options.beforeTurn?.(id);
        }
        admission.resolve();
        let nativeInitialized = false;
        let recordedContext = false;
        for await (const message of handle) {
          if (native) {
            if (message.session_id !== sessionId) throw new EngineFailure("Claude returned a different native session");
            if (message.type === "system" && message.subtype === "init") {
              if (message.cwd !== request.cwd) throw new EngineFailure("Claude returned a different native directory");
              if (!nativeInitialized) {
                nativeInitialized = true;
                await native.onTurnStarted(id, sessionId, nativeTurnId);
                native.onNativeSettings?.({ model: nativePreferenceName(message.model) });
                observePermission(message.permissionMode);
                active.setPermission = async (mode) => {
                  if (active.finishing || cancelled || closed || permissionReport) return { state: "rejected" };
                  if (nativePermission === mode) return { state: "confirmed", actual: mode };
                  const report = deferred<NativeClaudePermission | undefined>();
                  permissionReport = (actual) => report.resolve(actual);
                  let timer: ReturnType<typeof setTimeout> | undefined;
                  try {
                    await handle!.setPermissionMode(mode);
                    timer = setTimeout(() => report.resolve(undefined), 1200);
                    const actual = await report.promise;
                    return actual
                      ? { state: actual === mode ? "confirmed" : "restricted", actual }
                      : { state: "unconfirmed" };
                  } catch (error) {
                    return {
                      state:
                        error instanceof Error && /not allowed|unsupported|cannot set|requires/i.test(error.message)
                          ? "rejected"
                          : "unconfirmed",
                    };
                  } finally {
                    clearTimeout(timer);
                    permissionReport = undefined;
                  }
                };
              }
            }
            if (message.type === "system" && message.subtype === "status") observePermission(message.permissionMode);
            if (
              nativeInitialized &&
              !cancelled &&
              !active.finishing &&
              message.type === "stream_event" &&
              !message.parent_tool_use_id &&
              message.event.type === "content_block_delta" &&
              message.event.delta.type === "text_delta"
            ) {
              streamedCharacters += message.event.delta.text.length;
              streamText(message.event.delta.text);
            }
            if (message.type === "assistant" && message.error) {
              terminal = true;
              if (message.error === "authentication_failed" || message.error === "cloud_credential_error")
                throw new ClaudeNativeAuthenticationError("原生 Claude 认证不可用，请在原执行设备登录或检查认证配置。");
              if (message.error === "model_not_found")
                throw new ClaudeNativePreferencesRejected("原生 Claude 无法使用所选模型，请核对原配置。");
              // An upstream error body can echo credentials from native settings outside this process.
              throw new EngineFailure("Claude reported a failed execution");
            }
            if (message.type === "result" && !nativeInitialized)
              throw new EngineFailure("Claude did not confirm the native session");
          }
          if (
            !recordedContext &&
            this.options.purpose !== "title" &&
            !cancelled &&
            !closed &&
            !active.finishing &&
            this.active.get(id) === active &&
            message.type === "system" &&
            message.subtype === "init" &&
            message.session_id === sessionId
          ) {
            recordedContext = true;
            const names = Array.isArray(message.tools)
              ? message.tools.slice(0, traceToolLimit).filter(traceToolName)
              : undefined;
            try {
              this.options.onTraceContext?.({
                executionId: id,
                attempt: request.attempt,
                nativeThreadId: sessionId,
                nativeTurnId: active.target.nativeTurnId,
                ...(names ? { tools: [...new Set(names)].map((name) => ({ name, source: "claude-init" })) } : {}),
                ...(resourcesControlled
                  ? {
                      verifiedSkills: (launch?.skills ?? [])
                        .slice(0, traceToolLimit)
                        .map((skill) => skill.name)
                        .filter(traceToolName),
                    }
                  : {}),
                limited: !names || names.length !== message.tools.length,
              });
            } catch {
              // Optional trace metadata never changes the native turn result.
            }
          }
          if (
            !cancelled &&
            !closed &&
            !active.finishing &&
            this.active.get(id) === active &&
            this.options.purpose !== "title" &&
            this.options.onTrace
          ) {
            traces ??= new ClaudeTraceCollector(
              {
                executionId: id,
                attempt: request.attempt,
                nativeThreadId: sessionId,
                nativeTurnId: active.target.nativeTurnId,
              },
              this.options.onTrace,
            );
            traces.observe(message);
          }
          if (message.type === "assistant")
            for (const block of message.message.content) {
              if (block.type === "text") {
                if (!native || !message.parent_tool_use_id) output += block.text;
                if (native && nativeInitialized && !message.parent_tool_use_id) {
                  streamText(block.text.slice(streamedCharacters), true);
                  streamedCharacters = 0;
                }
              }
              if (
                !cancelled &&
                !closed &&
                !active.finishing &&
                message.session_id === sessionId &&
                block.type === "tool_use" &&
                typeof block.id === "string" &&
                block.id.length > 0 &&
                block.id.length <= 200 &&
                !/[\u0000-\u001f\u007f]/.test(block.id)
              )
                activeTools.add(block.id);
            }
          if (message.type === "user" && Array.isArray(message.message.content))
            for (const block of message.message.content)
              if (block.type === "tool_result") {
                if (
                  !cancelled &&
                  !closed &&
                  !active.finishing &&
                  this.active.get(id) === active &&
                  message.session_id === sessionId &&
                  activeTools.delete(block.tool_use_id)
                )
                  this.options.onToolCompleted?.({
                    executionId: id,
                    attempt: request.attempt,
                    nativeThreadId: sessionId,
                    nativeTurnId: active.target.nativeTurnId,
                    toolId: block.tool_use_id,
                    toolKind: "tool",
                    outcome: claudeToolResultOutcome(block.is_error),
                  });
                await resolved(block.tool_use_id);
              }
          if (message.type === "result") {
            terminal = true;
            if (message.subtype !== "success" || message.is_error)
              throw new EngineFailure("Claude reported a failed execution");
            const text = redact(output || message.result);
            if (native) {
              streamText("", true);
              if (!emitted && text) request.emitOutput(text);
            } else if (text) request.emitOutput(text);
            await finish({ output: text });
            return;
          }
        }
        if (!closed)
          await finish(
            cancelled ? { cancelled: true } : undefined,
            cancelled ? undefined : new EngineOutcomeUnknown("Claude ended without a confirmed turn result"),
          );
      } catch (failure) {
        if (!closed && !active.finishing)
          await finish(cancelled ? { cancelled: true } : undefined, cancelled ? undefined : safeFailure(failure)).catch(
            () => {},
          );
      }
    })();
    cancelNative = async () => {
      if (closed) return;
      cancelled = true;
      // The interrupt receipt is not completion. A confirmed owned-process stop is mandatory.
      if (handle && !active.finishing) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            handle.interrupt(),
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, this.options.stopTimeoutMs ?? 3000);
            }),
          ]);
        } catch {
          /* Stop the owned process even if native control is unavailable. */
        } finally {
          clearTimeout(timer);
        }
      }
      await finish({ cancelled: true });
    };
    return { completion: done.promise, cancel: cancelNative };
  }
}

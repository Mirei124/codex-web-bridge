import { ClaudeTraceCollector, claudeToolResultOutcome } from "./traces.js";
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { query, type Query, type PermissionResult, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  EngineFailure,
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
  constructor(private readonly options: LocalClaudeOptions) {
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
  start(request: EngineStartRequest): EngineExecution {
    const id = request.execution.id;
    if (this.active.has(id)) throw new EngineFailure("Execution is already active");
    const executable = this.options.executableForStart?.() ?? this.options.executable;
    const done = deferred<{ output?: string; cancelled?: boolean }>(),
      owner = this.options.processFactory?.() ?? new OwnedClaudeProcess(this.options.stopTimeoutMs);
    const nativeTurnId = randomUUID();
    let cancelNative!: () => Promise<void>;
    const active: Active = {
      target: { attempt: request.execution.attempts, nativeTurnId },
      pending: new Map(),
      finishing: false,
      cancel: () => cancelNative(),
    };
    this.active.set(id, active);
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
    const safeFailure = (failure: unknown) => {
      const message = launch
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
        launch = await this.options.prepareLaunch(request);
        if (cancelled || closed) return;
        const expectedImages = request.execution.images?.length ?? 0;
        const images = expectedImages ? await this.options.prepareImages?.(request) : undefined;
        if (expectedImages && images?.length !== expectedImages)
          throw new EngineFailure("图片未能完整准备，尚未发送模型请求。");
        if (cancelled || closed) return;
        const resourcesControlled = launch.mcpServers !== undefined || launch.skills !== undefined;
        const environment = claudeEnvironment(launch);
        mcpFile = writeClaudeMcpFile(launch.homeDirectory, launch.mcpServers ?? {});
        const previous = await this.options.sessions.load(request.conversation.id);
        if (cancelled || closed) return;
        const sessionId = previous ?? randomUUID();
        if (!previous && !resourcesControlled && this.options.purpose !== "title")
          await this.options.sessions.save(request.conversation.id, sessionId);
        if (cancelled || closed) return;
        if (!resourcesControlled) await this.options.onTurnStarted(id, sessionId, active.target.nativeTurnId);
        if (cancelled || closed) return;
        this.options.beforeTurn?.(id);
        const admission = deferred<void>();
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
                    ...(request.execution.input ? [{ type: "text" as const, text: request.execution.input }] : []),
                    ...images.map(({ mimeType, data }) => ({
                      type: "image" as const,
                      source: { type: "base64" as const, media_type: mimeType, data },
                    })),
                  ]
                : request.execution.input,
            },
          };
        }
        handle = query({
          prompt: prompt(),
          options: {
            pathToClaudeCodeExecutable: executable,
            cwd: request.conversation.cwd,
            env: environment,
            model: launch.model,
            ...(previous ? { resume: sessionId } : { sessionId }),
            systemPrompt:
              this.options.purpose === "title"
                ? (request.conversation.promptSnapshot?.text ?? "Return only a short conversation title.")
                : {
                    type: "preset",
                    preset: "claude_code",
                    append: request.conversation.promptSnapshot?.text ?? "",
                  },
            ...(this.options.purpose === "title" ? { persistSession: false, maxTurns: 1 } : {}),
            settingSources: [],
            strictMcpConfig: true,
            mcpServers: {},
            ...(mcpFile ? { extraArgs: { "mcp-config": mcpFile.path } } : {}),
            plugins: (launch.skills ?? []).map((skill) => ({ type: "local", path: skill.pluginPath })),
            skills: (launch.skills ?? []).map((skill) => skill.pluginName + ":" + skill.name),
            tools:
              this.options.purpose === "title"
                ? []
                : [
                    "Bash",
                    "Read",
                    "Write",
                    "Edit",
                    "Glob",
                    "Grep",
                    "AskUserQuestion",
                    ...(launch.skills?.length ? ["Skill"] : []),
                  ],
            enableFileCheckpointing: false,
            settings: { disableAllHooks: true, autoMemoryEnabled: false },
            spawnClaudeCodeProcess: owner.spawn,
            canUseTool: async (toolName, input, context) => {
              if (this.options.purpose === "title")
                return { behavior: "deny", message: "Title generation has no tools" };
              if (cancelled || active.finishing) return { behavior: "deny", message: "Execution is stopping" };
              const answer = deferred<PermissionResult>();
              const redactInput = (value: unknown): unknown =>
                typeof value === "string"
                  ? redactClaude(value, launch!)
                  : Array.isArray(value)
                    ? value.map(redactInput)
                    : value && typeof value === "object"
                      ? Object.fromEntries(
                          Object.entries(value).map(([key, item]) => [redactClaude(key, launch!), redactInput(item)]),
                        )
                      : value;
              if (
                context.toolUseID.includes(launch!.authentication.key) ||
                toolName.includes(launch!.authentication.key)
              )
                throw new EngineFailure("Invalid sensitive native request identity");
              const pendingRequest: ClaudePendingRequest = {
                ...active.target,
                executionId: id,
                conversationId: request.conversation.id,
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
        if (resourcesControlled) {
          await assertClaudeMcpReady(handle, launch.mcpServers ?? {});
          if (cancelled || closed || active.finishing) return;
          await assertClaudeSkillsReady(handle, launch.skills ?? []);
          if (cancelled || closed || active.finishing) return;
          if (!previous && this.options.purpose !== "title")
            await this.options.sessions.save(request.conversation.id, sessionId);
          if (cancelled || closed || active.finishing) return;
          await this.options.onTurnStarted(id, sessionId, active.target.nativeTurnId);
          if (cancelled || closed || active.finishing) return;
          this.options.beforeTurn?.(id);
        }
        admission.resolve();
        let recordedContext = false;
        for await (const message of handle) {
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
                attempt: request.execution.attempts,
                nativeThreadId: sessionId,
                nativeTurnId: active.target.nativeTurnId,
                ...(names ? { tools: [...new Set(names)].map((name) => ({ name, source: "claude-init" })) } : {}),
                ...(resourcesControlled
                  ? {
                      verifiedSkills: (launch.skills ?? [])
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
                attempt: request.execution.attempts,
                nativeThreadId: sessionId,
                nativeTurnId: active.target.nativeTurnId,
              },
              this.options.onTrace,
            );
            traces.observe(message);
          }
          if (message.type === "assistant")
            for (const block of message.message.content) {
              if (block.type === "text") output += block.text;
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
                    attempt: request.execution.attempts,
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
            const text = redactClaude(output || message.result, launch);
            if (text) request.emitOutput(text);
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

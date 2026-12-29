import type { NativeModelPreferences } from "@cwb/runtime-core";
import { codexNativeSettings } from "./native-settings.js";
import { BeforeStartConfigurationConflict, unsupportedConversationImagesMessage } from "@cwb/runtime-core";
import { CodexTraceCollector } from "./traces.js";
import { codexTitleArguments, isolatedTitleConfiguration, isolatedTitleThread } from "./title-policy.js";
import {
  CodexClient,
  CodexRpcError,
  type ApprovalDecision,
  type Json,
  type RpcNotification,
  type RpcServerRequest,
} from "@cwb/codex-client";
import {
  EngineFailure,
  NativeSkillUnavailable,
  AuxiliaryIsolationRefused,
  NativeActionRejected,
  EngineOutcomeUnknown,
  type EngineAdapter,
  type EngineExecution,
  type EngineStartRequest,
  nativeHistoryId,
  type ConversationImageData,
  type NativeRequestTarget,
  type NativeToolCompletion,
  type NativeTraceObservation,
  type NativeTraceContext,
  type NativeMcpServer,
  type NativeSkill,
} from "@cwb/runtime-core";
import { StdioCodexTransport } from "./stdio-transport.js";
import { codexTopLevelSources } from "./native-sources.js";
import { assertMcpReady, mcpThreadConfiguration } from "./mcp.js";
import { listCodexNativeSkills, skillThreadConfiguration, type CodexSkillCandidate } from "./skills.js";

/** Only native tool approval forms with no user-supplied form fields are supported. */
export function isMcpToolApproval(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const params = value as Record<string, unknown>;
  const meta = params._meta as Record<string, unknown> | undefined;
  const schema = params.requestedSchema as Record<string, unknown> | undefined;
  if (
    params.mode !== "form" ||
    typeof params.serverName !== "string" ||
    !params.serverName ||
    !meta ||
    Array.isArray(meta) ||
    meta.codex_approval_kind !== "mcp_tool_call" ||
    !schema ||
    Array.isArray(schema) ||
    schema.type !== "object" ||
    Object.keys(schema).some((key) => !["type", "properties"].includes(key))
  )
    return false;
  const properties = schema.properties;
  return (
    !!properties && typeof properties === "object" && !Array.isArray(properties) && Object.keys(properties).length === 0
  );
}

export interface CodexSessionStore {
  load(conversationId: string): Promise<string | undefined>;
  /** Must durably save the native ID before any turn is submitted. */
  save(conversationId: string, nativeThreadId: string): Promise<void>;
}

export type { NativeRequestTarget } from "@cwb/runtime-core";

export interface CodexPendingRequest {
  readonly attempt: number;
  readonly nativeTurnId: string;
  readonly executionId: string;
  readonly conversationId: string;
  readonly requestId: string | number;
  readonly method: string;
  readonly params: Json;
}

export interface CodexLaunchOptions {
  readonly environment: NodeJS.ProcessEnv;
  readonly model: string;
  readonly reasoningEffort?: string;
  readonly chatgptAuth?: {
    readonly accessToken: string;
    readonly accountId: string;
    readonly planType?: string;
    readonly expiresAt: number;
  };
  readonly mcpServers?: Readonly<Record<string, NativeMcpServer>>;
  readonly skills?: readonly NativeSkill[];
}
export interface LocalCodexOptions {
  /** Internal auxiliary request; never accepted by the business HTTP API. */
  purpose?: "title";
  executable: string;
  prepareImages?(request: EngineStartRequest): Promise<ConversationImageData[]>;
  prepareLaunch?(request: EngineStartRequest): CodexLaunchOptions;
  prepareInspection?(conversationId: string, nativeTurnId: string): CodexLaunchOptions;
  sessions: CodexSessionStore;
  /** Must durably save the pending request before publishing it to an interface. */
  onPendingRequest(request: CodexPendingRequest): Promise<void>;
  /** Synchronous final service/policy check immediately before submitting a native turn. */
  beforeTurn?(executionId: string): void;
  onReasoningEffortResolved?(executionId: string, effort: string): Promise<void>;
  onTurnStarted?(executionId: string, nativeThreadId: string, nativeTurnId: string): Promise<void>;
  onRequestResolved?(executionId: string, requestId: string | number, target: NativeRequestTarget): Promise<void>;
  onLifecycleError?(executionId: string, error: unknown): void;
  onToolCompleted?(completion: NativeToolCompletion): void;
  onTrace?(observation: NativeTraceObservation): void;
  onTraceContext?(observation: NativeTraceContext): void;
  onAuthenticationRequired?(executionId: string): void;
  /** Test seam for an actual JSONL fixture subprocess; production uses Codex's stdio transport. */
  transportFactory?: (cwd: string) => StdioCodexTransport;
  requestTimeoutMs?: number;
  interruptTimeoutMs?: number;
}

export interface CodexNativeTurnInput {
  readonly requestId: string;
  readonly cwd: string;
  readonly text: string;
  readonly existing?: { nativeId: string; provider: string };
  readonly preferences?: NativeModelPreferences;
  readonly skill?: CodexSkillCandidate;
  readonly images?: ConversationImageData[];
}

export interface CodexNativeThread {
  readonly nativeId: string;
  readonly cwd: string;
  readonly provider: string;
}

export class CodexNativeWriterBusy extends Error {}

export interface CodexNativeOptions extends Omit<
  LocalCodexOptions,
  "purpose" | "sessions" | "prepareLaunch" | "prepareInspection" | "prepareImages"
> {
  readonly purpose: "native";
  readonly environment: NodeJS.ProcessEnv;
  onThreadReady(thread: CodexNativeThread): Promise<void>;
  onNativeSettings?(settings: ReturnType<typeof codexNativeSettings>): void;
}

interface CodexAttempt {
  readonly id: string;
  readonly conversationId?: string;
  readonly cwd: string;
  readonly input: string;
  readonly attempt: number;
  readonly prompt?: string;
  readonly imageCount: number;
  readonly prepareImages?: () => Promise<ConversationImageData[] | undefined>;
  readonly emitOutput: (text: string) => void;
  readonly existingNative?: CodexNativeTurnInput["existing"];
  readonly nativePreferences?: NativeModelPreferences;
  readonly nativeSkill?: CodexSkillCandidate;
}

const nativeArgs = [
  "-c",
  "check_for_update_on_startup=false",
  "-c",
  "features.daemon_auto_start=false",
  "app-server",
  "--listen",
  "stdio://",
];

interface Active {
  client: CodexClient;
  transport: StdioCodexTransport;
  requests: Map<string | number, { request: CodexPendingRequest; ready: Promise<void>; submitted: boolean }>;
  cancel(): Promise<void>;
  release(): Promise<void>;
  assertTarget(target: NativeRequestTarget): void;
  steer(attempt: number, nativeTurnId: string, text: string): Promise<void>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** One owned app-server per attempt, reusing native history by durable thread ID. */
export class LocalCodexAdapter implements EngineAdapter {
  readonly id = "codex";
  readonly capabilities = Object.freeze({
    changeDirectoryInSession: true,
    insertAtToolBoundary: false,
    releaseExecutionWhileWaiting: false,
  });
  private readonly active = new Map<string, Active>();

  constructor(private readonly options: LocalCodexOptions | CodexNativeOptions) {
    if (
      options.purpose !== "native" &&
      !options.transportFactory &&
      (!options.prepareLaunch || !options.prepareInspection)
    )
      throw new Error("App-owned launch and inspection configuration are required");
  }

  async steerExecution(executionId: string, attempt: number, nativeTurnId: string, text: string): Promise<void> {
    try {
      const active = this.active.get(executionId);
      if (!active) throw new NativeActionRejected("Target execution is no longer active");
      await active.steer(attempt, nativeTurnId, text);
    } catch (error) {
      if (error instanceof CodexRpcError) throw new NativeActionRejected(error.message);
      throw error;
    }
  }

  start(request: EngineStartRequest): EngineExecution {
    if (this.active.has(request.execution.id)) throw new Error("Execution is already active");
    const options = this.options;
    if (options.purpose === "native") throw Error("Native Codex requires its own execution entry");
    return this.execute(
      {
        id: request.execution.id,
        conversationId: request.conversation.id,
        cwd: request.conversation.cwd,
        input: request.execution.input,
        attempt: request.execution.attempts,
        prompt: request.conversation.promptSnapshot?.text,
        imageCount: request.execution.images?.length ?? 0,
        prepareImages: async () => options.prepareImages?.(request),
        emitOutput: request.emitOutput,
      },
      options.prepareLaunch?.(request),
    );
  }

  startNative(request: CodexNativeTurnInput, emitOutput: (text: string) => void): EngineExecution {
    if (this.options.purpose !== "native") throw Error("Managed Codex cannot execute native sessions");
    return this.execute({
      id: request.requestId,
      cwd: request.cwd,
      input: request.text,
      attempt: 1,
      existingNative: request.existing,
      nativePreferences: request.preferences,
      nativeSkill: request.skill,
      imageCount: request.images?.length ?? 0,
      prepareImages: async () => request.images,
      emitOutput,
    });
  }

  async releaseNative(requestId: string): Promise<void> {
    if (this.options.purpose !== "native") throw Error("Managed execution cannot be released by the native entry");
    await this.active.get(requestId)?.release();
  }

  private async openNativeThread(client: CodexClient, request: CodexAttempt): Promise<CodexNativeThread> {
    type Thread = {
      id?: unknown;
      cwd?: unknown;
      modelProvider?: unknown;
      status?: { type?: unknown };
      source?: unknown;
      parentThreadId?: unknown;
      ephemeral?: unknown;
    };
    const existing = request.existingNative;
    const report = (reply: unknown) => {
      if (this.options.purpose === "native") this.options.onNativeSettings?.(codexNativeSettings(reply));
    };
    if (existing) {
      const { thread } = await client.request<{ thread: Thread }>("thread/read", {
        threadId: existing.nativeId,
        includeTurns: false,
      });
      if (thread?.status?.type === "active") throw new CodexNativeWriterBusy("原生 Codex 会话正在运行，请仅浏览。");
      if (
        thread?.id !== existing.nativeId ||
        thread.cwd !== request.cwd ||
        thread.modelProvider !== existing.provider ||
        !["notLoaded", "idle"].includes(String(thread.status?.type)) ||
        thread.parentThreadId ||
        thread.ephemeral === true ||
        !codexTopLevelSources.includes(String(thread.source))
      )
        throw Error("原生 Codex 会话身份、工作目录、Provider 或状态不匹配。");
    }
    const resumed = await client
      .request<{ thread: Thread; cwd?: unknown; modelProvider?: unknown }>(
        existing ? "thread/resume" : "thread/start",
        existing ? { threadId: existing.nativeId } : { cwd: request.cwd, ephemeral: false },
      )
      .catch((error: unknown) => {
        if (
          existing &&
          error instanceof CodexRpcError &&
          /active writer|already loaded|thread is busy/i.test(error.message)
        )
          throw new CodexNativeWriterBusy("原生 Codex 会话由其他进程持有，请仅浏览。");
        throw error;
      });
    const { thread } = resumed;
    if (thread?.status?.type === "active") throw new CodexNativeWriterBusy("原生 Codex 会话正在运行，请仅浏览。");
    if (
      !nativeHistoryId(thread?.id) ||
      thread.cwd !== request.cwd ||
      resumed.cwd !== request.cwd ||
      thread.status?.type !== "idle" ||
      thread.ephemeral === true ||
      thread.parentThreadId ||
      typeof resumed.modelProvider !== "string" ||
      !resumed.modelProvider ||
      thread.modelProvider !== resumed.modelProvider ||
      (existing && (thread.id !== existing.nativeId || resumed.modelProvider !== existing.provider))
    )
      throw Error("原生 Codex 返回的会话、工作目录或 Provider 无法核实。");
    report(resumed);
    return { nativeId: thread.id, cwd: request.cwd, provider: resumed.modelProvider };
  }

  private execute(request: CodexAttempt, launch?: CodexLaunchOptions): EngineExecution {
    if (this.active.has(request.id)) throw new Error("Execution is already active");
    const native = this.options.purpose === "native" ? this.options : undefined;
    const managed = this.options.purpose !== "native" ? this.options : undefined;
    const transport =
      this.options.transportFactory?.(request.cwd) ??
      new StdioCodexTransport(
        this.options.executable,
        request.cwd,
        native ? nativeArgs : this.options.purpose === "title" ? codexTitleArguments : undefined,
        native?.environment ?? launch!.environment,
      );
    const client = new CodexClient({
      url: "stdio://",
      transportFactory: () => transport,
      requestTimeoutMs: this.options.requestTimeoutMs ?? 30_000,
      connectTimeoutMs: this.options.requestTimeoutMs ?? 10_000,
      clientInfo: {
        name: native ? "native_session" : this.options.purpose === "title" ? "cwb-title" : "cwb-runtime",
        version: "0.1.0",
      },
    });
    const done = deferred<{ output?: string; cancelled?: boolean }>();
    const ready = deferred<void>();
    // A start failure can happen without anyone awaiting cancellation readiness.
    void ready.promise.catch(() => {});
    let nativeThreadId: string | undefined;
    let turnId: string | undefined;
    let output = "";
    let traces: CodexTraceCollector | undefined;
    const messages = new Map<string, string>();
    const completedTools = new Set<string>();
    let cancelRequested = false;
    let finishing = false;
    let stopFailure: unknown;
    let pendingOutcome: { result?: { output?: string; cancelled?: boolean }; error?: unknown } = {};
    let startingTurn = false;
    let turnSubmitted = false;
    let terminalConfirmed = false;
    const earlyNotifications: RpcNotification[] = [];
    const earlyRequests: RpcServerRequest[] = [];
    const resolutions = new Map<string | number, Promise<void>>();
    const requests: Active["requests"] = new Map();
    const finish = async (result?: { output?: string; cancelled?: boolean }, error?: unknown) => {
      if (finishing) return;
      finishing = true;
      pendingOutcome = { result, error };
      stopFailure = undefined;
      try {
        await transport.stop();
        traces?.close();
        for (const [id, pending] of requests) {
          // If initial persistence failed there is no valid pending request to resolve.
          try {
            await pending.ready;
          } catch {
            requests.delete(id);
            continue;
          }
          await resolved(id);
        }
        this.active.delete(request.id);
        if (error) done.reject(error);
        else done.resolve(result ?? {});
      } catch (failure) {
        // Never claim a stopped attempt if its owned process cannot be stopped.
        stopFailure = failure;
        finishing = false;
        try {
          this.options.onLifecycleError?.(request.id, failure);
        } catch {
          /* Diagnostic failure cannot confirm a stop. */
        }
      }
    };
    const fail = (error: unknown) => {
      const failure =
        turnSubmitted && !terminalConfirmed
          ? new EngineOutcomeUnknown(error instanceof Error ? error.message : String(error))
          : error;
      ready.reject(failure);
      void finish(undefined, failure);
    };
    const resolved = (id: string | number): Promise<void> => {
      const existing = resolutions.get(id);
      if (existing) return existing;
      const pending = requests.get(id);
      if (!pending) return Promise.resolve();
      const resolution = (async () => {
        await pending.ready;
        await this.options.onRequestResolved?.(request.id, id, {
          attempt: pending.request.attempt,
          nativeTurnId: pending.request.nativeTurnId,
        });
        requests.delete(id);
      })().finally(() => {
        resolutions.delete(id);
      });
      resolutions.set(id, resolution);
      return resolution;
    };
    const onNotification = (notification: RpcNotification) => {
      const params = notification.params as Record<string, Json> | undefined;
      if (!params || params.threadId !== nativeThreadId || finishing) return;
      if (startingTurn) {
        earlyNotifications.push(notification);
        return;
      }
      if (
        this.options.purpose === "title" &&
        params.turnId === turnId &&
        (notification.method === "item/started" || notification.method === "item/completed")
      ) {
        const item = params.item as Record<string, Json> | undefined;
        if (
          item &&
          !["userMessage", "agentMessage", "reasoning", "plan", "contextCompaction"].includes(String(item.type))
        ) {
          fail(new EngineFailure("Codex 辅助任务出现非文本工具事件，已停止。", false));
          return;
        }
      }
      try {
        traces?.observe(notification.method, params);
      } catch (error) {
        fail(error);
        return;
      }
      if (
        notification.method === "item/agentMessage/delta" &&
        params.turnId === turnId &&
        typeof params.delta === "string"
      ) {
        const id = typeof params.itemId === "string" ? params.itemId : "message";
        messages.set(id, (messages.get(id) ?? "") + params.delta);
        output = [...messages.values()].join("\n");
        request.emitOutput(params.delta);
      }
      if (notification.method === "item/completed" && params.turnId === turnId) {
        const item = params.item as Record<string, Json> | undefined;
        const kinds = {
          commandExecution: "command",
          fileChange: "file-change",
          mcpToolCall: "mcp",
          dynamicToolCall: "dynamic",
          webSearch: "web-search",
          imageView: "image-view",
        } as const;
        const toolKind =
          item && typeof item.type === "string" && Object.hasOwn(kinds, item.type)
            ? kinds[item.type as keyof typeof kinds]
            : undefined;
        if (
          !cancelRequested &&
          toolKind &&
          typeof item?.id === "string" &&
          item.id.length > 0 &&
          item.id.length <= 200 &&
          !/[\u0000-\u001f\u007f]/.test(item.id) &&
          !completedTools.has(item.id)
        ) {
          try {
            this.options.onToolCompleted?.({
              executionId: request.id,
              attempt: request.attempt,
              nativeThreadId: nativeThreadId!,
              nativeTurnId: turnId!,
              toolId: item.id,
              toolKind,
              outcome: item.status === "failed" ? "failed" : item.status === "completed" ? "completed" : "unknown",
            });
            completedTools.add(item.id);
          } catch (error) {
            fail(error);
          }
        }
        if (item?.type === "agentMessage" && typeof item.id === "string" && typeof item.text === "string") {
          const previous = messages.get(item.id) ?? "";
          messages.set(item.id, item.text);
          output = [...messages.values()].join("\n");
          if (item.text.startsWith(previous) && item.text.length > previous.length)
            request.emitOutput(item.text.slice(previous.length));
        }
      }
      if (
        notification.method === "serverRequest/resolved" &&
        (typeof params.requestId === "string" || typeof params.requestId === "number")
      )
        void resolved(params.requestId).catch(fail);
      if (notification.method === "turn/completed") {
        const turn = params.turn as Record<string, Json> | undefined;
        if (!turn || turn.id !== turnId) return;
        terminalConfirmed = ["completed", "interrupted", "failed"].includes(String(turn.status));
        if (turn.status === "failed") {
          const error = turn.error as Record<string, Json> | undefined;
          fail(new EngineFailure(typeof error?.message === "string" ? error.message : "Codex turn failed"));
        } else if (turn.status === "completed" || turn.status === "interrupted") {
          void finish({ output, cancelled: turn.status === "interrupted" });
        }
      }
    };
    const onRequest = (rpc: RpcServerRequest) => {
      if (rpc.method === "account/chatgptAuthTokens/refresh" && launch?.chatgptAuth) {
        if (finishing) return;
        let failure: unknown = new EngineFailure(
          "ChatGPT 登录已失效，请在原生 Codex 重新登录，再显式重新导入 auth.json；应用不会自动刷新。",
          false,
        );
        try {
          this.options.onAuthenticationRequired?.(request.id);
        } catch (error) {
          failure = error;
        }
        // Do not reject-and-continue: the native client otherwise retries refresh/model requests.
        fail(failure);
        return;
      }
      if (this.options.purpose === "title") {
        client.rejectRequest(rpc.id, "Auxiliary sessions do not accept tool or interaction requests");
        if (!finishing) fail(new EngineFailure("Codex 辅助任务出现原生工具或交互请求，已停止。", false));
        return;
      }
      const params = rpc.params as Record<string, Json> | undefined;
      if (startingTurn) {
        earlyRequests.push(rpc);
        return;
      }
      if (!params || params.threadId !== nativeThreadId || params.turnId !== turnId || finishing) {
        client.rejectRequest(rpc.id, "Request does not belong to the active execution");
        return;
      }
      if (
        ![
          "item/commandExecution/requestApproval",
          "item/fileChange/requestApproval",
          "item/tool/requestUserInput",
        ].includes(rpc.method) &&
        !(rpc.method === "mcpServer/elicitation/request" && isMcpToolApproval(params))
      ) {
        client.rejectRequest(rpc.id, "This server request is not supported by the local runtime yet");
        return;
      }
      const pending = Object.freeze({
        attempt: request.attempt,
        nativeTurnId: turnId!,
        executionId: request.id,
        conversationId: request.conversationId ?? nativeThreadId!,
        requestId: rpc.id,
        method: rpc.method,
        params: rpc.params ?? null,
      });
      // Install synchronously to permit a service to resolve immediately after publishing.
      const stored = Promise.resolve().then(() => this.options.onPendingRequest(pending));
      requests.set(rpc.id, { request: pending, ready: stored, submitted: false });
      void stored.catch(fail);
    };
    client.on("notification", (notification) => {
      try {
        onNotification(notification);
      } catch (error) {
        fail(error);
      }
    });
    client.on("request", (rpc) => {
      try {
        onRequest(rpc);
      } catch (error) {
        fail(error);
      }
    });
    client.on("transportClose", () => {
      if (!finishing) fail(new EngineFailure("Codex transport closed; execution outcome requires review"));
    });
    client.on("transportError", (error) => {
      if (!finishing) fail(error);
    });
    client.on("protocolError", (error) => {
      if (!finishing) fail(error);
    });
    let cancellation: Promise<void> | undefined;
    const cancel = () => {
      cancelRequested = true;
      if (cancellation) return cancellation;
      cancellation = (async () => {
        if (stopFailure) {
          await finish(pendingOutcome.result, pendingOutcome.error);
          if (stopFailure) throw stopFailure;
          await done.promise;
          return;
        }
        if (!turnSubmitted) {
          ready.resolve();
          await finish({ cancelled: true });
          if (stopFailure) throw stopFailure;
          await done.promise;
          return;
        }
        await ready.promise;
        if (finishing) {
          await done.promise;
          return;
        }
        await client.interruptTurn(nativeThreadId!, turnId!);
        // RPC acknowledgement is not confirmation. Only the matching terminal turn event is.
        await withTimeout(done.promise, this.options.interruptTimeoutMs ?? 10_000, "Codex interrupt was not confirmed");
      })().finally(() => {
        cancellation = undefined;
      });
      return cancellation;
    };
    this.active.set(request.id, {
      client,
      transport,
      requests,
      cancel,
      release: async () => {
        if (!finishing) {
          const error =
            turnSubmitted && !terminalConfirmed
              ? new EngineOutcomeUnknown("原生进程已请求关闭，原回合结果需要核对。")
              : pendingOutcome.error;
          await finish(pendingOutcome.result, error);
        }
        if (stopFailure) throw stopFailure;
        await done.promise.catch(() => {});
      },
      assertTarget: (target) => {
        if (
          finishing ||
          cancellation ||
          !turnId ||
          target.attempt !== request.attempt ||
          target.nativeTurnId !== turnId
        )
          throw new Error("Native request target is no longer active");
      },
      steer: async (attempt, expectedTurnId, text) => {
        if (
          finishing ||
          cancellation ||
          !turnId ||
          !nativeThreadId ||
          turnId !== expectedTurnId ||
          request.attempt !== attempt
        )
          throw new CodexRpcError("Target turn is no longer available for steering", -32600);
        const response = (await client.steerTurn(nativeThreadId, text, expectedTurnId)) as { turnId?: string };
        if (response.turnId !== expectedTurnId)
          throw new Error("Codex steering acknowledgement has an unexpected turn ID");
      },
    });
    const stopping = () => finishing || !!stopFailure || !!cancellation;
    void (async () => {
      await client.connect();
      if (stopping()) return;
      if (launch?.chatgptAuth) {
        if (launch.chatgptAuth.expiresAt <= Date.now()) {
          this.options.onAuthenticationRequired?.(request.id);
          throw new EngineFailure("ChatGPT 登录已过期，请在原生 Codex 重新登录后重新导入 auth.json。", false);
        }
        try {
          await client.request("account/login/start", {
            type: "chatgptAuthTokens",
            accessToken: launch.chatgptAuth.accessToken,
            chatgptAccountId: launch.chatgptAuth.accountId,
            ...(launch.chatgptAuth.planType ? { chatgptPlanType: launch.chatgptAuth.planType } : {}),
          });
        } catch (error) {
          if (error instanceof CodexRpcError) {
            if (error.code === -32601)
              throw new EngineFailure("当前Codex不支持外部ChatGPT登录，请升级原生Codex后重试。", false);
            this.options.onAuthenticationRequired?.(request.id);
            throw new EngineFailure("ChatGPT登录被拒绝，请在原生Codex重新登录后显式重新导入auth.json。", false);
          }
          throw error;
        }
        if (stopping()) return;
      }
      if (this.options.purpose === "title") {
        const effective = await client.request("config/read", { cwd: request.cwd }).catch(() => undefined);
        if (stopping()) return;
        if (!isolatedTitleConfiguration(effective)) throw new AuxiliaryIsolationRefused();
      }
      let effort = launch?.reasoningEffort;
      if (launch && (!effort || request.imageCount)) {
        const cursors = new Set<string>();
        let cursor: string | undefined;
        do {
          let catalog;
          try {
            catalog = await client.request<{
              data: Array<{ id: string; model: string; defaultReasoningEffort: string; inputModalities?: unknown }>;
              nextCursor?: string | null;
            }>("model/list", { includeHidden: true, limit: 100, ...(cursor ? { cursor } : {}) });
          } catch (error) {
            if (!effort) throw error;
            break; // With a concrete effort, absent modality metadata is advisory.
          }
          if (stopping()) return;
          const entry = catalog.data?.find((item) => item.model === launch.model || item.id === launch.model);
          if (entry) {
            const modalities = entry.inputModalities;
            if (
              request.imageCount &&
              Array.isArray(modalities) &&
              modalities.includes("text") &&
              !modalities.includes("image")
            )
              throw new BeforeStartConfigurationConflict(unsupportedConversationImagesMessage, "unsupported-images");
            effort ??= entry.defaultReasoningEffort;
            break;
          }
          const next = catalog.nextCursor;
          if (!next) break;
          if (cursors.has(next) || cursors.size >= 100) {
            if (effort) break;
            throw new EngineFailure("引擎模型目录分页无效或过大，尚未提交模型回合。");
          }
          cursors.add(next);
          cursor = next;
        } while (true);
        if (!effort) throw new BeforeStartConfigurationConflict("模型不在引擎目录中，请手动选择推理档位后继续。");
      }
      if (launch) {
        if (!effort || !["none", "minimal", "low", "medium", "high", "xhigh"].includes(effort))
          throw new BeforeStartConfigurationConflict("引擎返回了不支持的默认推理档位，尚未提交模型回合。");
        if (!this.options.onReasoningEffortResolved)
          throw new EngineFailure("缺少推理档位持久化边界，尚未提交模型回合。");
        await this.options.onReasoningEffortResolved(request.id, effort);
        if (stopping()) return;
      }
      let catalog: Awaited<ReturnType<typeof assertMcpReady>> | undefined;
      if (native) {
        const thread = await this.openNativeThread(client, request);
        if (stopping()) return;
        nativeThreadId = thread.nativeId;
        if (request.nativeSkill) {
          const catalog = await listCodexNativeSkills(client, request.cwd);
          if (
            !catalog.some(
              ({ name, path, stamp }) =>
                name === request.nativeSkill!.name &&
                path === request.nativeSkill!.path &&
                stamp === request.nativeSkill!.stamp,
            )
          )
            throw new NativeSkillUnavailable();
          if (stopping()) return;
        }
        await native.onThreadReady(thread);
        if (stopping()) return;
      } else {
        const existing =
          this.options.purpose === "title" ? undefined : await managed!.sessions.load(request.conversationId!);
        if (stopping()) return;
        const resourceConfig =
          launch?.mcpServers !== undefined
            ? await mcpThreadConfiguration(client, request.cwd, launch.mcpServers)
            : undefined;
        const skillConfig =
          launch?.skills !== undefined ? await skillThreadConfiguration(client, request.cwd, launch.skills) : undefined;
        if (stopping()) return;
        const response = await client.request<{ thread: { id: string } }>(existing ? "thread/resume" : "thread/start", {
          ...(existing
            ? { threadId: existing }
            : {
                ephemeral: this.options.purpose === "title",
                serviceName: this.options.purpose === "title" ? "cwb-title" : "cwb-runtime",
              }),
          cwd: request.cwd,
          ...(resourceConfig || skillConfig
            ? {
                config: {
                  ...((resourceConfig as Record<string, Json>) ?? {}),
                  ...((skillConfig as Record<string, Json>) ?? {}),
                },
              }
            : {}),
          ...(launch ? { model: launch.model, modelProvider: "custom" } : {}),
          ...(request.prompt ? { developerInstructions: request.prompt } : {}),
          approvalPolicy: this.options.purpose === "title" ? "never" : "on-request",
          approvalsReviewer: "user",
          sandbox: this.options.purpose === "title" ? "read-only" : "workspace-write",
        });
        if (stopping()) return;
        if (typeof response.thread?.id !== "string") throw new Error("Codex returned no native thread ID");
        nativeThreadId = response.thread.id;
        if (this.options.purpose === "title" && !isolatedTitleThread(response)) throw new AuxiliaryIsolationRefused();
        catalog =
          launch?.mcpServers === undefined
            ? undefined
            : await assertMcpReady(client, nativeThreadId, launch.mcpServers);
        if (stopping()) return;
        // A new thread that failed readiness has no model history and may have no resumable rollout.
        if (this.options.purpose !== "title") await managed!.sessions.save(request.conversationId!, nativeThreadId);
        if (stopping()) return;
      }
      const expectedImages = request.imageCount;
      const images = expectedImages ? await request.prepareImages?.() : undefined;
      if (expectedImages && images?.length !== expectedImages)
        throw new EngineFailure("图片未能完整准备，尚未发送模型请求。");
      if (stopping()) return;
      this.options.beforeTurn?.(request.id);
      startingTurn = true;
      turnSubmitted = true;
      const started = (await client
        .startTurn(
          nativeThreadId,
          request.input,
          native ? undefined : request.id,
          native ? undefined : request.cwd,
          launch
            ? { model: launch.model, effort: effort! }
            : native
              ? { model: request.nativePreferences?.model, effort: request.nativePreferences?.effort }
              : undefined,
          images?.map(({ mimeType, data }) => ({ type: "image", url: `data:${mimeType};base64,${data}` })),
          request.nativeSkill && { type: "skill", name: request.nativeSkill.name, path: request.nativeSkill.path },
        )
        .catch((error: unknown) => {
          if (native && error instanceof CodexRpcError) turnSubmitted = false;
          throw error;
        })) as { turn: { id: string } };
      if (typeof started.turn?.id !== "string") throw new Error("Codex returned no turn ID");
      turnId = started.turn.id;
      if (this.options.purpose !== "title" && this.options.onTrace)
        traces = new CodexTraceCollector(
          {
            executionId: request.id,
            attempt: request.attempt,
            nativeThreadId,
            nativeTurnId: turnId,
          },
          this.options.onTrace,
        );
      await this.options.onTurnStarted?.(request.id, nativeThreadId, turnId);
      if (this.options.purpose !== "title") {
        try {
          this.options.onTraceContext?.({
            executionId: request.id,
            attempt: request.attempt,
            nativeThreadId,
            nativeTurnId: turnId,
            ...(catalog?.tools ? { tools: catalog.tools } : {}),
            ...(launch?.skills
              ? {
                  verifiedSkills: launch.skills
                    .slice(0, 128)
                    .map((skill) => skill.name)
                    .filter((name) => /^[A-Za-z0-9_./:-]{1,128}$/.test(name)),
                }
              : {}),
            limited: catalog?.limited ?? false,
          });
        } catch {
          // Optional trace metadata never changes the native turn result.
        }
      }
      startingTurn = false;
      ready.resolve();
      for (const notification of earlyNotifications) onNotification(notification);
      earlyNotifications.length = 0;
      for (const rpc of earlyRequests) onRequest(rpc);
      earlyRequests.length = 0;
    })().catch(fail);
    return { completion: done.promise, cancel };
  }

  async respondApproval(
    executionId: string,
    requestId: string | number,
    decision: ApprovalDecision,
    target: NativeRequestTarget,
  ): Promise<void> {
    const active = this.requireActive(executionId);
    active.assertTarget(target);
    const pending = active.requests.get(requestId);
    if (
      !pending ||
      (!["item/commandExecution/requestApproval", "item/fileChange/requestApproval"].includes(pending.request.method) &&
        !(pending.request.method === "mcpServer/elicitation/request" && isMcpToolApproval(pending.request.params)))
    )
      throw new Error("Approval request is no longer pending");
    await pending.ready;
    active.assertTarget(target);
    if (pending.submitted) throw new Error("Approval response has already been submitted");
    if (!["accept", "decline", "cancel"].includes(decision)) throw new Error("Only single-use approvals are supported");
    if (pending.request.method === "mcpServer/elicitation/request")
      active.client.respond(
        requestId,
        decision === "accept" ? { action: "accept", content: {} } : { action: decision },
      );
    else active.client.respondToApproval(requestId, decision);
    pending.submitted = true;
  }

  async respondUserInput(
    executionId: string,
    requestId: string | number,
    answers: Record<string, string[]>,
    target: NativeRequestTarget,
  ): Promise<void> {
    const active = this.requireActive(executionId);
    active.assertTarget(target);
    const pending = active.requests.get(requestId);
    if (!pending || pending.request.method !== "item/tool/requestUserInput")
      throw new Error("Input request is no longer pending");
    await pending.ready;
    active.assertTarget(target);
    if (pending.submitted) throw new Error("Input response has already been submitted");
    active.client.respondToUserInput(requestId, answers);
    pending.submitted = true;
  }

  /** Read history only: no thread/resume and no model turn. Undefined is not evidence of termination. */
  async inspectTurn(
    conversationId: string,
    cwd: string,
    nativeTurnId: string,
  ): Promise<{ status: string; output?: string } | undefined> {
    if (this.options.purpose === "native") throw Error("Use native history to inspect independent Codex sessions");
    const nativeId = await this.options.sessions.load(conversationId);
    if (!nativeId) return undefined;
    const launch = this.options.prepareInspection?.(conversationId, nativeTurnId);
    const transport =
      this.options.transportFactory?.(cwd) ??
      new StdioCodexTransport(this.options.executable, cwd, undefined, launch!.environment);
    const client = new CodexClient({
      url: "stdio://",
      transportFactory: () => transport,
      requestTimeoutMs: this.options.requestTimeoutMs ?? 30_000,
    });
    try {
      await client.connect();
      const result = await client.request<{
        thread: { turns: Array<{ id: string; status: string; items?: Array<{ type: string; text?: string }> }> };
      }>("thread/read", { threadId: nativeId, includeTurns: true });
      const turn = result.thread.turns.find((value) => value.id === nativeTurnId);
      if (!turn) return undefined;
      return {
        status: turn.status,
        output: turn.items
          ?.filter((item) => item.type === "agentMessage")
          .map((item) => item.text ?? "")
          .join("\n"),
      };
    } finally {
      await transport.stop();
    }
  }

  private requireActive(id: string): Active {
    const active = this.active.get(id);
    if (!active) throw new Error("Execution is not active");
    return active;
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

import { createHash, randomBytes } from "node:crypto";
import type { EngineStartRequest, NativeMcpServer, StoredExecution, Conversation } from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { LocalMcpHttp, type LocalMcpScope, type LocalMcpResult } from "../local-mcp-http.js";
import { proactiveRememberTool, rememberTool } from "../agent-memory.js";
import { RuntimeServiceError } from "../service-errors.js";
import { KnowledgePathOccupied } from "../knowledge-files.js";
import { KnowledgeFileError, type KnowledgeService } from "../knowledge-service.js";
import { canWriteKnowledgeFromMessage } from "./authorization.js";
import { cronTools } from "../cron/tools.js";
import { KnowledgeProposals } from "./proposals.js";
import { runKnowledgeWriteTool, writeTools } from "./agent-write.js";
import { runKnowledgeTool, tools, KnowledgeToolError } from "./agent-search.js";

export const knowledgeMcpName = "cwb_internal_knowledge";

interface Attempt extends LocalMcpScope {
  token: string;
  executionId: string;
  attempt: number;
  conversationId: string;
  agentId: string;
  active: boolean;
  requests: Map<string | number, AbortController>;
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const key = (id: string, attempt: number) => `${id}:${attempt}`;
const reply = (value: unknown, isError = false): LocalMcpResult => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  ...(isError ? { isError: true } : {}),
});

/** The listener and document root belong to the process that executes the native attempt. */
export class KnowledgeTools {
  private started = false;
  private sealed = false;
  private readonly tokens = new Map<string, Attempt>();
  private readonly attempts = new Map<string, Attempt>();
  readonly proposals: KnowledgeProposals;
  private readonly http: LocalMcpHttp<Attempt>;

  constructor(
    private readonly options: {
      knowledge: KnowledgeService;
      store: RuntimeStorage;
      assertReadable(): void;
      canRemember(conversation: Conversation, execution: StoredExecution): boolean;
      canRememberProactively(conversation: Conversation, execution: StoredExecution): boolean;
      remember(conversation: Conversation, execution: StoredExecution, args: unknown): unknown;
      cron?(execution: StoredExecution, name: string, args: unknown): unknown;
      active(executionId: string, attempt: number): boolean;
      commit: ConstructorParameters<typeof KnowledgeProposals>[0]["commit"];
      safe: ConstructorParameters<typeof KnowledgeProposals>[0]["safe"];
    },
  ) {
    this.proposals = new KnowledgeProposals(options);
    this.http = new LocalMcpHttp({
      name: knowledgeMcpName,
      authorize: (token) => {
        const scope = this.tokens.get(hash(token));
        if (!scope) throw Error("Unauthorized");
        return scope;
      },
      check: (scope) => {
        this.conversation(scope);
      },
      tools: (scope) => {
        const conversation = this.conversation(scope);
        const execution = options.store.execution(scope.executionId)!;
        return [
          ...tools,
          ...writeTools,
          ...(options.cron ? cronTools : []),
          ...(options.canRemember(conversation, execution)
            ? [options.canRememberProactively(conversation, execution) ? proactiveRememberTool : rememberTool]
            : []),
        ];
      },
      call: (scope, name, args, id) => this.call(scope, name, args, id),
      cancel: (scope, id) => scope.requests.get(id)?.abort(),
      lost: (scope, id) => scope.requests.get(id)?.abort(),
    });
  }

  async start() {
    await this.http.start();
    this.started = true;
  }

  seal() {
    this.sealed = true;
    for (const scope of this.attempts.values()) this.revokeAttempt(scope);
    this.http.seal();
  }

  async close() {
    this.seal();
    await this.http.close();
    this.attempts.clear();
    this.tokens.clear();
  }

  prepare(request: EngineStartRequest) {
    if (!this.started || this.sealed) return;
    const execution = request.execution;
    const id = key(execution.id, execution.attempts);
    if (this.attempts.has(id)) return;
    const scope: Attempt = {
      token: randomBytes(32).toString("base64url"),
      executionId: execution.id,
      attempt: execution.attempts,
      conversationId: execution.conversationId,
      agentId: execution.agentId,
      active: true,
      requests: new Map(),
    };
    this.attempts.set(id, scope);
    this.tokens.set(hash(scope.token), scope);
  }

  compose(request: EngineStartRequest, mcpServers: Readonly<Record<string, NativeMcpServer>>) {
    const scope = this.attempts.get(key(request.execution.id, request.execution.attempts));
    if (!scope?.active) return mcpServers;
    if (Object.hasOwn(mcpServers, knowledgeMcpName))
      throw new RuntimeServiceError("所选 MCP 与内置知识库工具同名，请修改资源名称。", 409);
    return {
      ...mcpServers,
      [knowledgeMcpName]: {
        transport: "http" as const,
        url: this.http.url,
        headers: { Authorization: `Bearer ${scope.token}` },
      },
    };
  }

  secrets(id: string): string[] {
    return [...this.attempts.values()].filter((scope) => scope.executionId === id).map((scope) => scope.token);
  }

  revoke(id: string) {
    for (const scope of this.attempts.values()) if (scope.executionId === id) this.revokeAttempt(scope);
  }

  release(id: string, attempt: number) {
    const identity = key(id, attempt);
    const scope = this.attempts.get(identity);
    if (scope) {
      this.revokeAttempt(scope);
      this.attempts.delete(identity);
    }
  }

  private revokeAttempt(scope: Attempt) {
    scope.active = false;
    this.tokens.delete(hash(scope.token));
    for (const controller of scope.requests.values()) controller.abort();
  }

  private conversation(scope: Attempt) {
    this.options.assertReadable();
    const execution = this.options.store.execution(scope.executionId);
    const conversation = this.options.store.conversation(scope.conversationId);
    if (
      this.sealed ||
      !scope.active ||
      execution?.status !== "running" ||
      execution.attempts !== scope.attempt ||
      execution.agentId !== scope.agentId ||
      execution.conversationId !== scope.conversationId ||
      !conversation ||
      conversation.agentId !== scope.agentId ||
      !this.options.active(scope.executionId, scope.attempt)
    )
      throw new KnowledgeToolError("知识库工具凭据不属于当前活动执行。");
    return conversation;
  }

  private async call(scope: Attempt, name: string, args: unknown, id: string | number) {
    if (scope.requests.has(id)) return reply({ message: "同一工具请求正在处理。" }, true);
    const controller = new AbortController();
    scope.requests.set(id, controller);
    const check = () => {
      if (controller.signal.aborted) throw new KnowledgeToolError("知识库读取已取消。");
      return this.conversation(scope);
    };
    try {
      const conversation = check();
      const execution = this.options.store.execution(scope.executionId)!;
      if (name === rememberTool.name) return reply(this.options.remember(conversation, execution, args));
      if (this.options.cron && cronTools.some((tool) => tool.name === name)) {
        const result = this.options.cron(execution, name, args);
        check();
        return reply(result);
      }
      const result = await (name === "search" || name === "read"
        ? runKnowledgeTool(name, args, this.options.knowledge, conversation, check)
        : runKnowledgeWriteTool(name, args, this.options.knowledge, {
            conversation,
            writer: { actor: "agent", agentId: scope.agentId },
            allowWrite: canWriteKnowledgeFromMessage(this.options.store, execution),
            propose: (input) => this.proposals.create(execution, input),
            status: (requestId) => this.proposals.status(execution, requestId),
          }));
      check();
      return reply(result);
    } catch (error) {
      if (error instanceof KnowledgeFileError)
        return reply(
          {
            message: error.statusCode === 404 ? "知识库文档或目录不存在。" : "无法访问知识库文档或目录，请核对后重试。",
          },
          true,
        );
      return reply(
        {
          message:
            error instanceof KnowledgeToolError ||
            error instanceof KnowledgePathOccupied ||
            (error instanceof RuntimeServiceError && [400, 403, 404, 409].includes(error.statusCode))
              ? this.options.safe(scope.executionId, error.message)
              : "无法完成当前设备的知识库操作。",
        },
        true,
      );
    } finally {
      scope.requests.delete(id);
    }
  }
}

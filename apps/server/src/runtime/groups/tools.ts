import { GroupAttachmentRelay, validAttachmentIds } from "./attachment-relay.js";
import { AttachmentReceiver } from "./attachment-files.js";
import {
  groupAttachmentAccess,
  groupAttachmentDenied,
  type GroupAttachmentAccessService,
} from "./attachment-access.js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import { writeFileSync, existsSync } from "node:fs";
import type {
  EngineStartRequest,
  GroupOutboxEntry,
  GroupToolContext,
  NativeMcpServer,
  NativeSkill,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { ensurePrivateDirectory, readMarkdown } from "../markdown-files.js";
import { RuntimeServiceError } from "../service-errors.js";
import { checkToolContext, contextHash } from "./context.js";
import { groupActionHash, groupRejection } from "./publication.js";
import { GroupHistoryRelay, groupHistoryPage, groupHistoryQueryError, isGroupHistoryQuery } from "./history.js";
const MCP_NAME = "cwb_internal_group",
  SKILL_NAME = "cwb-group",
  PLUGIN_NAME = "cwb-internal-group";
const versions = new Set(["2025-06-18", "2025-11-25"]);
const idField = { type: "string", pattern: "^[A-Za-z0-9_-]{1,100}$" };
const idPattern = new RegExp(idField.pattern);
const id = (value: unknown): value is string => typeof value === "string" && idPattern.test(value);
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const skillBody = `---\nname: ${SKILL_NAME}\ndescription: Send messages to other members in the current group using scoped collaboration tools.\n---\nUse the ${MCP_NAME} MCP tools for the current group only. Call roster to resolve member IDs.\nPlain text @names do not route messages. To contact other members call send_to_members with text, memberIds and a stable requestId for the intended action. Only the current group assistant may use all=true to contact everyone else; use it only for a distinct intentional follow-up, never instead of dispatch. Do not target yourself.\nA worker-recorded receipt has not yet been confirmed by the group coordinator. A published receipt confirms the public message and delivery intents, not execution. If receipt reports rejected, update the target list or message and use a new requestId. Never wait synchronously for another member.\nIf a tool response is lost, call receipt with the same requestId or repeat exactly the same action identity; do not invent a new identity to retry.\nWhen dispatch is available you are the group routing assistant for the original human request. For “delegate/assign this request to these members” (委派、分派、交给某成员处理), resolve their IDs with roster then use dispatch exactly once with all named targets together. Do not use send_to_members for this routing decision or rewrite the original request. If the user wants you to handle it directly, answer without dispatch. Set summarize to true to ask for a single summary in this same conversation after all direct destinations finish. It defaults to false. A summary turn should report outstanding verification honestly and only publish a normal final reply. The dispatch target decision is immutable for the original routing task, including browser continuations. Read roster.previousDispatch and receipt using its original requestId; never dispatch again with another ID and never wait for another member.\nUse history with optional from and through public message numbers. Add keyword for literal search. Continue with next as cursor and the same filters, even if a page has no matches. Reopen a numbered message without keyword to read every part. Shared quote excerpts do not grant access to the original message.\nReport the result of your own assignment in your normal final answer. The application publishes it in the original group automatically. Acknowledge or report completion there; do not call send_to_members to relay your own result to the router or replicate the assignment. Use that tool only for a distinct, intentional request to another member.\n`;
interface Options {
  store: RuntimeStorage;
  directory: string;
  attachments?: GroupAttachmentAccessService;
  workerLocalPath?(
    groupId: string,
    coordinatorId: string,
    descriptor: import("@cwb/runtime-core").LocalGroupAttachmentPath,
  ): string;
  assertWritable(): void;
  write<T>(operation: () => T): T;
}
interface Capability {
  token: string;
  executionId: string;
  attempt: number;
  conversationId: string;
  agentId: string;
  context: GroupToolContext;
  contextHash: string;
  bindingId?: string;
  active: boolean;
  privatePaths: Set<string>;
  version?: string;
}
/** In-memory attempt authority only. No main API token or credential is stored in the group ledger. */
export class GroupTools {
  readonly history = new GroupHistoryRelay();
  private server?: Server;
  private port?: number;
  private sealed = false;
  private readonly capabilities = new Map<string, Capability>();
  private readonly attempts = new Map<string, Capability>();
  readonly attachments: GroupAttachmentRelay;
  constructor(private readonly options: Options) {
    this.attachments = new GroupAttachmentRelay(resolve(options.directory, "../group-attachments"));
  }
  async start() {
    if (this.server || this.sealed) throw new Error("Group tool listener already started or sealed");
    const server = createServer((request, response) => {
      void this.handle(request, response).catch(() => {
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
    });
    this.server = server;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.off("error", reject);
          resolve();
        });
      });
      this.port = (server.address() as { port: number }).port;
    } catch (error) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      this.server = undefined;
      throw error;
    }
  }
  seal() {
    this.sealed = true;
    this.history.cancel();
    this.attachments.cancel();
    for (const capability of this.capabilities.values()) capability.active = false;
  }
  async close() {
    this.seal();
    const server = this.server;
    if (!server) return;
    server.closeIdleConnections();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    this.server = undefined;
    this.port = undefined;
    this.capabilities.clear();
    this.attempts.clear();
  }
  private context(executionId: string) {
    const delivery = this.options.store.groups.deliveryForExecution(executionId);
    if (delivery?.toolContext) {
      const root = delivery.continuation ? this.options.store.groups.browserRootDelivery(delivery) : undefined;
      const expected = root?.purpose === "router" ? root.executionId : undefined;
      if (delivery.toolContext.dispatchRootExecutionId !== expected)
        throw new RuntimeServiceError("群工具根来源与本机持久续行链不匹配。", 409);
      return { context: delivery.toolContext, bindingId: undefined };
    }
    const worker = this.options.store.groups.workerDeliveryForExecution(executionId);
    if (worker?.toolContext) {
      if (worker.toolContext.dispatchRootExecutionId !== undefined)
        throw new RuntimeServiceError("远端worker不接受浏览器续行根范围。", 409);
      return { context: worker.toolContext, bindingId: worker.bindingId };
    }
    return undefined;
  }
  prepare(request: EngineStartRequest) {
    const scope = this.context(request.execution.id);
    if (!scope) return;
    checkToolContext(scope.context);
    if (!this.port || this.sealed) throw new RuntimeServiceError("群工具服务尚未就绪。", 503);
    const key = `${request.execution.id}:${request.execution.attempts}`;
    if (this.attempts.has(key)) return;
    const token = randomBytes(32).toString("base64url"),
      capability: Capability = {
        token,
        executionId: request.execution.id,
        attempt: request.execution.attempts,
        conversationId: request.conversation.id,
        agentId: request.execution.agentId,
        context: scope.context,
        contextHash: contextHash(scope.context),
        bindingId: scope.bindingId,
        active: true,
        privatePaths: new Set(),
      };
    if (scope.context.attachmentIds?.length) {
      const { attachmentReferences } = JSON.parse(request.execution.input);
      if (Array.isArray(attachmentReferences))
        for (const entry of attachmentReferences)
          if (entry?.kind === "knowledge" && typeof entry.path === "string") capability.privatePaths.add(entry.path);
    }
    this.attempts.set(key, capability);
    this.capabilities.set(hash(token), capability);
  }
  withLocalAttachments(request: EngineStartRequest) {
    const execution = request.execution;
    const capability = this.attempts.get(`${execution.id}:${execution.attempts}`);
    const attachmentIds = capability?.context.attachmentIds;
    if (!capability || !attachmentIds?.length) return execution;
    try {
      const { groupId, coordinatorId } = capability.context;
      const paths = capability.bindingId
        ? (capability.context.localAttachmentPaths ?? []).flatMap((descriptor) => {
            try {
              const path = this.options.workerLocalPath?.(groupId, coordinatorId, descriptor);
              return path ? [{ id: descriptor.id, path }] : [];
            } catch {
              return [];
            }
          })
        : this.options.attachments?.localPaths(resolve(this.options.directory, "../group-attachments"), {
            executionId: execution.id,
            attempt: execution.attempts,
            contextHash: capability.contextHash,
            attachmentIds,
          });
      if (!paths?.length) return execution;
      for (const { path } of paths) capability.privatePaths.add(path);
      const input = JSON.parse(execution.input);
      return { ...execution, input: JSON.stringify({ ...input, localAttachments: paths }) };
    } catch {
      // A local source may have changed. The scoped tool can retry or report it unavailable.
      return execution;
    }
  }
  compose(
    request: EngineStartRequest,
    mcpServers: Readonly<Record<string, NativeMcpServer>>,
    skills: readonly NativeSkill[],
  ) {
    const capability = this.attempts.get(`${request.execution.id}:${request.execution.attempts}`);
    if (!capability) return { mcpServers, skills };
    if (
      Object.hasOwn(mcpServers, MCP_NAME) ||
      skills.some((skill) => skill.name === SKILL_NAME || skill.pluginName === PLUGIN_NAME)
    )
      throw new RuntimeServiceError("所选资源与内置群工具名称冲突，请修改资源名称后继续。", 409);
    const pluginPath = join(
        this.options.directory,
        `builtin-group-skill-${hash(skillBody + PLUGIN_NAME).slice(0, 16)}`,
      ),
      root = join(pluginPath, "skills"),
      skillRoot = join(root, SKILL_NAME),
      path = join(skillRoot, "SKILL.md");
    for (const directory of [this.options.directory, pluginPath, root, skillRoot, join(pluginPath, ".claude-plugin")])
      ensurePrivateDirectory(directory);
    const manifest = join(pluginPath, ".claude-plugin", "plugin.json"),
      manifestText = JSON.stringify({ name: PLUGIN_NAME, version: "1.0.0" });
    for (const [file, text] of [
      [path, skillBody],
      [manifest, manifestText],
    ]) {
      if (!existsSync(file)) writeFileSync(file!, text!, { mode: 0o600, flag: "wx" });
      if (readMarkdown(file!).text !== text)
        throw new RuntimeServiceError("内置群Skill文件已变化，请核对应用数据。", 409);
    }
    return {
      mcpServers: {
        ...mcpServers,
        [MCP_NAME]: {
          transport: "http" as const,
          url: `http://127.0.0.1:${this.port}/mcp`,
          headers: { Authorization: `Bearer ${capability.token}` },
        },
      },
      skills: [...skills, { name: SKILL_NAME, path, root, pluginPath, pluginName: PLUGIN_NAME }],
    };
  }
  secrets(executionId: string): string[] {
    return [...this.attempts.values()]
      .filter((capability) => capability.executionId === executionId)
      .flatMap((capability) => [
        capability.token,
        ...(capability.context.attachmentIds ?? []),
        ...capability.privatePaths,
      ]);
  }
  revoke(executionId: string) {
    this.history.cancel(executionId);
    this.attachments.cancel(executionId);
    for (const capability of this.attempts.values())
      if (capability.executionId === executionId) capability.active = false;
  }
  release(executionId: string, attempt: number) {
    this.history.cancel(executionId, attempt);
    this.attachments.cancel(executionId, attempt);
    const key = `${executionId}:${attempt}`,
      capability = this.attempts.get(key);
    if (capability) {
      capability.active = false;
      this.capabilities.delete(hash(capability.token));
      this.attempts.delete(key);
    }
  }
  private check(capability: Capability) {
    if (this.sealed || !capability.active) throw new RuntimeServiceError("群工具凭据已失效。", 401);
    this.options.assertWritable();
    const { execution, scope } = this.options.write(() => ({
      execution: this.options.store.execution(capability.executionId),
      scope: this.context(capability.executionId),
    }));
    if (
      !execution ||
      execution.status !== "running" ||
      execution.attempts !== capability.attempt ||
      execution.agentId !== capability.agentId ||
      execution.conversationId !== capability.conversationId ||
      !scope ||
      scope.bindingId !== capability.bindingId ||
      contextHash(scope.context) !== capability.contextHash
    )
      throw new RuntimeServiceError("群工具不属于当前活动执行。", 401);
  }
  private response(response: ServerResponse, status: number, value?: unknown) {
    response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(value === undefined ? undefined : JSON.stringify(value));
  }
  private async handle(request: IncomingMessage, response: ServerResponse) {
    if (
      request.url !== "/mcp" ||
      request.headers.host !== `127.0.0.1:${this.port}` ||
      request.headers.origin !== undefined
    ) {
      this.response(response, 403);
      return;
    }
    const authorization = request.headers.authorization,
      capability =
        typeof authorization === "string" && authorization.startsWith("Bearer ")
          ? this.capabilities.get(hash(authorization.slice(7)))
          : undefined;
    try {
      if (!capability) throw new RuntimeServiceError("群工具认证失败。", 401);
      this.check(capability);
    } catch {
      this.response(response, 401);
      return;
    }
    const version = request.headers["mcp-protocol-version"];
    if (version !== undefined && (typeof version !== "string" || !versions.has(version))) {
      this.response(response, 400, { error: "Unsupported MCP protocol version" });
      return;
    }
    if (request.method === "GET") {
      this.response(response, 405);
      return;
    }
    if (request.method === "DELETE") {
      this.response(response, 200);
      return;
    }
    if (request.method !== "POST") {
      this.response(response, 405);
      return;
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > 128_000) {
        this.response(response, 413);
        return;
      }
      chunks.push(buffer);
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    let message: unknown;
    try {
      message = JSON.parse(raw);
    } catch {
      this.response(response, 400);
      return;
    }
    if (
      !record(message) ||
      message.jsonrpc !== "2.0" ||
      typeof message.method !== "string" ||
      (message.id !== undefined &&
        !(typeof message.id === "string" && message.id.length <= 100) &&
        !Number.isSafeInteger(message.id))
    ) {
      this.response(response, 400);
      return;
    }
    if (message.id === undefined) {
      if (message.method !== "notifications/initialized" && message.method !== "notifications/cancelled") {
        this.response(response, 400);
        return;
      }
      this.response(response, 202);
      return;
    }
    const reply = (result: unknown) => this.response(response, 200, { jsonrpc: "2.0", id: message.id, result });
    if (message.method === "initialize") {
      const wanted = record(message.params) ? message.params.protocolVersion : undefined;
      capability.version = typeof wanted === "string" && versions.has(wanted) ? wanted : "2025-11-25";
      reply({
        protocolVersion: capability.version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: MCP_NAME, version: "1.0.0" },
      });
      return;
    }
    if (!capability.version) {
      this.response(response, 400);
      return;
    }
    if (message.method === "ping") {
      reply({});
      return;
    }
    if (message.method === "tools/list") {
      reply({ tools: this.tools(capability) });
      return;
    }
    if (message.method !== "tools/call") {
      this.response(response, 200, {
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32601, message: "Unsupported group MCP method" },
      });
      return;
    }
    try {
      const params = message.params;
      if (!record(params) || typeof params.name !== "string") throw new RuntimeServiceError("群工具请求无效。", 400);
      this.check(capability);
      const abort = new AbortController();
      response.once("close", () => abort.abort());
      const result = await this.call(capability, params.name, params.arguments, abort.signal);
      if (params.name === "history") this.check(capability);
      reply({ content: [{ type: "text", text: JSON.stringify(result) }], isError: false });
    } catch (error) {
      reply({
        content: [
          {
            type: "text",
            text: error instanceof RuntimeServiceError ? error.message : "群工具操作失败，请核对持久状态。",
          },
        ],
        isError: true,
      });
    }
  }
  private tools(capability: Capability) {
    const canMentionAll = this.canMentionAll(capability);
    const annotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
    return [
      ...(capability.context.purpose === "router"
        ? [
            {
              name: "dispatch",
              description:
                "Route the current human request to other group members, including explicit delegation such as 委派给甲和乙. Resolve names with roster; put every intended member ID in one call. This forwards the actual original request and freezes the routing decision. Use this instead of send_to_members for routing. Do not select yourself or uninvolved members.",
              inputSchema: {
                type: "object",
                properties: {
                  requestId: {
                    ...idField,
                    description:
                      "One stable identity for this routing decision; reuse it with receipt after a lost result.",
                  },
                  summarize: {
                    type: "boolean",
                    description: "Notify this original conversation once all direct targets finish. Defaults to false.",
                  },
                  memberIds: {
                    type: "array",
                    items: idField,
                    minItems: 1,
                    maxItems: 20,
                    uniqueItems: true,
                    description: "Exact IDs from roster for all assigned members, not their display names.",
                  },
                },
                required: ["requestId", "memberIds"],
                additionalProperties: false,
              },
              annotations,
            },
          ]
        : []),
      ...(capability.context.attachmentIds?.length
        ? [
            {
              name: "fetch_attachments",
              description:
                "Retrieve originals for this delivery. Use only IDs listed for this turn. Returns private paths on the executing machine, at most 100 MiB total per call. Knowledge documents use their current versions.",
              inputSchema: {
                type: "object",
                properties: {
                  attachmentIds: {
                    type: "array",
                    items: { type: "string", format: "uuid" },
                    minItems: 1,
                    maxItems: 36,
                    uniqueItems: true,
                  },
                },
                required: ["attachmentIds"],
                additionalProperties: false,
              },
              annotations,
            },
          ]
        : []),
      ...(capability.context.history
        ? [
            {
              name: "history",
              description:
                "Read the frozen public group history by message number or literal keyword. Both bounds are inclusive; from must not exceed through. keyword must not be blank. Pass next as cursor with unchanged filters; keyword searches use offset=0.",
              inputSchema: {
                type: "object",
                properties: {
                  from: { type: "integer", minimum: 1 },
                  through: { type: "integer", minimum: 1 },
                  keyword: { type: "string", minLength: 1, maxLength: 200 },
                  cursor: {
                    type: "object",
                    properties: { sequence: { type: "integer", minimum: 1 }, offset: { type: "integer", minimum: 0 } },
                    required: ["sequence", "offset"],
                    additionalProperties: false,
                  },
                },
                additionalProperties: false,
              },
              annotations: { ...annotations, readOnlyHint: true },
            },
          ]
        : []),
      {
        name: "roster",
        description:
          "Resolve current group member names and aliases to stable IDs. Use the IDs for dispatch or send_to_members; do not target your own member ID.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: { ...annotations, readOnlyHint: true },
      },
      {
        name: "receipt",
        description: "Read the recorded action for a stable requestId in this execution",
        inputSchema: {
          type: "object",
          properties: { requestId: idField },
          required: ["requestId"],
          additionalProperties: false,
        },
        annotations: { ...annotations, readOnlyHint: true },
      },
      ...(capability.context.purpose === "summary"
        ? []
        : [
            {
              name: "send_to_members",
              description:
                "Publish a distinct follow-up or clarification authored by you to other members. To report your current assignment result, answer normally; the application posts your final answer to the group, so do not send it to the router or peers. As the routing assistant, use dispatch to delegate the original request instead of sending a rewrite. The current group assistant may send all=true to include each other current member once, optionally alongside memberIds. Otherwise memberIds is required. Optional quoteMessageId must refer to a public message visible in this turn. Publication and member execution are separate.",
              inputSchema: {
                type: "object",
                properties: {
                  requestId: idField,
                  text: {
                    type: "string",
                    minLength: 1,
                    maxLength: 64000,
                    description: "Nonblank public message; maximum 64000 UTF-8 bytes.",
                  },
                  quoteMessageId: idField,
                  memberIds: {
                    type: "array",
                    items: idField,
                    minItems: canMentionAll ? 0 : 1,
                    maxItems: 20,
                    uniqueItems: true,
                  },
                  ...(canMentionAll
                    ? { all: { type: "boolean", enum: [true], description: "Include all other current members." } }
                    : {}),
                },
                required: ["requestId", "text", ...(canMentionAll ? [] : ["memberIds"])],
                additionalProperties: false,
              },
              annotations,
            },
          ]),
    ];
  }
  private async call(capability: Capability, name: string, args: unknown, signal: AbortSignal) {
    if (!record(args)) throw new RuntimeServiceError("群工具参数必须是对象。", 400);
    if (name === "fetch_attachments") {
      if (
        Object.keys(args).length !== 1 ||
        !validAttachmentIds(args.attachmentIds) ||
        args.attachmentIds.some((id) => !capability.context.attachmentIds?.includes(id))
      )
        throw groupAttachmentDenied();
      const request = {
        executionId: capability.executionId,
        attempt: capability.attempt,
        contextHash: capability.contextHash,
        attachmentIds: args.attachmentIds,
      };
      if (capability.bindingId) {
        const files = await this.attachments.fetch(capability.bindingId, request, signal);
        this.check(capability);
        for (const { path } of files) capability.privatePaths.add(path);
        return files;
      }
      const attachments = this.options.attachments;
      if (!attachments || signal.aborted) throw groupAttachmentDenied();
      const { delivery, sources } = groupAttachmentAccess(this.options.store, request);
      const receiver = await AttachmentReceiver.create(
        resolve(this.options.directory, "../group-attachments"),
        capability.executionId,
      );
      try {
        for (const source of sources) {
          for await (const frame of attachments.frames(delivery, source)) {
            if (signal.aborted) throw groupAttachmentDenied();
            await receiver.accept(source.id, frame);
          }
        }
        this.check(capability);
        groupAttachmentAccess(this.options.store, request);
        const files = await receiver.finish(request.attachmentIds);
        for (const { path } of files) capability.privatePaths.add(path);
        return files;
      } catch {
        throw groupAttachmentDenied();
      } finally {
        await receiver.discard();
      }
    }
    if (name === "history") {
      if (!capability.context.history) throw new RuntimeServiceError("当前执行没有可读的群历史范围。", 400);
      if (!isGroupHistoryQuery(args)) throw new RuntimeServiceError(groupHistoryQueryError(args)!, 400);
      if (capability.bindingId)
        return this.history.read(
          capability.bindingId,
          {
            executionId: capability.executionId,
            attempt: capability.attempt,
            contextHash: capability.contextHash,
            query: args,
          },
          signal,
        );
      const delivery = this.options.store.groups.deliveryForExecution(capability.executionId);
      if (!delivery) throw new RuntimeServiceError("群历史缺少冻结的投递记录。", 409);
      return groupHistoryPage(this.options.store, delivery, args);
    }
    if (name === "roster") {
      if (Object.keys(args).length) throw new RuntimeServiceError("成员查询不接受额外参数。", 400);
      const previous =
        capability.context.purpose === "router"
          ? this.options.store.groups.dispatchForExecution(
              capability.context.dispatchRootExecutionId ?? capability.executionId,
            )
          : undefined;
      return {
        selfMemberId: capability.context.memberId,
        members: capability.context.roster,
        ...(previous ? { previousDispatch: this.receipt(previous) } : {}),
      };
    }
    if (name === "receipt") {
      if (Object.keys(args).some((key) => key !== "requestId") || !id(args.requestId))
        throw new RuntimeServiceError("回执只接受由 1 到 100 个字母、数字、下划线或减号组成的 requestId。", 400);
      const requestId = args.requestId;
      let entry = this.options.write(() =>
        this.options.store.groups.outboxForRequest(capability.executionId, requestId),
      );
      if (!entry && capability.context.purpose === "router") {
        const original = this.options.store.groups.dispatchForExecution(
          capability.context.dispatchRootExecutionId ?? capability.executionId,
        );
        if (original?.requestId === requestId) entry = original;
      }
      return entry ? this.receipt(entry) : { recorded: false, requestId: args.requestId };
    }
    const dispatch = name === "dispatch" && capability.context.purpose === "router";
    if (!dispatch && (name !== "send_to_members" || capability.context.purpose === "summary"))
      throw new RuntimeServiceError("当前执行不能使用此群工具。", 400);
    const fields = dispatch
      ? ["requestId", "memberIds", "summarize"]
      : ["requestId", "text", "memberIds", "quoteMessageId", "all"];
    if (Object.keys(args).some((key) => !fields.includes(key)))
      throw new RuntimeServiceError("群工具不接受未声明的字段。", 400);
    if (!id(args.requestId))
      throw new RuntimeServiceError("requestId 必须由 1 到 100 个字母、数字、下划线或减号组成。", 400);
    if (dispatch && args.summarize !== undefined && typeof args.summarize !== "boolean")
      throw new RuntimeServiceError("summarize 必须是布尔值。", 400);
    if (
      !dispatch &&
      (typeof args.text !== "string" || !args.text.trim() || Buffer.byteLength(args.text, "utf8") > 64000)
    )
      throw new RuntimeServiceError("text 必须是非空白公开消息，UTF-8 大小不能超过 64000 字节。", 400);
    if (args.all !== undefined && args.all !== true) throw new RuntimeServiceError("all 必须为 true 或省略。", 400);
    const all = args.all === true ? true : undefined;
    const requested = all && args.memberIds === undefined ? [] : args.memberIds;
    if (
      !Array.isArray(requested) ||
      (!all && requested.length < 1) ||
      requested.length > 20 ||
      !requested.every(id) ||
      new Set(requested).size !== requested.length ||
      requested.some(
        (id) => id === capability.context.memberId || !capability.context.roster.some((peer) => peer.id === id),
      )
    )
      throw new RuntimeServiceError("memberIds 必须是 1 到 20 个不重复的其他当前群成员 ID。", 400);
    if (
      args.quoteMessageId !== undefined &&
      (!id(args.quoteMessageId) || !capability.context.readableMessageIds?.includes(args.quoteMessageId))
    )
      throw new RuntimeServiceError("引用必须来自本轮已提供的公开消息。", 400);
    const requestId = args.requestId,
      text = dispatch ? undefined : (args.text as string),
      memberIds = requested as string[],
      kind = dispatch ? ("dispatch" as const) : ("send" as const),
      quoteMessageId = typeof args.quoteMessageId === "string" ? args.quoteMessageId : undefined,
      summarize = dispatch && args.summarize === true ? true : undefined,
      fingerprint = groupActionHash({ kind, memberIds, text, quoteMessageId, summarize, all });
    // No await occurs between the final authority check and the durable write.
    // Expected scope/idempotency rejection must never enter the persistence fault boundary.
    this.check(capability);
    const old = this.options.write(() => this.options.store.groups.outboxForRequest(capability.executionId, requestId));
    if (old) {
      if (old.requestHash !== fingerprint) throw new RuntimeServiceError("该请求ID已记录不同内容，请只读核对。", 409);
      return this.receipt(old);
    }
    if (all && !this.canMentionAll(capability)) throw new RuntimeServiceError("只有当前群助理可以提及所有人。", 403);
    if (dispatch) {
      const previous = this.options.write(() =>
        this.options.store.groups.dispatchForExecution(
          capability.context.dispatchRootExecutionId ?? capability.executionId,
        ),
      );
      if (previous) {
        if (previous.requestId === requestId && previous.requestHash === fingerprint) return this.receipt(previous);
        throw new RuntimeServiceError("原助理任务已确定分派目标，续行只能只读核对原请求，不能再次分派。", 409);
      }
    }
    const ledger = this.options.store.groups;
    const entry: GroupOutboxEntry = {
      id: randomUUID(),
      dataId: ledger.identity(),
      ...(capability.bindingId ? { bindingId: capability.bindingId } : {}),
      coordinatorId: capability.context.coordinatorId,
      groupId: capability.context.groupId,
      memberId: capability.context.memberId,
      executionId: capability.executionId,
      attempt: capability.attempt,
      requestId,
      context: capability.context,
      kind,
      ...(summarize ? { summarize } : {}),
      ...(text !== undefined ? { text } : {}),
      ...(quoteMessageId ? { quoteMessageId } : {}),
      memberIds,
      ...(all ? { all } : {}),
      requestHash: fingerprint,
      acknowledged: false,
      createdAt: new Date().toISOString(),
    };
    if (!entry.bindingId) {
      const publication = ledger.validateOutbox(entry);
      if (publication.state === "rejected") throw new RuntimeServiceError(groupRejection(publication), 409);
    }
    return this.options.write(() =>
      ledger.atomic(() => {
        ledger.createOutbox(entry);
        if (entry.bindingId) return this.receipt(entry);
        ledger.importOutbox(entry);
        ledger.acknowledgeImport(entry.id);
        return this.receipt(ledger.acknowledgeOutbox(entry.id, ledger.outboxPublication(entry.id)));
      }),
    );
  }
  private canMentionAll(capability: Capability) {
    if (capability.bindingId) return capability.context.canMentionAll === true;
    const { groupId, memberId } = capability.context;
    return this.options.store.groups.group(groupId)?.assistantMemberId === memberId;
  }
  private receipt(entry: GroupOutboxEntry) {
    const publication =
      entry.publication ?? (!entry.bindingId ? this.options.store.groups.outboxPublication(entry.id) : undefined);
    return {
      recorded: true,
      id: entry.id,
      requestId: entry.requestId,
      kind: entry.kind,
      ...(entry.summarize ? { summarize: true } : {}),
      memberIds: entry.memberIds,
      ...(entry.all ? { all: true } : {}),
      acknowledged: entry.acknowledged,
      status: publication?.state ?? "worker-recorded",
      ...(publication ? { publication } : {}),
      ...(publication?.state === "rejected" ? { message: groupRejection(publication) } : {}),
    };
  }
}

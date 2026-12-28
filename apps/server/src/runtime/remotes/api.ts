import { registerRemoteConversationImages } from "../conversation-images/remote-api.js";
import { registerServerInstallApi } from "./install-api.js";
import { traceHttpInput, noTraceBody } from "../trace-api.js";
import { sourceKind } from "../engine-configuration/sources.js";
import type { WorkspaceQuery } from "./workspace-replies.js";
import type { FastifyInstance } from "fastify";
import { RemoteHostService } from "./service.js";
import { RemoteError, directOrigin, record, uuid, type OperationInput } from "./types.js";
import {
  agentSetupBodyLimit,
  isMarkConversationRead,
  knowledgePathLimit,
  knowledgePinFilterKeys,
  type KnowledgeListInput,
  validAgentSetupInput,
  validEngineDiagnosticCommand,
} from "@cwb/runtime-core";
function body(value: unknown, keys: readonly string[]) {
  const input = value === undefined ? {} : value;
  if (!record(input) || Object.keys(input).some((key) => !keys.includes(key)))
    throw new RemoteError("远端请求包含不支持的字段。", 400);
  return input;
}
function password(value: unknown): string | undefined {
  if (value === undefined) return;
  if (typeof value !== "string" || !value || value.length > 16_384 || value.includes("\0"))
    throw new RemoteError("SSH 密码格式无效。", 400);
  return value;
}
export function registerRemoteApi(
  app: FastifyInstance,
  remotes: RemoteHostService,
  instanceId: string,
  role: "primary" | "worker" = "primary",
) {
  registerServerInstallApi(app, remotes.installations, instanceId);
  registerRemoteConversationImages(app, remotes);
  const params = {
    type: "object",
    additionalProperties: false,
    required: ["id"],
    properties: {
      id: { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" },
    },
  };
  app.post<{ Params: { id: string } }>(
    "/remote-hosts/:id/runtime/conversation-read",
    { schema: { params } },
    async (request, reply) => {
      const { instanceId, ...position } = body(request.body, ["instanceId", "conversationId", "through"]);
      if (!uuid(instanceId) || !isMarkConversationRead(position) || Object.keys(request.query as object).length)
        throw new RemoteError("远端会话已读位置无效。", 400);
      await remotes.markRuntimeConversationRead(request.params.id, instanceId, position);
      return reply.send({ accepted: true });
    },
  );
  app.post<{ Params: { id: string } }>(
    "/remote-hosts/:id/runtime/agent-setups",
    { schema: { params }, bodyLimit: agentSetupBodyLimit },
    async (request) => {
      const input = body(request.body, ["instanceId", "intent"]);
      if (!uuid(input.instanceId) || !validAgentSetupInput(input.intent) || Object.keys(request.query as object).length)
        throw new RemoteError("远端 Agent 创建参数无效。", 400);
      return remotes.runtimeAgentSetup(request.params.id, input.instanceId, input.intent);
    },
  );
  app.get<{ Params: { id: string; requestId: string } }>(
    "/remote-hosts/:id/runtime/agent-setups/:requestId",
    async (request) => {
      const query = body(request.query, ["instanceId"]);
      if (
        !uuid(request.params.id) ||
        !uuid(query.instanceId) ||
        !/^[A-Za-z0-9_-]{1,100}$/.test(request.params.requestId) ||
        request.headers["transfer-encoding"] ||
        (request.headers["content-length"] && request.headers["content-length"] !== "0")
      )
        throw new RemoteError("远端 Agent 创建回执参数无效。", 400);
      return remotes.runtimeAgentSetup(request.params.id, query.instanceId, request.params.requestId);
    },
  );
  app.get<{ Params: { id: string }; Querystring: { instanceId: string } }>(
    "/remote-hosts/:id/runtime/engine-diagnostics",
    { schema: { params } },
    async (request) => {
      const query = body(request.query, ["instanceId"]);
      if (!uuid(query.instanceId) || request.body !== undefined) throw new RemoteError("远端诊断参数无效。", 400);
      return remotes.runtimeEngineDiagnostics(request.params.id, query.instanceId);
    },
  );
  app.post<{ Params: { id: string } }>(
    "/remote-hosts/:id/runtime/engine-diagnostics",
    { schema: { params } },
    async (request) => {
      const input = body(request.body, ["instanceId", "command"]);
      if (
        !uuid(input.instanceId) ||
        !validEngineDiagnosticCommand(input.command) ||
        Object.keys(request.query as object).length
      )
        throw new RemoteError("远端诊断参数无效。", 400);
      return remotes.runtimeEngineDiagnostics(request.params.id, input.instanceId, input.command);
    },
  );
  app.get<{ Params: { id: string; conversationId: string }; Querystring: { instanceId?: string } }>(
    "/remote-hosts/:id/runtime/conversations/:conversationId/traces",
    { preValidation: noTraceBody },
    async (request) => {
      if (!uuid(request.params.id) || !uuid(request.query.instanceId)) throw new RemoteError("远端实例无效。", 400);
      const { conversationId, ...query } = traceHttpInput(request.params.conversationId, request.query, ["instanceId"]);
      return remotes.runtimeConversationTraces(request.params.id, request.query.instanceId, conversationId, query);
    },
  );
  app.get<{ Params: { id: string; conversationId: string }; Querystring: { instanceId: string } }>(
    "/remote-hosts/:id/runtime/conversations/:conversationId/execution-preferences",
    { preValidation: noTraceBody },
    async (request) => {
      if (
        !uuid(request.params.id) ||
        !uuid(request.query.instanceId) ||
        Object.keys(request.query).some((k) => k !== "instanceId")
      )
        throw new RemoteError("远端设置查询无效。", 400);
      return remotes.runtimeExecutionPreferences(
        request.params.id,
        request.query.instanceId,
        request.params.conversationId,
      );
    },
  );
  app.get<{ Params: { id: string; requestId: string }; Querystring: { instanceId: string } }>(
    "/remote-hosts/:id/runtime/conversation-execution-preferences/:requestId",
    { preValidation: noTraceBody },
    async (request) => {
      if (
        !uuid(request.params.id) ||
        !uuid(request.query.instanceId) ||
        Object.keys(request.query).some((k) => k !== "instanceId")
      )
        throw new RemoteError("远端设置回执查询无效。", 400);
      return remotes.runtimeExecutionPreferencesReceipt(
        request.params.id,
        request.query.instanceId,
        request.params.requestId,
      );
    },
  );
  app.post<{ Body: unknown }>("/remote-bootstrap/preview", async (request) => remotes.previewBootstrap(request.body));
  app.post<{ Body: unknown }>("/remote-bootstrap/probe", async (request) => remotes.probeBootstrap(request.body));
  app.post("/remote-hosts/direct", async (request) => {
    if (role !== "primary") throw new RemoteError("请在主 Server 的设备页登记 Worker。", 409);
    return remotes.connectDirect(request.body);
  });
  app.get("/remote-hosts", async () => remotes.list());
  app.get("/remote-host-history", async (request) => {
    const input = body(request.query, ["hostId", "instanceId"]);
    if (
      (input.hostId !== undefined && !uuid(input.hostId)) ||
      (input.instanceId !== undefined && (!uuid(input.instanceId) || !uuid(input.hostId)))
    )
      throw new RemoteError("设备历史来源无效。", 400);
    return remotes.history(input.hostId as string | undefined, input.instanceId as string | undefined);
  });
  app.delete<{ Params: { id: string } }>("/remote-hosts/:id/registration", { schema: { params } }, (request) => {
    body(request.body, []);
    return remotes.remove(request.params.id);
  });
  app.get<{ Params: { id: string } }>("/remote-hosts/:id/stop-preview", { schema: { params } }, (request) => {
    const input = body(request.query, ["instanceId"]);
    if (!uuid(input.instanceId)) throw new RemoteError("停止预览实例无效。", 400);
    return remotes.previewStop(request.params.id, input.instanceId);
  });
  app.post<{ Params: { id: string } }>("/remote-hosts/:id/stop-review", { schema: { params } }, (request) => {
    const input = body(request.body, ["instanceId", "operationId", "password"]);
    if (!uuid(input.instanceId) || !uuid(input.operationId)) throw new RemoteError("停止回执来源无效。", 400);
    return remotes.reviewStop(request.params.id, input.operationId, input.instanceId, password(input.password));
  });
  app.post<{ Body: unknown }>("/remote-hosts/preview", async (request) => remotes.preview(request.body));
  app.post<{ Body: unknown }>("/remote-hosts/confirm", async (request) => {
    const input = body(request.body, ["previewId", "fingerprint", "password"]);
    if (!uuid(input.previewId) || typeof input.fingerprint !== "string")
      throw new RemoteError("请提供预览 ID 与已确认指纹。", 400);
    return remotes.confirm(input.previewId, input.fingerprint, password(input.password));
  });
  app.get<{ Params: { id: string } }>("/remote-hosts/:id/state", { schema: { params } }, async (request) =>
    remotes.state(request.params.id),
  );
  app.get<{ Params: { id: string } }>("/remote-hosts/:id/operations", { schema: { params } }, async (request) =>
    remotes.operations(request.params.id),
  );
  app.get<{ Params: { id: string } }>("/remote-hosts/:id/snapshot", { schema: { params } }, async (request) =>
    remotes.snapshot(request.params.id),
  );
  app.post<{ Params: { id: string }; Body: unknown }>(
    "/remote-hosts/:id/connect",
    { schema: { params } },
    async (request) => {
      const input = body(request.body, ["password", "apiOrigin", "confirmInstanceId"]);
      if (input.apiOrigin !== undefined && !directOrigin(input.apiOrigin))
        throw new RemoteError("业务地址必须为 HTTP 或 HTTPS origin。", 400);
      if (input.confirmInstanceId !== undefined && !uuid(input.confirmInstanceId))
        throw new RemoteError("确认实例无效。", 400);
      return remotes.connect(
        request.params.id,
        password(input.password),
        input.apiOrigin as string | undefined,
        input.confirmInstanceId as string | undefined,
      );
    },
  );
  app.post<{ Params: { id: string }; Body: unknown }>(
    "/remote-hosts/:id/disconnect",
    { schema: { params } },
    async (request) => {
      body(request.body, []);
      return remotes.disconnect(request.params.id);
    },
  );
  for (const type of ["start", "stop"] as const)
    app.post<{ Params: { id: string }; Body: unknown }>(
      `/remote-hosts/:id/${type}`,
      { schema: { params } },
      async (request) => {
        const input = body(request.body, [
          "operationId",
          "expectedRevision",
          "password",
          ...(type === "stop" ? ["instanceId"] : []),
        ]);
        if (
          !uuid(input.operationId) ||
          !Number.isSafeInteger(input.expectedRevision) ||
          (input.expectedRevision as number) < 1 ||
          (type === "stop" && !uuid(input.instanceId))
        )
          throw new RemoteError("远端生命周期意图、版本或目标实例无效。", 400);
        return remotes.lifecycle(request.params.id, type, {
          operationId: input.operationId,
          expectedRevision: input.expectedRevision as number,
          ...(type === "stop" ? { instanceId: input.instanceId as string } : {}),
          ...(input.password !== undefined ? { password: password(input.password) } : {}),
        } satisfies OperationInput);
      },
    );
  const instanceQuery = {
    type: "object",
    additionalProperties: false,
    required: ["instanceId"],
    properties: { instanceId: params.properties.id },
  };
  app.get<{ Params: { id: string }; Querystring: { instanceId: string } }>(
    "/remote-hosts/:id/runtime/workbench-preferences",
    async (request) => {
      const q = body(request.query, ["instanceId"]);
      if (!uuid(q.instanceId)) throw new RemoteError("实例 ID 无效。", 400);
      return remotes.runtimeWorkbenchPreferences(request.params.id, q.instanceId);
    },
  );
  app.get<{ Params: { id: string; requestId: string }; Querystring: { instanceId: string } }>(
    "/remote-hosts/:id/runtime/conversation-starts/:requestId",
    async (request) => {
      const q = body(request.query, ["instanceId"]);
      if (!uuid(q.instanceId)) throw new RemoteError("实例 ID 无效。", 400);
      return remotes.runtimeConversationStartReceipt(request.params.id, q.instanceId, request.params.requestId);
    },
  );
  const resourceId = { type: "string", pattern: "^[-_A-Za-z0-9]{1,100}$" };
  const targetParams = (key: string) => ({
    type: "object",
    additionalProperties: false,
    required: ["id", key],
    properties: {
      id: params.properties.id,
      [key]: resourceId,
    },
  });
  app.get<{ Params: { id: string }; Querystring: { instanceId: string } }>(
    "/remote-hosts/:id/runtime/snapshot",
    { schema: { params, querystring: instanceQuery } },
    async (request) => remotes.runtimeSnapshot(request.params.id, request.query.instanceId),
  );
  app.get<{ Params: { id: string }; Querystring: { instanceId: string; path?: string; cursor?: string } }>(
    "/remote-hosts/:id/runtime/directories",
    {
      schema: {
        params,
        querystring: {
          ...instanceQuery,
          properties: {
            ...instanceQuery.properties,
            path: { type: "string", maxLength: 4096 },
            cursor: { type: "string", maxLength: 8192 },
          },
        },
      },
    },
    async (request) =>
      remotes.directoryList(request.params.id, request.query.instanceId, request.query.path, request.query.cursor),
  );
  app.post<{ Params: { id: string }; Body: unknown }>(
    "/remote-hosts/:id/runtime/directories/select",
    { schema: { params } },
    async (request) => {
      const input = body(request.body, ["instanceId", "path"]);
      if (!uuid(input.instanceId) || typeof input.path !== "string" || input.path.length > 4096)
        throw new RemoteError("实例或目录路径无效。", 400);
      return remotes.selectDirectory(request.params.id, input.instanceId, input.path);
    },
  );
  app.get<{ Params: { id: string }; Querystring: { instanceId: string } }>(
    "/remote-hosts/:id/runtime/engine-configurations",
    { schema: { params, querystring: instanceQuery } },
    async (request) => remotes.runtimeProfiles(request.params.id, request.query.instanceId),
  );
  app.get<{ Params: { id: string; agentId: string }; Querystring: { instanceId: string } }>(
    "/remote-hosts/:id/runtime/agents/:agentId/engine-configuration",
    { schema: { params: targetParams("agentId"), querystring: instanceQuery } },
    async (request) => remotes.runtimeBinding(request.params.id, request.query.instanceId, request.params.agentId),
  );
  app.get<{ Params: { id: string; executionId: string }; Querystring: { instanceId: string } }>(
    "/remote-hosts/:id/runtime/executions/:executionId",
    { schema: { params: targetParams("executionId"), querystring: instanceQuery } },
    async (request) =>
      remotes.runtimeExecution(request.params.id, request.query.instanceId, request.params.executionId),
  );
  app.get<{ Params: { id: string }; Querystring: { instanceId?: string } }>(
    "/remote-hosts/:id/runtime/operations",
    { schema: { params, querystring: { ...instanceQuery, required: [] } } },
    async (request) => remotes.runtimeOperations(request.params.id, request.query.instanceId),
  );
  app.post<{ Params: { id: string }; Body: unknown }>(
    "/remote-hosts/:id/runtime/skills/select",
    { schema: { params } },
    async (request) => {
      const v = body(request.body, ["instanceId", "path"]);
      if (!uuid(v.instanceId) || typeof v.path !== "string" || v.path.length > 4096)
        throw new RemoteError("目录无效。", 400);
      return remotes.selectSkillDirectory(request.params.id, v.instanceId, v.path);
    },
  );
  app.get<{ Params: { id: string }; Querystring: Record<string, unknown> }>(
    "/remote-hosts/:id/runtime/engine-import-sources",
    async (request) => {
      const q = body(request.query, ["instanceId", "kind", "path", "cursor"]);
      if (
        !uuid(q.instanceId) ||
        (q.path !== undefined && (typeof q.path !== "string" || q.path.length > 4096)) ||
        (q.cursor !== undefined && (typeof q.cursor !== "string" || q.cursor.length > 8192))
      )
        throw new RemoteError("来源查询无效。", 400);
      return remotes.runtimeEngineSources(request.params.id, q.instanceId, {
        kind: sourceKind(q.kind),
        ...(q.path === undefined ? {} : { path: q.path as string }),
        ...(q.cursor === undefined ? {} : { cursor: q.cursor as string }),
      });
    },
  );
  app.post<{ Params: { id: string }; Body: unknown }>(
    "/remote-hosts/:id/runtime/engine-import-sources/select",
    async (request) => {
      const v = body(request.body, ["instanceId", "kind", "path"]);
      if (!uuid(v.instanceId) || typeof v.path !== "string" || v.path.length > 4096)
        throw new RemoteError("来源选择无效。", 400);
      return remotes.selectEngineSource(request.params.id, v.instanceId, sourceKind(v.kind), v.path);
    },
  );
  app.post<{ Params: { id: string }; Body: unknown }>(
    "/remote-hosts/:id/runtime/resources/mcp-imports/preview",
    { schema: { params } },
    async (request) => {
      const input = body(request.body, ["instanceId", "source", "selectionId", "json"]);
      if (!uuid(input.instanceId)) throw new RemoteError("MCP 执行实例无效。", 400);
      if (
        input.source === "json" &&
        input.selectionId === undefined &&
        typeof input.json === "string" &&
        Buffer.byteLength(input.json) <= 131072
      )
        return remotes.previewMcpImport(request.params.id, input.instanceId, { source: "json", json: input.json });
      if (
        (input.source !== "codex" && input.source !== "claude") ||
        !uuid(input.selectionId) ||
        input.json !== undefined
      )
        throw new RemoteError("MCP 来源预览请求无效。", 400);
      return remotes.previewMcpImport(request.params.id, input.instanceId, {
        source: input.source,
        selectionId: input.selectionId,
      });
    },
  );
  app.get<{ Params: { id: string; previewId: string }; Querystring: { instanceId: string } }>(
    "/remote-hosts/:id/runtime/resources/mcp-imports/:previewId",
    {
      schema: { params: targetParams("previewId"), querystring: instanceQuery },
      preValidation: async (request) => {
        if (
          Object.keys(request.query).some((key) => key !== "instanceId") ||
          request.headers["transfer-encoding"] ||
          Number(request.headers["content-length"] ?? 0) !== 0
        )
          throw new RemoteError("MCP 回执核对不接受正文或额外参数。", 400);
      },
    },
    async (request) =>
      remotes.runtimeMcpImportReceipt(request.params.id, request.query.instanceId, request.params.previewId),
  );
  app.post<{ Params: { id: string }; Body: unknown }>(
    "/remote-hosts/:id/runtime/engine-configurations/import-preview",
    async (request) => {
      const v = body(request.body, ["instanceId", "engine", "configSelectionId", "authSelectionId"]);
      if (
        !uuid(v.instanceId) ||
        !["codex", "claude"].includes(v.engine as string) ||
        !uuid(v.configSelectionId) ||
        (v.authSelectionId !== undefined && !uuid(v.authSelectionId))
      )
        throw new RemoteError("导入来源无效。", 400);
      return remotes.previewEngineImport(request.params.id, v.instanceId, {
        engine: v.engine as "codex" | "claude",
        configSelectionId: v.configSelectionId,
        ...(v.authSelectionId === undefined ? {} : { authSelectionId: v.authSelectionId as string }),
      });
    },
  );
  app.post<{ Params: { id: string; configurationId: string }; Body: unknown }>(
    "/remote-hosts/:id/runtime/engine-configurations/:configurationId/auth-import-preview",
    async (request) => {
      const v = body(request.body, ["instanceId", "expectedRevision", "authSelectionId"]);
      if (!uuid(v.instanceId) || !Number.isSafeInteger(v.expectedRevision) || !uuid(v.authSelectionId))
        throw new RemoteError("登录导入来源无效。", 400);
      return remotes.previewEngineAuthImport(request.params.id, v.instanceId, {
        configurationId: request.params.configurationId,
        expectedRevision: v.expectedRevision as number,
        authSelectionId: v.authSelectionId,
      });
    },
  );
  app.get<{ Params: { id: string }; Querystring: Record<string, unknown> }>(
    "/remote-hosts/:id/runtime/engine-import-receipt",
    async (request) => {
      const v = body(request.query, ["instanceId", "engine", "previewId", "configurationId"]);
      if (
        !uuid(v.instanceId) ||
        !["codex", "claude"].includes(v.engine as string) ||
        !uuid(v.previewId) ||
        (v.configurationId !== undefined && !uuid(v.configurationId))
      )
        throw new RemoteError("回执查询身份无效。", 400);
      return remotes.runtimeEngineImportReceipt(request.params.id, v.instanceId, {
        engine: v.engine as "codex" | "claude",
        previewId: v.previewId,
        ...(v.configurationId === undefined ? {} : { configurationId: v.configurationId as string }),
      });
    },
  );
  const knowledgeIdQuery = { type: "string", maxLength: knowledgePathLimit };
  app.get<{ Params: { id: string }; Querystring: { instanceId: string; documentId: string } }>(
    "/remote-hosts/:id/runtime/knowledge/document",
    {
      schema: {
        params,
        querystring: {
          ...instanceQuery,
          required: ["instanceId", "documentId"],
          properties: { ...instanceQuery.properties, documentId: knowledgeIdQuery },
        },
      },
    },
    async (request) =>
      remotes.runtimeKnowledgeDocument(request.params.id, request.query.instanceId, request.query.documentId),
  );
  app.post<{ Params: { id: string }; Querystring: { documentId: string }; Body: unknown }>(
    "/remote-hosts/:id/runtime/knowledge/document",
    {
      schema: {
        params,
        querystring: {
          type: "object",
          additionalProperties: false,
          required: ["documentId"],
          properties: { documentId: knowledgeIdQuery },
        },
      },
    },
    async (request) => {
      const input = body(request.body, ["instanceId", "requestId", "document"]);
      if (!uuid(input.instanceId) || !uuid(input.requestId)) throw new RemoteError("请提供实例与固定请求 ID。", 400);
      return remotes.mutateRuntime(
        request.params.id,
        input.instanceId,
        input.requestId,
        "saveKnowledge",
        { document: input.document },
        request.query.documentId,
      );
    },
  );
  const libraryReads = [
    ["/resources/mcp-imports", "runtimeMcpImportRecords", undefined],
    ["/agents/:agentId/documents", "runtimeAgentDocuments", "agentId"],
    ["/resources/skills", "runtimeSkills", undefined],
    ["/resources/mcp", "runtimeMcp", undefined],
    ["/resources/mcp/:resourceId/details", "runtimeMcpDetails", "resourceId"],
    ["/resources/native-discovery", "runtimeNativeResourceDiscovery", undefined],
    ["/resources/skills/:resourceId/source", "runtimeSkillSource", "resourceId"],
    ["/agents/:agentId/resources", "runtimeAgentResources", "agentId"],
    ["/knowledge/documents/:documentId", "runtimeKnowledgeDocument", "documentId"],
  ] as const;
  for (const [path, method, target] of libraryReads)
    app.get<{ Params: Record<string, string>; Querystring: { instanceId: string } }>(
      `/remote-hosts/:id/runtime${path}`,
      {
        preValidation: async (request) => {
          if (Object.keys(request.query).some((k) => k !== "instanceId"))
            throw new RemoteError("不支持的查询字段。", 400);
          if (
            ["/resources/native-discovery", "/resources/mcp-imports"].includes(path) &&
            (request.headers["transfer-encoding"] || Number(request.headers["content-length"] ?? 0) !== 0)
          )
            throw new RemoteError("资源发现查询不接受正文。", 400);
        },
        schema: { params: target ? targetParams(target) : params, querystring: instanceQuery },
      },
      async (request) =>
        remotes[method](request.params.id, request.query.instanceId, target ? request.params[target] : ""),
    );
  app.get<{
    Params: { id: string };
    Querystring: { instanceId: string } & KnowledgeListInput;
  }>(
    "/remote-hosts/:id/runtime/knowledge/documents",
    {
      preValidation: async (request) => {
        if (
          Object.keys(request.query).some(
            (k) =>
              ![
                "instanceId",
                "query",
                "offset",
                "limit",
                "folder",
                "conversationId",
                "scope",
                "scopeId",
                ...knowledgePinFilterKeys,
              ].includes(k),
          )
        )
          throw new RemoteError("不支持的查询字段。", 400);
      },
      schema: {
        params,
        querystring: {
          ...instanceQuery,
          properties: {
            ...instanceQuery.properties,
            query: { type: "string", maxLength: 200 },
            folder: { type: "string", maxLength: knowledgePathLimit },
            scope: { type: "string", enum: ["global", "project", "agent"] },
            pinProjects: { type: "string" },
            pinAgents: { type: "string" },
            pinGlobal: { type: "string", const: "yes" },
            scopeId: { type: "string", pattern: "^[A-Za-z0-9_-]{1,100}$" },
            conversationId: resourceId,
            offset: { type: "integer", minimum: 0 },
            limit: { type: "integer", minimum: 1, maximum: 100 },
          },
        },
      },
    },
    async (request) => {
      const { instanceId, ...query } = request.query;
      return remotes.runtimeKnowledgeList(request.params.id, instanceId, query);
    },
  );
  const projectReads = [
    ["/projects", "runtimeProjects", undefined],
    ["/projects/operations/:requestId", "runtimeProjectOperation", "requestId"],
    ["/projects/:projectId", "runtimeProject", "projectId"],
  ] as const;
  for (const [path, method, target] of projectReads)
    app.get<{ Params: Record<string, string>; Querystring: { instanceId: string } }>(
      `/remote-hosts/:id/runtime${path}`,
      {
        preValidation: async (request) => {
          if (Object.keys(request.query).some((key) => key !== "instanceId"))
            throw new RemoteError("远端项目查询包含不支持的字段。", 400);
        },
        schema: { params: target ? targetParams(target) : params, querystring: instanceQuery },
      },
      async (request) =>
        remotes[method](request.params.id, request.query.instanceId, target ? request.params[target] : ""),
    );
  const gitScope = { type: "string", enum: ["repository", "conversation"] };
  const workspaceRoutes = [
    [
      "/events",
      "workspaceEvents",
      {
        after: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
        limit: { type: "integer", minimum: 1, maximum: 500 },
      },
      ["scopeId", "after"],
    ],
    ["", "workspaceScope", {}, []],
    [
      "/tree",
      "workspaceTree",
      { path: { type: "string", maxLength: 4096 }, cursor: { type: "string", maxLength: 16000 } },
      ["scopeId"],
    ],
    ["/paths", "workspaceSearchPaths", { query: { type: "string", maxLength: 256 } }, ["scopeId", "query"]],
    ["/file", "workspaceFile", { path: { type: "string", minLength: 1, maxLength: 4096 } }, ["scopeId", "path"]],
    ["/git", "workspaceGitStatus", { gitScope }, ["scopeId"]],
    [
      "/git/history",
      "workspaceGitHistory",
      { gitScope, offset: { type: "integer", minimum: 0, maximum: 10000 } },
      ["scopeId"],
    ],
    [
      "/git/commit",
      "workspaceGitCommit",
      { gitScope, commit: { type: "string", pattern: "^(?:[a-f0-9]{40}|[a-f0-9]{64})$" } },
      ["scopeId", "commit"],
    ],
    [
      "/git/diff",
      "workspaceGitDiff",
      {
        gitScope,
        path: { type: "string", minLength: 1, maxLength: 4096 },
        commit: { type: "string", pattern: "^(?:[a-f0-9]{40}|[a-f0-9]{64})$" },
        kind: { type: "string", enum: ["working", "staged", "commit"] },
      },
      ["scopeId", "path", "kind"],
    ],
  ] as const;
  for (const [suffix, method, fields, required] of workspaceRoutes) {
    const properties = {
      instanceId: params.properties.id,
      ...(suffix ? { scopeId: { type: "string", pattern: "^[a-f0-9]{64}$" } } : {}),
      ...fields,
    };
    app.get<{ Params: { id: string; conversationId: string }; Querystring: WorkspaceQuery & { instanceId: string } }>(
      `/remote-hosts/:id/runtime/workspaces/:conversationId${suffix}`,
      {
        preValidation: async (request) => {
          if (Object.keys(request.query).some((key) => !Object.hasOwn(properties, key)))
            throw new RemoteError("远端工作区查询包含不支持的字段。", 400);
        },
        schema: {
          params: targetParams("conversationId"),
          querystring: {
            type: "object",
            additionalProperties: false,
            properties,
            required: ["instanceId", ...required],
          },
        },
      },
      async (request) => {
        const { instanceId, ...query } = request.query;
        return remotes[method](request.params.id, instanceId, request.params.conversationId, query);
      },
    );
  }
  app.get<{ Params: { id: string }; Querystring: unknown }>(
    "/remote-hosts/:id/runtime/conversation-start-paths",
    async (request) => {
      await noTraceBody(request);
      const { instanceId, selectionId, ...query } = body(request.query, [
        "instanceId",
        "selectionId",
        "id",
        "conversationId",
        "executionId",
        "query",
      ]);
      if (!uuid(instanceId) || !uuid(selectionId)) throw new RemoteError("远端目录选择已失效。", 400);
      return remotes.searchFirstConversationPaths(request.params.id, instanceId, selectionId, query);
    },
  );
  app.get<{ Params: { id: string }; Querystring: unknown }>(
    "/remote-hosts/:id/runtime/cron/snapshot",
    async (request) => {
      const q = body(request.query, ["instanceId"]);
      if (!uuid(q.instanceId)) throw new RemoteError("实例无效。", 400);
      return remotes.runtimeCronSnapshot(request.params.id, q.instanceId);
    },
  );
  app.get<{ Params: { id: string; runId: string }; Querystring: unknown }>(
    "/remote-hosts/:id/runtime/cron/runs/:runId",
    async (request) => {
      const q = body(request.query, ["instanceId"]);
      if (!uuid(q.instanceId)) throw new RemoteError("实例无效。", 400);
      return remotes.runtimeCronRunDetails(request.params.id, q.instanceId, request.params.runId);
    },
  );
  app.get<{ Params: { id: string; planId: string; manualRequestId: string }; Querystring: unknown }>(
    "/remote-hosts/:id/runtime/cron/plans/:planId/manual-requests/:manualRequestId",
    async (request) => {
      const q = body(request.query, ["instanceId"]);
      if (!uuid(q.instanceId)) throw new RemoteError("实例无效。", 400);
      return remotes.runtimeCronManualReceipt(
        request.params.id,
        q.instanceId,
        request.params.planId,
        request.params.manualRequestId,
      );
    },
  );
  app.post<{ Params: { id: string }; Body: unknown }>(
    "/remote-hosts/:id/runtime/knowledge/history/read",
    { schema: { params } },
    async (request) => {
      const input = body(request.body, ["instanceId", "command"]);
      if (!uuid(input.instanceId)) throw new RemoteError("实例无效。", 400);
      return remotes.runtimeKnowledgeHistory(request.params.id, input.instanceId, input.command);
    },
  );
  const mutations = [
    ["/resources/mcp-imports/confirm", "confirmMcpImport", ["source", "previewId"]],
    ["/cron/plans", "createCronPlan", ["plan"]],
    ["/cron/plans/:planId/edit", "updateCronPlan", ["patch"], "planId"],
    ["/cron/plans/:planId/enabled", "setCronPlanEnabled", ["enabled"], "planId"],
    ["/cron/plans/:planId/run", "runCronPlan", ["manualRequestId", "expectedRevision"], "planId"],
    ["/cron/plans/:planId/stop-bash", "stopCronBash", ["runId"], "planId"],
    ["/cron/plans/:planId/cancel-pending", "cancelCronPending", ["runId"], "planId"],
    ["/cron/plans/:planId/remove", "removeCronPlan", [], "planId"],
    [
      "/engine-configurations/:configurationId/edit",
      "updateEngineConfiguration",
      ["engine", "patch"],
      "configurationId",
    ],
    ["/engine-configurations/:configurationId/remove", "removeEngineConfiguration", ["engine"], "configurationId"],
    ["/engine-configurations/import-confirm", "confirmEngineImport", ["engine", "previewId"]],
    [
      "/engine-configurations/:configurationId/auth-import-confirm",
      "confirmEngineAuthImport",
      ["previewId"],
      "configurationId",
    ],
    ["/agents/:agentId/documents", "saveAgentDocument", ["field", "expectedHash", "text"], "agentId"],
    ["/agents/:agentId/memory/undo", "undoAgentMemory", ["key", "id"], "agentId"],
    ["/resources/skills", "createSkill", ["skill"]],
    ["/resources/skills/:resourceId/edit", "updateSkill", ["patch"], "resourceId"],
    ["/resources/native-discovery/skills/:resourceId/restore", "restoreDiscoveredSkill", [], "resourceId"],
    ["/resources/skills/:resourceId/remove", "removeSkill", ["agentIds"], "resourceId"],
    ["/resources/mcp", "createMcp", ["resource"]],
    ["/resources/mcp/:resourceId/edit", "updateMcp", ["patch"], "resourceId"],
    ["/resources/mcp/:resourceId/test", "testMcp", ["expectedRevision"], "resourceId"],
    ["/resources/mcp/:resourceId/remove", "removeMcp", ["agentIds"], "resourceId"],
    ["/agents/:agentId/resources", "selectAgentResources", ["expectedRevision", "resourceIds"], "agentId"],
    ["/knowledge/documents", "createKnowledge", ["document"]],
    ["/knowledge/pins", "pinKnowledge", ["pins"]],
    ["/knowledge/history", "knowledgeHistory", ["command"]],
    ["/knowledge/documents/:documentId", "saveKnowledge", ["document"], "documentId"],
    ["/projects", "createProject", ["project"]],
    ["/projects/:projectId", "updateProject", ["patch"], "projectId"],
    ["/agents/:agentId/pause", "setAgentPaused", ["paused"], "agentId"],
    ["/agents/:agentId/profile", "updateAgentProfile", ["profile"], "agentId"],
    ["/agents/:agentId/archive", "setAgentArchived", ["archived"], "agentId"],
    ["/agents", "createAgent", ["agent"]],
    ["/engine-configurations", "createEngineConfiguration", ["configuration"]],
    ["/agents/:agentId/engine-configuration", "bindEngineConfiguration", ["configurationId"], "agentId"],
    [
      "/conversation-starts",
      "startConversation",
      [
        "id",
        "conversationId",
        "executionId",
        "agentId",
        "projectId",
        "selectionId",
        "preferencesRevision",
        "input",
        "images",
        "initialExecutionPreferences",
        "pathReferences",
      ],
    ],
    [
      "/workbench-preferences",
      "saveWorkbenchPreferences",
      ["expectedRevision", "defaultAgentId", "selectionId", "onboardingHandled"],
    ],
    [
      "/conversation-execution-preferences",
      "saveExecutionPreferences",
      ["id", "conversationId", "agentId", "expectedRevision", "model", "reasoningEffort"],
    ],
    [
      "/conversations/:conversationId/project",
      "moveConversationProject",
      ["expectedRevision", "projectId"],
      "conversationId",
    ],
    ["/conversations/:conversationId/title", "renameConversation", ["expectedRevision", "title"], "conversationId"],
    ["/conversations", "createConversation", ["conversation"]],
    ["/conversations/:conversationId/directory", "changeDirectory", ["selectionId"], "conversationId"],
    ["/executions", "sendMessage", ["execution"]],
    ["/executions/:executionId/cancel", "cancelExecution", [], "executionId"],
    ["/executions/:executionId/continue-configuration", "continueConfiguration", [], "executionId"],
    ["/executions/:executionId/reconcile", "reconcileExecution", [], "executionId"],
    ["/steering", "steerMessage", ["steering"]],
    ["/requests/respond", "respond", ["response"]],
  ] as const;
  for (const [path, action, keys, target] of mutations)
    app.post<{ Params: Record<string, string>; Body: unknown }>(
      `/remote-hosts/:id/runtime${path}`,
      { schema: { params: target ? targetParams(target) : params } },
      async (request) => {
        const input = body(request.body, ["instanceId", "requestId", ...keys]);
        if (!uuid(input.instanceId) || !uuid(input.requestId)) throw new RemoteError("请提供实例与固定请求 ID。", 400);
        const { instanceId, requestId, ...payload } = input;
        return remotes.mutateRuntime(
          request.params.id,
          instanceId,
          requestId,
          action,
          payload,
          target ? request.params[target] : undefined,
        );
      },
    );
}

import { nativeConfigurationDefaults } from "./workbench-preferences.js";
import { registerTraceApi } from "./trace-api.js";
import { listSshIdentitySources, selectSshIdentitySource } from "./ssh-identity-sources.js";
import { registerGroupWorkerApi } from "./groups/worker-api.js";
import { registerGroupApi } from "./groups/api.js";
import { registerBrowserApi } from "./browser/api.js";
import { registerWorkspaceApi } from "./workspaces/api.js";
import { registerProjectApi } from "./projects/api.js";
import { listRuntimeDirectories, selectRuntimeDirectory } from "./directories.js";
import { registerRemoteApi } from "./remotes/api.js";
import { registerEngineConfigurationApi } from "./engine-configuration/api.js";
import { registerResourceApi } from "./resources/api.js";
import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { stat } from "node:fs/promises";
import { canonicalServerOrigin, knowledgeIdPattern, type RuntimeEventEnvelope } from "@cwb/runtime-core";
import { sameToken } from "./auth.js";
import { RuntimeService, RuntimeServiceError } from "./service.js";

export interface RuntimeApiOptions {
  service: RuntimeService;
  token: string;
  allowedOrigins?: readonly string[];
  publicOrigin?: string;
  /** Trusted owned-parent IPC only; never a CLI setting or HTTP registration. */
  localBrowserControlCapability?: string;
  acceptsMutations?: (method: string, url: string) => boolean;
}
const id = { type: "string", minLength: 1, maxLength: 100, pattern: "^[a-zA-Z0-9_-]+$" } as const;
const text = { type: "string", minLength: 1, maxLength: 1_000_000 } as const;
const objectBody = (properties: object, required: string[]) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});

/** Authenticated business API with an explicit public authority and private probe. */
export function buildRuntimeApi({
  service,
  token,
  allowedOrigins = [],
  acceptsMutations,
  publicOrigin,
  localBrowserControlCapability,
}: RuntimeApiOptions) {
  if (token.length < 32) throw new Error("A local runtime token must contain at least 32 characters");
  const app = Fastify({ logger: false, bodyLimit: 1_100_000, ajv: { customOptions: { allowUnionTypes: true } } });
  const api = app as typeof app & { runtimeProbeAuthority?: string };
  const publicAddress = publicOrigin ? canonicalServerOrigin(publicOrigin) : undefined;
  const matchesAuthority = (host: string, origin: string | undefined) => {
    if (!origin) return false;
    try {
      return canonicalServerOrigin(`${new URL(origin).protocol}//${host}`) === origin;
    } catch {
      return false;
    }
  };
  const streams = new Set<() => void>();
  app.addHook("onRequest", async (request, reply) => {
    const host = request.headers.host ?? "";
    const privateAuthority = api.runtimeProbeAuthority;
    const peer = request.raw.socket.remoteAddress;
    const localProbe = peer === "127.0.0.1" || peer === "::ffff:127.0.0.1" || peer === "::1";
    if (
      privateAuthority
        ? !(localProbe && matchesAuthority(host, `http://${privateAuthority}`)) &&
          !matchesAuthority(host, publicAddress)
        : !matchesAuthority(host, publicAddress) && !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?$/i.test(host)
    )
      return reply.code(403).send({ message: "Host is not permitted" });
    const origin = request.headers.origin;
    if (origin && !allowedOrigins.includes(origin)) return reply.code(403).send({ message: "Origin is not permitted" });
    const authorization = request.headers.authorization;
    if (!authorization?.startsWith("Bearer ") || !sameToken(authorization.slice(7), token))
      return reply.code(401).send({ message: "Local runtime authentication required" });
    const instance = request.headers["x-cwb-runtime-instance"];
    if (instance !== undefined && instance !== service.instanceId)
      return reply
        .code(409)
        .send({ code: "INSTANCE_MISMATCH", message: "Runtime instance changed; no operation was applied" });
    reply.header("Cache-Control", "no-store");
    if (acceptsMutations && !acceptsMutations(request.method, request.url) && !["GET", "HEAD"].includes(request.method))
      return reply.code(503).send({ message: "Runtime shutdown requires review; new operations are disabled" });
  });
  app.setErrorHandler<Error & { statusCode?: number; validation?: unknown }>((error, _request, reply) => {
    const code =
      error instanceof RuntimeServiceError ? error.statusCode : error.validation ? 400 : (error.statusCode ?? 500);
    reply.code(code).send({
      message: code >= 500 ? "Runtime operation failed; inspect health and persisted execution state" : error.message,
    });
  });
  app.get(
    "/workbench-preferences",
    {
      preValidation: async (request, reply) => {
        if (
          Object.keys(request.query as object).length ||
          request.headers["transfer-encoding"] ||
          (request.headers["content-length"] && request.headers["content-length"] !== "0")
        )
          return reply.code(400).send({ message: "This read accepts no input" });
      },
    },
    async () => ({ preferences: service.workbenchPreferences(), nativeDefaults: nativeConfigurationDefaults() }),
  );
  app.post(
    "/workbench-preferences",
    {
      preValidation: async (request, reply) => {
        const body = request.body;
        if (
          !body ||
          typeof body !== "object" ||
          Array.isArray(body) ||
          Object.keys(body).some(
            (key) => !["expectedRevision", "defaultAgentId", "defaultCwd", "onboardingHandled"].includes(key),
          )
        )
          return reply.code(400).send({ message: "Invalid workbench preferences" });
      },
      schema: {
        body: objectBody(
          {
            expectedRevision: { type: "integer", minimum: 0 },
            defaultAgentId: { anyOf: [id, { type: "null" }] },
            defaultCwd: { type: "string", minLength: 1, maxLength: 4096 },
            onboardingHandled: { type: "boolean" },
          },
          ["expectedRevision", "defaultAgentId", "defaultCwd", "onboardingHandled"],
        ),
      },
    },
    async (request) =>
      service.saveWorkbenchPreferences(request.body as import("@cwb/runtime-core").WorkbenchPreferencesUpdate),
  );
  registerEngineConfigurationApi(app, service);
  registerResourceApi(app, service);
  registerTraceApi(app, service);
  registerRemoteApi(app, service.remotes, service.instanceId);
  registerGroupApi(app, service.groups);
  if (localBrowserControlCapability !== undefined && !/^[A-Za-z0-9_-]{43}$/.test(localBrowserControlCapability))
    throw Error("Invalid private browser control capability");
  const browserControlGeneration = service.browsers.providers.generation;
  registerBrowserApi(
    app,
    service.browsers,
    (value) =>
      typeof value === "string" &&
      !!localBrowserControlCapability &&
      !!browserControlGeneration &&
      service.browsers.providers.matches(browserControlGeneration) &&
      service.browsers.acceptsContinuations &&
      sameToken(value, localBrowserControlCapability),
  );
  registerProjectApi(app, service.projects);
  registerWorkspaceApi(app, service.workspaces);
  registerGroupWorkerApi(app, service.groupWorkers, service.instanceId);
  app.get(
    "/connection/identity",
    {
      preValidation: async (request) => {
        if (
          Object.keys(request.query as object).length ||
          request.body !== undefined ||
          request.headers["transfer-encoding"] !== undefined ||
          (request.headers["content-length"] !== undefined && request.headers["content-length"] !== "0")
        )
          throw new RuntimeServiceError("Connection identity accepts no input", 400);
      },
    },
    async () => ({
      protocolVersion: 1,
      instanceId: service.instanceId,
      role: service.connectionRole,
    }),
  );
  app.get("/health", async () => service.health());
  app.addHook("preValidation", async (request) => {
    if (!request.url.startsWith("/cron/")) return;
    const strict = (value: unknown, keys: string[]) => {
      if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        Object.keys(value).some((key) => !keys.includes(key))
      )
        throw new RuntimeServiceError("计划请求包含不支持的字段", 400);
      return value as Record<string, unknown>;
    };
    if (Object.keys(request.query as object).length) throw new RuntimeServiceError("计划查询包含不支持的字段", 400);
    if (request.method === "POST") {
      const path = request.url.split("?")[0]!;
      const keys =
        path === "/cron/plans"
          ? ["id", "name", "expression", "action"]
          : path.endsWith("/edit")
            ? ["expectedRevision", "name", "expression", "input"]
            : path.endsWith("/enabled")
              ? ["enabled"]
              : path.endsWith("/run")
                ? ["requestId"]
                : path.endsWith("/cancel-pending")
                  ? ["runId"]
                  : [];
      const value = strict(request.body, keys);
      if (path === "/cron/plans") {
        const action = strict(value.action, ["type", "payload"]);
        if (action.type !== "agent.message") throw new RuntimeServiceError("不支持的计划动作", 400);
        strict(action.payload, ["conversationId", "input"]);
      }
    } else if (request.body !== undefined) throw new RuntimeServiceError("只读或删除请求不接受正文", 400);
  });
  app.get<{ Params: { id: string; requestId: string } }>(
    "/cron/plans/:id/manual-requests/:requestId",
    { schema: { params: objectBody({ id, requestId: id }, ["id", "requestId"]) } },
    async (request) => service.cron.manualReceipt(request.params.id, request.params.requestId),
  );
  app.get("/cron/snapshot", async () => service.cron.snapshot());
  app.post<{ Body: import("@cwb/runtime-core").AgentSetupInput }>(
    "/agent-setups",
    {
      preValidation: async (request, reply) => {
        if (
          Object.keys(request.query as object).length ||
          !request.body ||
          typeof request.body !== "object" ||
          Array.isArray(request.body) ||
          Object.keys(request.body).some(
            (key) =>
              ![
                "id",
                "agentId",
                "engine",
                "name",
                "configurationId",
                "setDefault",
                "expectedPreferencesRevision",
              ].includes(key),
          )
        )
          return reply.code(400).send({ message: "Invalid Agent setup" });
      },
      schema: {
        body: objectBody(
          {
            id,
            agentId: id,
            engine: { type: "string", enum: ["codex", "claude"] },
            name: { type: "string", minLength: 1, maxLength: 100 },
            configurationId: { anyOf: [id, { type: "null" }] },
            setDefault: { type: "boolean" },
            expectedPreferencesRevision: { type: "integer", minimum: 0 },
          },
          ["id", "agentId", "engine", "name", "configurationId", "setDefault"],
        ),
      },
    },
    async (request) => service.setupAgent(request.body),
  );
  app.get<{ Params: { id: string } }>(
    "/agent-setups/:id",
    {
      preValidation: async (request, reply) => {
        if (
          !/^[A-Za-z0-9_-]{1,100}$/.test(request.params.id) ||
          Object.keys(request.query as object).length ||
          request.headers["transfer-encoding"] ||
          (request.headers["content-length"] && request.headers["content-length"] !== "0")
        )
          return reply.code(400).send({ message: "Invalid Agent setup receipt read" });
      },
    },
    async (request) => service.agentSetupReceipt(request.params.id),
  );
  app.post<{ Body: import("@cwb/runtime-core").ConversationStartInput }>(
    "/conversation-starts",
    {
      preValidation: async (request, reply) => {
        if (
          Object.keys(request.query as object).length ||
          !request.body ||
          typeof request.body !== "object" ||
          Array.isArray(request.body) ||
          Object.keys(request.body).some(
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
          )
        )
          return reply.code(400).send({ message: "Invalid first-message input" });
      },
      schema: {
        body: objectBody(
          {
            id,
            conversationId: id,
            executionId: id,
            agentId: id,
            projectId: id,
            cwd: { type: "string", minLength: 1, maxLength: 4096 },
            preferencesRevision: { type: "integer", minimum: 0 },
            input: text,
          },
          ["id", "conversationId", "executionId", "input"],
        ),
      },
    },
    async (request) => service.startConversation(request.body),
  );
  app.get<{ Params: { id: string } }>(
    "/conversation-starts/:id",
    {
      preValidation: async (request, reply) => {
        if (
          !/^[A-Za-z0-9_-]{1,100}$/.test(request.params.id) ||
          Object.keys(request.query as object).length ||
          request.headers["transfer-encoding"] ||
          (request.headers["content-length"] && request.headers["content-length"] !== "0")
        )
          return reply.code(400).send({ message: "Invalid first-message receipt read" });
      },
    },
    async (request) => service.conversationStartReceipt(request.params.id),
  );
  app.post<{
    Params: { id: string };
    Body: Omit<import("@cwb/runtime-core").ConversationTitleInput, "conversationId">;
  }>(
    "/conversations/:id/title",
    {
      preValidation: async (request, reply) => {
        if (
          !/^[A-Za-z0-9_-]{1,100}$/.test(request.params.id) ||
          Object.keys(request.query as object).length ||
          !request.body ||
          typeof request.body !== "object" ||
          Array.isArray(request.body) ||
          Object.keys(request.body).some((key) => !["expectedRevision", "title"].includes(key))
        )
          return reply.code(400).send({ message: "Invalid conversation title" });
      },
      schema: {
        body: objectBody(
          {
            expectedRevision: { type: "integer", minimum: 0 },
            title: { type: "string", minLength: 1, maxLength: 120 },
          },
          ["expectedRevision", "title"],
        ),
      },
    },
    async (request) => service.renameConversation({ ...request.body, conversationId: request.params.id }),
  );
  app.post<{
    Params: { id: string };
    Body: { expectedRevision: number; name: string; expression: string; input: string };
  }>(
    "/cron/plans/:id/edit",
    {
      schema: {
        params: objectBody({ id }, ["id"]),
        body: objectBody(
          {
            expectedRevision: { type: "integer", minimum: 1 },
            name: { type: "string", minLength: 1, maxLength: 200 },
            expression: { type: "string", minLength: 1, maxLength: 200 },
            input: text,
          },
          ["expectedRevision", "name", "expression", "input"],
        ),
      },
    },
    async (request) => service.cron.edit(request.params.id, request.body),
  );
  app.delete<{ Params: { id: string } }>(
    "/cron/plans/:id",
    { schema: { params: objectBody({ id }, ["id"]) } },
    async (request) => {
      service.cron.delete(request.params.id);
      return { deleted: true };
    },
  );
  app.post<{
    Body: { id: string; name: string; expression: string; action: { type: string; payload: Record<string, unknown> } };
  }>(
    "/cron/plans",
    {
      schema: {
        body: objectBody(
          {
            id,
            name: { type: "string", minLength: 1, maxLength: 200 },
            expression: { type: "string", minLength: 1, maxLength: 200 },
            action: {
              type: "object",
              additionalProperties: false,
              required: ["type", "payload"],
              properties: {
                type: { type: "string", minLength: 1, maxLength: 100 },
                payload: { type: "object", additionalProperties: true },
              },
            },
          },
          ["id", "name", "expression", "action"],
        ),
      },
    },
    async (request, reply) => reply.code(201).send(service.cron.create(request.body)),
  );
  app.post<{ Params: { id: string }; Body: { enabled: boolean } }>(
    "/cron/plans/:id/enabled",
    {
      schema: { params: objectBody({ id }, ["id"]), body: objectBody({ enabled: { type: "boolean" } }, ["enabled"]) },
    },
    async (request) => service.cron.setEnabled(request.params.id, request.body.enabled),
  );
  app.post<{ Params: { id: string }; Body: { requestId: string } }>(
    "/cron/plans/:id/run",
    {
      schema: { params: objectBody({ id }, ["id"]), body: objectBody({ requestId: id }, ["requestId"]) },
    },
    async (request) => service.cron.runNow(request.params.id, request.body.requestId),
  );
  app.post<{ Params: { id: string }; Body: { runId: string } }>(
    "/cron/plans/:id/cancel-pending",
    {
      schema: { params: objectBody({ id }, ["id"]), body: objectBody({ runId: id }, ["runId"]) },
    },
    async (request) => {
      service.cron.cancelPending(request.params.id, request.body.runId);
      return { cancelled: true };
    },
  );
  for (const source of [false, true]) {
    const route = source ? "/ssh-identity-sources" : "/directories";
    app.get<{ Querystring: { path?: string; cursor?: string } }>(
      route,
      {
        preValidation: async (request) => {
          if (
            Object.keys(request.query).some((key) => !["path", "cursor"].includes(key)) ||
            request.body !== undefined ||
            request.headers["transfer-encoding"] !== undefined ||
            (request.headers["content-length"] !== undefined && request.headers["content-length"] !== "0")
          )
            throw new RuntimeServiceError("来源查询包含不支持字段。", 400);
        },
        schema: {
          querystring: objectBody(
            { path: { type: "string", maxLength: 4096 }, cursor: { type: "string", maxLength: 8192 } },
            [],
          ),
        },
      },
      async (request) => ({
        instanceId: service.instanceId,
        ...(await (source ? listSshIdentitySources : listRuntimeDirectories)(request.query.path, request.query.cursor)),
      }),
    );
    app.post<{ Body: { path: string } }>(
      `${route}/select`,
      {
        preValidation: async (request) => {
          const value = request.body;
          if (
            Object.keys(request.query as object).length ||
            !value ||
            typeof value !== "object" ||
            Array.isArray(value) ||
            Object.keys(value).some((key) => key !== "path")
          )
            throw new RuntimeServiceError("来源选择包含不支持字段。", 400);
        },
        schema: { body: objectBody({ path: { type: "string", minLength: 1, maxLength: 4096 } }, ["path"]) },
      },
      async (request) => ({
        instanceId: service.instanceId,
        ...(await (source ? selectSshIdentitySource : selectRuntimeDirectory)(request.body.path)),
      }),
    );
  }
  app.get("/engines", async () => service.engines());
  app.get("/snapshot", async () => ({
    instanceId: service.instanceId,
    ...service.health(),
    engines: service.engines(),
    agents: service.store.agents(),
    projects: service.projects.list(),
    resourceSelections: service.store.agents().map((agent) => service.resources.selection(agent.id)),
    conversations: service.conversationProjection(),
    executions: service.store.executions(),
    pending: service.store.pending(),
    steering: service.store.steering(),
    sequence: service.store.latestSequence(),
  }));
  app.get<{ Querystring: { query?: string; offset?: number; limit?: number } }>(
    "/knowledge/documents",
    {
      schema: {
        querystring: objectBody(
          {
            query: { type: "string", maxLength: 200 },
            offset: { type: "integer", minimum: 0 },
            limit: { type: "integer", minimum: 1, maximum: 100 },
          },
          [],
        ),
      },
    },
    async (request) =>
      service.knowledge.list(request.query.query ?? "", request.query.offset ?? 0, request.query.limit ?? 50),
  );
  app.get<{ Params: { id: string } }>(
    "/knowledge/documents/:id",
    { schema: { params: objectBody({ id: { type: "string", pattern: knowledgeIdPattern } }, ["id"]) } },
    async (request) => service.knowledge.read(request.params.id),
  );
  app.post<{ Body: { id: string; text: string } }>(
    "/knowledge/documents",
    {
      schema: {
        body: objectBody(
          { id: { type: "string", pattern: knowledgeIdPattern }, text: { type: "string", maxLength: 1_000_000 } },
          ["id", "text"],
        ),
      },
    },
    async (request, reply) => reply.code(201).send(service.knowledge.create(request.body.id, request.body.text)),
  );
  app.post<{ Params: { id: string }; Body: { expectedHash: string; text: string } }>(
    "/knowledge/documents/:id",
    {
      schema: {
        params: objectBody({ id: { type: "string", pattern: knowledgeIdPattern } }, ["id"]),
        body: objectBody(
          {
            expectedHash: { type: "string", pattern: "^[a-f0-9]{64}$" },
            text: { type: "string", maxLength: 1_000_000 },
          },
          ["expectedHash", "text"],
        ),
      },
    },
    async (request) => service.knowledge.save(request.params.id, request.body.expectedHash, request.body.text),
  );
  app.post<{ Body: { id?: string; engine?: string; name?: string } }>(
    "/agents",
    {
      schema: {
        body: objectBody(
          {
            id,
            name: { type: "string", minLength: 1, maxLength: 100 },
            engine: { type: "string", enum: ["codex", "claude"] },
          },
          [],
        ),
      },
    },
    async (request, reply) => {
      return reply.code(201).send(
        service.createAgent({
          id: request.body.id ?? randomUUID(),
          engine: request.body.engine ?? "codex",
          ...(request.body.name ? { name: request.body.name } : {}),
        }),
      );
    },
  );
  app.get<{ Params: { id: string } }>("/agents/:id/documents", async (request) =>
    service.agentDocuments(request.params.id),
  );
  app.post<{ Params: { id: string; field: "prompt" | "memory" }; Body: { expectedHash: string; text: string } }>(
    "/agents/:id/documents/:field",
    {
      preValidation: async (request) => {
        if (
          request.body &&
          typeof request.body === "object" &&
          Object.keys(request.body).some((key) => !["expectedHash", "text"].includes(key))
        )
          throw new RuntimeServiceError("Agent文档请求包含不支持的字段。", 400);
      },
      schema: {
        params: objectBody({ id, field: { type: "string", enum: ["prompt", "memory"] } }, ["id", "field"]),
        body: objectBody(
          {
            expectedHash: { type: "string", pattern: "^[a-f0-9]{64}$" },
            text: { type: "string", maxLength: 1_000_000 },
          },
          ["expectedHash", "text"],
        ),
      },
    },
    async (request) =>
      service.saveAgentDocument(request.params.id, request.params.field, request.body.expectedHash, request.body.text),
  );
  app.post<{ Body: { id?: string; agentId: string; cwd?: string; projectId?: string; title?: string } }>(
    "/conversations",
    {
      preValidation: async (request) => {
        if (
          request.body &&
          Object.keys(request.body).some((key) => !["id", "agentId", "cwd", "projectId", "title"].includes(key))
        )
          throw new RuntimeServiceError("会话请求包含不支持的字段。", 400);
      },
      schema: {
        body: objectBody(
          {
            id,
            agentId: id,
            projectId: id,
            cwd: { type: "string", minLength: 1, maxLength: 4096 },
            title: { type: "string", minLength: 1, maxLength: 100 },
          },
          ["agentId"],
        ),
      },
    },
    async (request, reply) => {
      const project = request.body.projectId ? service.projects.read(request.body.projectId) : undefined;
      const cwd = request.body.cwd ?? project?.cwd;
      if (!cwd || !isAbsolute(cwd)) throw new RuntimeServiceError("Working directory must be absolute", 400);
      const directory = await stat(cwd).catch(() => undefined);
      if (!directory?.isDirectory()) throw new RuntimeServiceError("Working directory does not exist", 400);
      if (project && request.body.cwd === undefined && service.projects.read(project.id).revision !== project.revision)
        throw new RuntimeServiceError("项目默认目录已变化，请重新读取项目后创建会话。", 409);
      return reply
        .code(201)
        .send(service.createConversation({ ...request.body, cwd, id: request.body.id ?? randomUUID() }));
    },
  );
  app.post<{ Params: { id: string }; Body: { cwd: string } }>(
    "/conversations/:id/directory",
    { schema: { body: objectBody({ cwd: { type: "string", minLength: 1, maxLength: 4096 } }, ["cwd"]) } },
    async (request) => {
      if (!isAbsolute(request.body.cwd)) throw new RuntimeServiceError("Working directory must be absolute", 400);
      const directory = await stat(request.body.cwd).catch(() => undefined);
      if (!directory?.isDirectory()) throw new RuntimeServiceError("Working directory does not exist", 400);
      return service.changeDirectory(request.params.id, request.body.cwd);
    },
  );
  app.post<{ Body: { id?: string; conversationId: string; input: string } }>(
    "/executions",
    { schema: { body: objectBody({ id, conversationId: id, input: text }, ["conversationId", "input"]) } },
    async (request, reply) => {
      return reply.code(202).send(service.submit({ ...request.body, id: request.body.id ?? randomUUID() }));
    },
  );
  app.post<{
    Body: {
      id: string;
      conversationId: string;
      executionId: string;
      attempt: number;
      nativeTurnId: string;
      input: string;
    };
  }>(
    "/steering",
    {
      schema: {
        body: objectBody(
          {
            id,
            conversationId: id,
            executionId: id,
            attempt: { type: "integer", minimum: 1, maximum: 4 },
            nativeTurnId: { type: "string", minLength: 1, maxLength: 200 },
            input: text,
          },
          ["id", "conversationId", "executionId", "attempt", "nativeTurnId", "input"],
        ),
      },
    },
    async (request) => service.steer(request.body),
  );
  app.get<{ Params: { id: string } }>("/executions/:id", async (request, reply) => {
    const execution = service.store.execution(request.params.id);
    return execution ?? reply.code(404).send({ message: "Execution does not exist" });
  });
  app.post<{ Params: { id: string } }>("/executions/:id/reconcile", async (request) =>
    service.reconcile(request.params.id),
  );
  app.post<{ Params: { id: string } }>("/executions/:id/cancel", async (request) => service.cancel(request.params.id));
  app.post<{
    Body: {
      executionId: string;
      requestId: string | number;
      attempt: number;
      nativeTurnId: string;
      decision?: "accept" | "decline" | "cancel";
      answers?: Record<string, string[]>;
    };
  }>(
    "/requests/respond",
    {
      schema: {
        body: objectBody(
          {
            executionId: id,
            requestId: { type: ["string", "integer"], maxLength: 200 },
            attempt: { type: "integer", minimum: 1, maximum: 4 },
            nativeTurnId: { type: "string", minLength: 1, maxLength: 200 },
            decision: { type: "string", enum: ["accept", "decline", "cancel"] },
            answers: {
              type: "object",
              additionalProperties: { type: "array", items: { type: "string", maxLength: 10000 }, maxItems: 100 },
              maxProperties: 100,
            },
          },
          ["executionId", "requestId", "attempt", "nativeTurnId"],
        ),
      },
    },
    async (request) => {
      if (!!request.body.decision === !!request.body.answers)
        throw new RuntimeServiceError("Supply exactly one of decision or answers", 400);
      await service.respond(request.body.executionId, request.body.requestId, request.body);
      return { submitted: true };
    },
  );
  const eventQuery = {
    type: "object",
    additionalProperties: false,
    properties: {
      after: { type: "integer", minimum: 0, default: 0 },
      limit: { type: "integer", minimum: 1, maximum: 500, default: 200 },
    },
  };
  app.get<{ Querystring: { after: number; limit: number } }>(
    "/events",
    { schema: { querystring: eventQuery } },
    async (request) => ({ events: service.runtimeEvents(request.query.after, request.query.limit) }),
  );
  app.get<{ Querystring: { after: number; limit: number } }>(
    "/events/stream",
    { schema: { querystring: eventQuery } },
    async (request, reply) => {
      reply.hijack();
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      let unsubscribe = () => {};
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      let closed = false;
      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        streams.delete(cleanup);
        reply.raw.end();
      };
      const send = (event: RuntimeEventEnvelope) => {
        if (reply.raw.writableLength > 1_000_000) {
          cleanup();
          return;
        }
        reply.raw.write(`id: ${event.sequence}\ndata: ${JSON.stringify(event)}\n\n`);
      };
      let cursor = request.query.after;
      while (!reply.raw.writableEnded) {
        const batch = service.runtimeEvents(cursor, 200);
        for (const event of batch) {
          send(event);
          cursor = event.sequence;
        }
        if (batch.length < 200) break;
      }
      if (!reply.raw.writableEnded) unsubscribe = service.subscribe(send);
      if (!reply.raw.writableEnded) {
        streams.add(cleanup);
        reply.raw.once("close", cleanup);
        // Keep long-lived HTTP clients from treating an idle body as a dead stream.
        // Comments have no durable event identity and must not advance the replay cursor.
        heartbeat = setInterval(() => {
          if (closed || reply.raw.writableEnded) return;
          if (reply.raw.writableLength > 1_000_000) cleanup();
          else reply.raw.write(": keepalive\n\n");
        }, 15_000);
        heartbeat.unref();
        reply.raw.flushHeaders();
      }
    },
  );
  app.addHook("preClose", async () => {
    for (const close of streams) close();
  });
  return api;
}

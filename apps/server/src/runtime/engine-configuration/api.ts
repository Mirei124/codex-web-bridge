import { listEngineSources, selectEngineSource, sourceKind } from "./sources.js";
import type { FastifyInstance } from "fastify";
import type { RuntimeService } from "../service.js";
import { EngineConfigurationError } from "./types.js";
import type { CodexConfiguration, ClaudeConfiguration } from "./types.js";
import { validEngineConfigurationEditScope, type EngineConfigurationEditScope } from "@cwb/runtime-core";
import { editEngineConfiguration, engineConfigurationsWithBindings } from "./scope.js";
const uuid = { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" };
const object = (properties: object, required: string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const text = { type: "string", minLength: 1, maxLength: 200 };
const fields = {
  name: text,
  model: text,
  baseUrl: { type: "string", minLength: 1, maxLength: 2000 },
  reasoningEffort: { type: "string", enum: ["none", "minimal", "low", "medium", "high", "xhigh"] },
  authentication: object(
    { kind: { type: "string", enum: ["api-key", "none"] }, key: { type: "string", minLength: 1, maxLength: 16384 } },
    ["kind"],
  ),
};
type Input = Omit<CodexConfiguration | ClaudeConfiguration, "revision" | "engine">;
export function registerEngineConfigurationApi(app: FastifyInstance, service: RuntimeService): void {
  app.addHook("preValidation", async (request) => {
    const path = request.url.split("?")[0]!;
    if (!path.startsWith("/engine-configurations") && !/^\/agents\/[^/]+\/engine-configuration$/.test(path)) return;
    if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) return;
    const body = request.body as Record<string, unknown>;
    const allowed = path.endsWith("/auth-import-preview")
      ? ["authPath", "expectedRevision"]
      : path.endsWith("/auth-import-confirm")
        ? ["previewId"]
        : path.endsWith("/import-preview")
          ? ["configPath", "authPath"]
          : path.endsWith("/import-confirm")
            ? ["previewId"]
            : path.startsWith("/agents/")
              ? ["configurationId"]
              : /^\/engine-configurations\/(codex|claude)$/.test(path)
                ? ["id", ...Object.keys(fields)]
                : ["expectedRevision", "scope", ...Object.keys(fields)];
    if (
      path.startsWith("/engine-configurations/claude") &&
      (Object.hasOwn(body, "reasoningEffort") || Object.hasOwn(body, "authPath"))
    )
      throw new EngineConfigurationError("Claude 首阶段不支持该配置字段。", 400);
    if (Object.keys(body).some((key) => !allowed.includes(key)))
      throw new EngineConfigurationError("配置请求包含不支持的字段，未忽略或应用。", 400);
    if (Object.hasOwn(body, "scope") && !validEngineConfigurationEditScope(body.scope))
      throw new EngineConfigurationError("配置修改范围无效。", 400);
    if (
      body.authentication &&
      typeof body.authentication === "object" &&
      Object.keys(body.authentication).some((key) => !["kind", "key"].includes(key))
    )
      throw new EngineConfigurationError("认证请求包含不支持的字段。", 400);
  });
  app.get<{ Querystring: { kind: unknown; path?: string; cursor?: string } }>(
    "/engine-import-sources",
    {
      preValidation: async (request) => {
        if (
          Object.keys(request.query).some((k) => !["kind", "path", "cursor"].includes(k)) ||
          request.headers["transfer-encoding"] !== undefined ||
          (request.headers["content-length"] !== undefined && request.headers["content-length"] !== "0")
        )
          throw new EngineConfigurationError("来源查询包含不支持字段。", 400);
      },
    },
    async (request) => {
      const q = request.query;
      if (
        (q.path !== undefined && typeof q.path !== "string") ||
        (q.cursor !== undefined && (typeof q.cursor !== "string" || q.cursor.length > 8192))
      )
        throw new EngineConfigurationError("来源查询无效。", 400);
      return listEngineSources(sourceKind(q.kind), q.path, q.cursor);
    },
  );
  app.post<{ Body: unknown }>("/engine-import-sources/select", async (request) => {
    const v = request.body;
    if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).some((k) => !["kind", "path"].includes(k)))
      throw new EngineConfigurationError("来源选择包含不支持字段。", 400);
    const x = v as Record<string, unknown>;
    return selectEngineSource(sourceKind(x.kind), x.path);
  });
  for (const auth of [false, true])
    app.get<{
      Params: { engine?: "codex" | "claude"; id?: string; previewId: string };
      Querystring: Record<string, unknown>;
    }>(
      auth
        ? "/engine-configurations/codex/:id/auth-import-receipts/:previewId"
        : "/engine-configurations/:engine/import-receipts/:previewId",
      {
        preValidation: async (request) => {
          if (Object.keys(request.query).length) throw new EngineConfigurationError("回执查询包含不支持的字段。", 400);
        },
        schema: {
          params: object(
            auth
              ? { id: uuid, previewId: uuid }
              : { engine: { type: "string", enum: ["codex", "claude"] }, previewId: uuid },
            auth ? ["id", "previewId"] : ["engine", "previewId"],
          ),
        },
      },
      async (request) =>
        service.engineConfigurations.store.importReceipt(
          request.params.previewId,
          auth ? "codex" : request.params.engine!,
          auth ? request.params.id : undefined,
        ),
    );
  app.post<{ Params: { id: string }; Body: { authPath: string; expectedRevision: number } }>(
    "/engine-configurations/codex/:id/auth-import-preview",
    {
      schema: {
        params: object({ id: uuid }, ["id"]),
        body: object(
          {
            authPath: { type: "string", minLength: 1, maxLength: 4096 },
            expectedRevision: { type: "integer", minimum: 1 },
          },
          ["authPath", "expectedRevision"],
        ),
      },
    },
    async (request) =>
      service.engineConfigurations.previewChatgptAuth(
        request.params.id,
        request.body.expectedRevision,
        request.body.authPath,
      ),
  );
  app.post<{ Params: { id: string }; Body: { previewId: string } }>(
    "/engine-configurations/codex/:id/auth-import-confirm",
    { schema: { params: object({ id: uuid }, ["id"]), body: object({ previewId: uuid }, ["previewId"]) } },
    async (request) =>
      service.mutateEngineConfiguration(() =>
        service.engineConfigurations.confirmChatgptAuth(request.params.id, request.body.previewId),
      ),
  );
  app.get<{ Querystring: { engine?: "codex" | "claude" } }>(
    "/engine-configurations",
    { schema: { querystring: object({ engine: { type: "string", enum: ["codex", "claude"] } }, []) } },
    async (request) =>
      engineConfigurationsWithBindings(service).filter(
        (value) => !request.query.engine || value.engine === request.query.engine,
      ),
  );
  for (const engine of ["codex", "claude"] as const) {
    const { reasoningEffort, ...commonFields } = fields;
    const properties =
      engine === "codex"
        ? fields
        : {
            ...commonFields,
            authentication: object(
              {
                kind: { type: "string", enum: ["api-key", "bearer"] },
                key: { type: "string", minLength: 1, maxLength: 16384 },
              },
              ["kind", "key"],
            ),
          };
    const prefix = `/engine-configurations/${engine}`;
    app.post<{ Body: { configPath: string; authPath?: string } }>(
      `${prefix}/import-preview`,
      {
        schema: {
          body: object(
            {
              configPath: { type: "string", minLength: 1, maxLength: 4096 },
              ...(engine === "codex" ? { authPath: { type: "string", minLength: 1, maxLength: 4096 } } : {}),
            },
            ["configPath"],
          ),
        },
      },
      async (request) => service.engineConfigurations.previewNativeImport(request.body, engine),
    );
    app.post<{ Body: { previewId: string } }>(
      `${prefix}/import-confirm`,
      { schema: { body: object({ previewId: uuid }, ["previewId"]) } },
      async (request) =>
        service.mutateEngineConfiguration(() =>
          service.engineConfigurations.confirmNativeImport(request.body.previewId, engine),
        ),
    );
    app.post<{ Body: Input }>(
      prefix,
      { schema: { body: object({ id: uuid, ...properties }, ["id", "name", "model", "baseUrl", "authentication"]) } },
      async (request, reply) =>
        reply
          .code(201)
          .send(service.mutateEngineConfiguration(() => service.engineConfigurations.create(request.body, engine))),
    );
    app.post<{
      Params: { id: string };
      Body: Omit<Input, "id" | "authentication" | "baseUrl"> & {
        baseUrl?: string;
        expectedRevision: number;
        authentication?: Input["authentication"];
        scope?: EngineConfigurationEditScope;
      };
    }>(
      `${prefix}/:id`,
      {
        schema: {
          params: object({ id: uuid }, ["id"]),
          body: object(
            { ...properties, scope: { type: "object" }, expectedRevision: { type: "integer", minimum: 1 } },
            ["expectedRevision", "name", "model"],
          ),
        },
      },
      async (request) => editEngineConfiguration(service, request.params.id, request.body, engine),
    );
    app.delete<{ Params: { id: string } }>(
      `${prefix}/:id`,
      { schema: { params: object({ id: uuid }, ["id"]) } },
      async (request) => {
        if (service.engineConfigurations.store.engine(request.params.id) !== engine)
          throw new EngineConfigurationError("配置不存在或引擎不匹配。", 404);
        service.mutateEngineConfiguration(() => service.engineConfigurations.remove(request.params.id));
        return { deleted: true };
      },
    );
  }
  const agentParams = object({ id: { type: "string", pattern: "^[A-Za-z0-9_-]{1,100}$" } }, ["id"]);
  app.get<{ Params: { id: string } }>(
    "/agents/:id/engine-configuration",
    { schema: { params: agentParams } },
    async (request) => service.getAgentConfiguration(request.params.id),
  );
  app.post<{ Params: { id: string }; Body: { configurationId: string | null } }>(
    "/agents/:id/engine-configuration",
    {
      schema: {
        params: agentParams,
        body: object({ configurationId: { anyOf: [uuid, { type: "null" }] } }, ["configurationId"]),
      },
    },
    async (request) => service.setAgentConfiguration(request.params.id, request.body.configurationId),
  );
}

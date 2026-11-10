import type { FastifyInstance } from "fastify";
import type { RuntimeService } from "../service.js";
import { EngineConfigurationError } from "./types.js";
import type { CodexConfiguration } from "./types.js";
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
type Input = Omit<CodexConfiguration, "revision" | "engine">;
export function registerEngineConfigurationApi(app: FastifyInstance, service: RuntimeService): void {
  app.addHook("preValidation", async (request) => {
    const path = request.url.split("?")[0]!;
    if (!path.startsWith("/engine-configurations") && !/^\/agents\/[^/]+\/engine-configuration$/.test(path)) return;
    if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) return;
    const body = request.body as Record<string, unknown>;
    const allowed = path.endsWith("/import-preview")
      ? ["configPath", "authPath"]
      : path.endsWith("/import-confirm")
        ? ["previewId"]
        : path.startsWith("/agents/")
          ? ["configurationId"]
          : path === "/engine-configurations/codex"
            ? ["id", ...Object.keys(fields)]
            : ["expectedRevision", ...Object.keys(fields)];
    if (Object.keys(body).some((key) => !allowed.includes(key)))
      throw new EngineConfigurationError("配置请求包含不支持的字段，未忽略或应用。", 400);
    if (
      body.authentication &&
      typeof body.authentication === "object" &&
      Object.keys(body.authentication).some((key) => !["kind", "key"].includes(key))
    )
      throw new EngineConfigurationError("认证请求包含不支持的字段。", 400);
  });
  app.get("/engine-configurations", async () => service.engineConfigurations.list());
  app.post<{ Body: { configPath: string; authPath?: string } }>(
    "/engine-configurations/codex/import-preview",
    {
      schema: {
        body: object(
          {
            configPath: { type: "string", minLength: 1, maxLength: 4096 },
            authPath: { type: "string", minLength: 1, maxLength: 4096 },
          },
          ["configPath"],
        ),
      },
    },
    async (request) => service.engineConfigurations.previewNativeImport(request.body),
  );
  app.post<{ Body: { previewId: string } }>(
    "/engine-configurations/codex/import-confirm",
    { schema: { body: object({ previewId: uuid }, ["previewId"]) } },
    async (request) =>
      service.mutateEngineConfiguration(() => service.engineConfigurations.confirmNativeImport(request.body.previewId)),
  );
  app.post<{ Body: Input }>(
    "/engine-configurations/codex",
    { schema: { body: object({ id: uuid, ...fields }, ["id", "name", "model", "baseUrl", "authentication"]) } },
    async (request, reply) =>
      reply.code(201).send(service.mutateEngineConfiguration(() => service.engineConfigurations.create(request.body))),
  );
  app.post<{
    Params: { id: string };
    Body: Omit<Input, "id" | "authentication" | "baseUrl"> & {
      baseUrl?: string;
      expectedRevision: number;
      authentication?: Input["authentication"];
    };
  }>(
    "/engine-configurations/codex/:id",
    {
      schema: {
        params: object({ id: uuid }, ["id"]),
        body: object({ ...fields, expectedRevision: { type: "integer", minimum: 1 } }, [
          "expectedRevision",
          "name",
          "model",
          "baseUrl",
        ]),
      },
    },
    async (request) =>
      service.mutateEngineConfiguration(() => service.engineConfigurations.update(request.params.id, request.body)),
  );
  app.delete<{ Params: { id: string } }>(
    "/engine-configurations/codex/:id",
    { schema: { params: object({ id: uuid }, ["id"]) } },
    async (request) => {
      service.mutateEngineConfiguration(() => service.engineConfigurations.remove(request.params.id));
      return { deleted: true };
    },
  );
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

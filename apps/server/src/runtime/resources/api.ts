import type { FastifyInstance } from "fastify";
import type { RuntimeService } from "../service.js";
import { ResourceError } from "./mcp-definition.js";
const object = (properties: object, required: string[]) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
const id = { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" };
const map = (nullable = false) => ({
  type: "object",
  maxProperties: 100,
  additionalProperties: nullable
    ? { type: ["string", "null"], maxLength: 16384 }
    : { type: "string", maxLength: 16384 },
});
const fields = {
  description: { type: "string", maxLength: 1024 },
  name: { type: "string", minLength: 1, maxLength: 200 },
  command: { type: "string", maxLength: 4096 },
  args: { type: "array", maxItems: 100, items: { type: "string", maxLength: 16384 } },
  env: map(),
  url: { type: "string", maxLength: 8192 },
  headers: map(),
};
export function registerResourceApi(app: FastifyInstance, service: RuntimeService): void {
  // Fastify's default removeAdditional must never silently discard unsupported native settings.
  app.addHook("preValidation", async (request) => {
    const path = request.url.split("?")[0]!;
    if (path.startsWith("/resources/mcp-imports")) return;
    if (!path.startsWith("/resources/") && !/^\/agents\/[^/]+\/resources$/.test(path)) return;
    if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) return;
    const allowed = path.startsWith("/resources/skills")
      ? path.endsWith("/edit")
        ? ["expectedRevision", "name", "sourceRoot"]
        : path.endsWith("/remove")
          ? ["agentIds"]
          : ["id", "name", "sourceRoot"]
      : path.startsWith("/agents/")
        ? ["expectedRevision", "resourceIds"]
        : path.endsWith("/edit")
          ? ["expectedRevision", ...Object.keys(fields)]
          : path.endsWith("/remove")
            ? ["agentIds"]
            : path.endsWith("/test")
              ? ["expectedRevision"]
              : ["id", "transport", ...Object.keys(fields)];
    if (Object.keys(request.body).some((key) => !allowed.includes(key)))
      throw new ResourceError("资源请求包含当前不支持的字段，未忽略或应用。");
    for (const key of ["env", "headers"]) {
      const values = (request.body as Record<string, unknown>)[key];
      if (
        values &&
        typeof values === "object" &&
        !Array.isArray(values) &&
        Object.values(values).some((value) => typeof value !== "string" && !(path.endsWith("/edit") && value === null))
      )
        throw new ResourceError("私密字段值必须是文本；更新时可用 null 删除单项。");
    }
  });
  app.get("/resources/mcp", async () => service.resources.store.list());
  const noQueryOrBody = async (request: { query: unknown; headers: Record<string, unknown> }) => {
    if (
      Object.keys(request.query as object).length ||
      request.headers["transfer-encoding"] ||
      Number(request.headers["content-length"] ?? 0) !== 0
    )
      throw new ResourceError("MCP 导入核对不接受正文或额外查询参数。");
  };
  app.get("/resources/mcp-imports", { preValidation: noQueryOrBody }, async () => service.resources.nativeMcpRecords());
  app.post(
    "/resources/mcp-imports/preview",
    {
      preValidation: async (request) => {
        if (
          Object.keys(request.query as object).length ||
          !request.body ||
          typeof request.body !== "object" ||
          Array.isArray(request.body) ||
          Object.keys(request.body).some((key) => !["source", "path", "json"].includes(key))
        )
          throw new ResourceError("MCP 来源预览请求无效。");
      },
      schema: {
        body: object(
          {
            source: { type: "string", enum: ["codex", "claude", "json"] },
            json: { type: "string", minLength: 1, maxLength: 131072 },
            path: { type: "string", minLength: 1, maxLength: 4096 },
          },
          ["source"],
        ),
      },
    },
    async (request) => service.resources.previewNativeMcp(request.body),
  );
  app.post<{ Params: { id: string } }>(
    "/resources/mcp-imports/:id/confirm",
    { preValidation: noQueryOrBody, schema: { params: object({ id }, ["id"]) } },
    async (request) => service.resources.confirmNativeMcp(request.params.id),
  );
  app.get<{ Params: { id: string } }>(
    "/resources/mcp-imports/:id",
    { preValidation: noQueryOrBody, schema: { params: object({ id }, ["id"]) } },
    async (request) => service.resources.nativeMcpReceipt(request.params.id),
  );
  app.get(
    "/resources/native-discovery",
    {
      preValidation: async (request) => {
        if (
          Object.keys(request.query as object).length ||
          request.headers["transfer-encoding"] ||
          Number(request.headers["content-length"] ?? 0) !== 0
        )
          throw new ResourceError("资源发现查询不接受正文或额外参数。");
      },
    },
    async () => service.resources.nativeDiscovery(),
  );
  app.post<{ Params: { id: string } }>(
    "/resources/native-discovery/skills/:id/restore",
    { preValidation: noQueryOrBody, schema: { params: object({ id }, ["id"]) } },
    async (request) => service.resources.restoreDiscoveredSkill(request.params.id),
  );
  const skillFields = { name: fields.name, sourceRoot: { type: "string", minLength: 1, maxLength: 8192 } };
  app.get("/resources/skills", async () => service.resources.listSkills());
  app.post<{ Body: Record<string, unknown> }>(
    "/resources/skills",
    { schema: { body: object({ id, ...skillFields }, ["id", "name", "sourceRoot"]) } },
    async (request) => service.resources.createSkill(request.body),
  );
  app.get<{ Params: { id: string } }>(
    "/resources/skills/:id/source",
    { schema: { params: object({ id }, ["id"]) } },
    async (request) => service.resources.inspectSkill(request.params.id),
  );
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    "/resources/skills/:id/edit",
    {
      schema: {
        params: object({ id }, ["id"]),
        body: object({ ...skillFields, expectedRevision: { type: "integer", minimum: 1 } }, [
          "expectedRevision",
          "name",
        ]),
      },
    },
    async (request) => service.resources.editSkill(request.params.id, request.body),
  );
  app.post<{ Params: { id: string }; Body: { agentIds: string[] } }>(
    "/resources/skills/:id/remove",
    {
      schema: {
        params: object({ id }, ["id"]),
        body: object(
          {
            agentIds: {
              type: "array",
              uniqueItems: true,
              maxItems: 10000,
              items: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,100}$" },
            },
          },
          ["agentIds"],
        ),
      },
    },
    async (request) => {
      service.resources.removeSkill(request.params.id, request.body.agentIds);
      return { deleted: true };
    },
  );
  app.delete<{ Params: { id: string } }>(
    "/resources/skills/:id",
    { schema: { params: object({ id }, ["id"]) } },
    async (request) => {
      service.resources.removeSkill(request.params.id);
      return { deleted: true };
    },
  );
  app.post<{ Body: Record<string, unknown> }>(
    "/resources/mcp",
    {
      schema: {
        body: object({ id, transport: { type: "string", enum: ["stdio", "http"] }, ...fields }, [
          "id",
          "name",
          "transport",
        ]),
      },
    },
    async (request) => service.resources.create(request.body),
  );
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    "/resources/mcp/:id/edit",
    {
      schema: {
        params: object({ id }, ["id"]),
        body: object(
          { ...fields, env: map(true), headers: map(true), expectedRevision: { type: "integer", minimum: 1 } },
          ["expectedRevision", "name"],
        ),
      },
    },
    async (request) => service.resources.edit(request.params.id, request.body),
  );
  app.get<{ Params: { id: string } }>(
    "/resources/mcp/:id/details",
    { preValidation: noQueryOrBody, schema: { params: object({ id }, ["id"]) } },
    async (request) => service.resources.mcpDetails(request.params.id),
  );
  app.post<{ Params: { id: string }; Body: { expectedRevision: number } }>(
    "/resources/mcp/:id/test",
    {
      schema: {
        params: object({ id }, ["id"]),
        body: object({ expectedRevision: { type: "integer", minimum: 1 } }, ["expectedRevision"]),
      },
    },
    async ({ params, body }) => service.resources.testMcp(params.id, body.expectedRevision),
  );
  app.post<{ Params: { id: string }; Body: { agentIds: string[] } }>(
    "/resources/mcp/:id/remove",
    {
      schema: {
        params: object({ id }, ["id"]),
        body: object(
          {
            agentIds: {
              type: "array",
              uniqueItems: true,
              maxItems: 10000,
              items: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,100}$" },
            },
          },
          ["agentIds"],
        ),
      },
    },
    async ({ params, body }) => {
      service.resources.remove(params.id, body.agentIds);
      return { deleted: true };
    },
  );
  app.delete<{ Params: { id: string } }>(
    "/resources/mcp/:id",
    { schema: { params: object({ id }, ["id"]) } },
    async (request) => {
      service.resources.remove(request.params.id);
      return { deleted: true };
    },
  );
  const agent = { type: "string", pattern: "^[A-Za-z0-9_-]{1,100}$" };
  app.get<{ Params: { id: string } }>(
    "/agents/:id/resources",
    { schema: { params: object({ id: agent }, ["id"]) } },
    async (request) => service.resources.selection(request.params.id),
  );
  app.post<{ Params: { id: string }; Body: { expectedRevision: number; resourceIds: string[] } }>(
    "/agents/:id/resources",
    {
      schema: {
        params: object({ id: agent }, ["id"]),
        body: object(
          {
            expectedRevision: { type: "integer", minimum: 0 },
            resourceIds: { type: "array", maxItems: 100, uniqueItems: true, items: id },
          },
          ["expectedRevision", "resourceIds"],
        ),
      },
    },
    async (request) =>
      service.resources.select(request.params.id, request.body.expectedRevision, request.body.resourceIds),
  );
}

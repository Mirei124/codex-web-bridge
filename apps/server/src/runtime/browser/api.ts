import type { FastifyInstance } from "fastify";
import { RuntimeServiceError } from "../service-errors.js";
import type { BrowserService } from "./service.js";
const id = { type: "string", minLength: 1, maxLength: 100, pattern: "^[a-zA-Z0-9_-]+$" } as const;
const object = (properties: object, required: string[]) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
export function registerBrowserApi(app: FastifyInstance, service: BrowserService): void {
  app.addHook("preValidation", async (request) => {
    if (request.method !== "POST" || !request.url.startsWith("/browsers/")) return;
    const takeover = /^\/browsers\/agents\/[^/]+\/takeovers(?:\?|$)/.test(request.url);
    const body = request.body;
    const allowed = takeover ? ["id", "expectedRevision", "expectedLeaseId"] : [];
    if (
      body !== undefined &&
      (!body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        Object.keys(body).some((key) => !allowed.includes(key)))
    )
      throw new RuntimeServiceError("浏览器控制请求包含不支持的字段。", 400);
  });
  app.get("/browsers", async () => service.list());
  app.get<{ Params: { agentId: string } }>(
    "/browsers/agents/:agentId",
    { schema: { params: object({ agentId: id }, ["agentId"]) } },
    async (request) => service.snapshot(request.params.agentId),
  );
  app.get<{ Params: { id: string } }>(
    "/browsers/operations/:id",
    { schema: { params: object({ id }, ["id"]) } },
    async (request) => service.operation(request.params.id),
  );
  app.post<{ Params: { agentId: string }; Body: { id: string; expectedRevision: number; expectedLeaseId: string } }>(
    "/browsers/agents/:agentId/takeovers",
    {
      bodyLimit: 4096,
      schema: {
        params: object({ agentId: id }, ["agentId"]),
        body: object({ id, expectedRevision: { type: "integer", minimum: 1 }, expectedLeaseId: id }, [
          "id",
          "expectedRevision",
          "expectedLeaseId",
        ]),
      },
    },
    async (request) => service.takeOver(request.params.agentId, request.body),
  );
  app.post<{ Params: { agentId: string; id: string } }>(
    "/browsers/agents/:agentId/operations/:id/reconcile",
    {
      bodyLimit: 4096,
      schema: { params: object({ agentId: id, id }, ["agentId", "id"]) },
    },
    async (request) => service.reconcile(request.params.agentId, request.params.id),
  );
}

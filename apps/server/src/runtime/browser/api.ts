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
export function registerBrowserApi(
  app: FastifyInstance,
  service: BrowserService,
  authorized: (value: unknown) => boolean = () => false,
): void {
  const localControl = async (request: { headers: Record<string, unknown> }) => {
    if (!authorized(request.headers["x-cwb-local-browser-control"]))
      throw new RuntimeServiceError("浏览器人工操作仅允许可信同机 Electron 宿主。", 403);
  };
  const controlInput = async (request: { query: unknown; body: unknown; routeOptions: { url?: string } }) => {
    const route = request.routeOptions.url ?? "";
    const allowed = route.endsWith("/review-confirmations")
      ? ["requestId", "fingerprint"]
      : route.endsWith("/finish")
        ? ["requestId", "expectedRevision"]
        : route.endsWith("/takeovers")
          ? ["id", "expectedRevision", "expectedLeaseId", "cancelRequestId"]
          : [];
    if (
      Object.keys(request.query as object).length ||
      (request.body !== undefined &&
        (!request.body ||
          typeof request.body !== "object" ||
          Array.isArray(request.body) ||
          Object.keys(request.body).some((key) => !allowed.includes(key))))
    )
      throw new RuntimeServiceError("浏览器人工操作包含不支持的参数。", 400);
  };
  app.addHook("preValidation", async (request) => {
    if (
      request.method === "POST" &&
      request.url.split("?")[0] === "/executions" &&
      request.body &&
      typeof request.body === "object" &&
      Object.keys(request.body).some((key) => !["id", "conversationId", "input"].includes(key))
    )
      throw new RuntimeServiceError("普通执行不接受来源或其它内部元数据。", 400);
    if (request.method !== "POST" || !request.url.startsWith("/browsers/")) return;
    if (request.routeOptions.url === "/browsers/agents/:agentId/human-sessions/control") return;
    const takeover = /^\/browsers\/agents\/[^/]+\/takeovers(?:\?|$)/.test(request.url);
    const finish = /^\/browsers\/agents\/[^/]+\/takeovers\/[^/]+\/finish(?:\?|$)/.test(request.url);
    const review = /^\/browsers\/agents\/[^/]+\/review-confirmations(?:\?|$)/.test(request.url);
    const body = request.body;
    const allowed = review
      ? ["requestId", "fingerprint"]
      : finish
        ? ["requestId", "expectedRevision"]
        : takeover
          ? ["id", "expectedRevision", "expectedLeaseId", "cancelRequestId"]
          : [];
    if (
      body !== undefined &&
      (!body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        Object.keys(body).some((key) => !allowed.includes(key)))
    )
      throw new RuntimeServiceError("浏览器控制请求包含不支持的字段。", 400);
  });
  app.get<{ Params: { agentId: string } }>(
    "/browsers/agents/:agentId/review",
    { schema: { params: object({ agentId: id }, ["agentId"]) } },
    async (request) => {
      service.snapshot(request.params.agentId);
      return service.review(request.params.agentId);
    },
  );
  app.get<{ Params: { id: string } }>(
    "/browsers/review-confirmations/:id",
    { schema: { params: object({ id }, ["id"]) } },
    async (request) => service.reviewReceipt(request.params.id),
  );
  app.post<{ Params: { agentId: string }; Body: { requestId: string; fingerprint: string } }>(
    "/browsers/agents/:agentId/review-confirmations",
    {
      preValidation: controlInput,
      preHandler: localControl,
      bodyLimit: 4096,
      schema: {
        params: object({ agentId: id }, ["agentId"]),
        body: object({ requestId: id, fingerprint: { type: "string", pattern: "^[a-f0-9]{64}$" } }, [
          "requestId",
          "fingerprint",
        ]),
      },
    },
    async (request) => service.confirmReview(request.params.agentId, request.body),
  );
  app.post<{
    Params: { agentId: string };
    Body: {
      action: "open" | "close" | "inspect";
      sessionId: string;
      requestId?: string;
      expectedRevision?: number;
      handoff?: boolean;
    };
  }>(
    "/browsers/agents/:agentId/human-sessions/control",
    {
      preHandler: localControl,
      bodyLimit: 4096,
      preValidation: async (request) => {
        const body = request.body as Record<string, unknown> | undefined;
        const allowed =
          body?.action === "open"
            ? ["action", "sessionId", "expectedRevision"]
            : body?.action === "close"
              ? [
                  "action",
                  "sessionId",
                  "requestId",
                  "expectedRevision",
                  ...(body.handoff !== undefined ? ["handoff"] : []),
                ]
              : body?.action === "inspect"
                ? ["action", "sessionId"]
                : [];
        if (
          !body ||
          !allowed.length ||
          (body.handoff !== undefined && typeof body.handoff !== "boolean") ||
          Object.keys(request.query as object).length ||
          Object.keys(body).sort().join(",") !== allowed.sort().join(",")
        )
          throw new RuntimeServiceError("手动浏览请求包含不支持的字段。", 400);
      },
      schema: {
        params: object({ agentId: id }, ["agentId"]),
        body: object(
          {
            action: { enum: ["open", "close", "inspect"] },
            handoff: { type: "boolean" },
            sessionId: id,
            requestId: id,
            expectedRevision: { type: "integer", minimum: 0 },
          },
          ["action", "sessionId"],
        ),
      },
    },
    async (request) => {
      const { action, sessionId, requestId, expectedRevision, handoff } = request.body;
      if (action === "open")
        return service.openHumanSession(request.params.agentId, { sessionId, expectedRevision: expectedRevision! });
      if (action === "close")
        return service.closeHumanSession(request.params.agentId, {
          sessionId,
          requestId: requestId!,
          handoff,
          expectedRevision: expectedRevision!,
        });
      return service.inspectHumanSession(request.params.agentId, sessionId);
    },
  );
  app.get("/browsers", async () => service.list());
  app.get<{ Params: { id: string } }>(
    "/browsers/continuations/:id",
    { schema: { params: object({ id }, ["id"]) } },
    async (request) => service.continuation(request.params.id),
  );
  app.post<{ Params: { agentId: string; takeoverId: string }; Body: { requestId: string; expectedRevision: number } }>(
    "/browsers/agents/:agentId/takeovers/:takeoverId/finish",
    {
      preValidation: controlInput,
      preHandler: localControl,
      bodyLimit: 4096,
      schema: {
        params: object({ agentId: id, takeoverId: id }, ["agentId", "takeoverId"]),
        body: object({ requestId: id, expectedRevision: { type: "integer", minimum: 1 } }, [
          "requestId",
          "expectedRevision",
        ]),
      },
    },
    async (request) => service.completeTakeover(request.params.agentId, request.params.takeoverId, request.body),
  );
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
  app.post<{
    Params: { agentId: string };
    Body: { id: string; expectedRevision: number; expectedLeaseId: string; cancelRequestId?: string };
  }>(
    "/browsers/agents/:agentId/takeovers",
    {
      preValidation: controlInput,
      preHandler: localControl,
      bodyLimit: 4096,
      schema: {
        params: object({ agentId: id }, ["agentId"]),
        body: object(
          { id, expectedRevision: { type: "integer", minimum: 1 }, expectedLeaseId: id, cancelRequestId: id },
          ["id", "expectedRevision", "expectedLeaseId"],
        ),
      },
    },
    async (request) => service.takeOver(request.params.agentId, request.body),
  );
  app.post<{ Params: { agentId: string; id: string } }>(
    "/browsers/agents/:agentId/operations/:id/reconcile",
    {
      preValidation: controlInput,
      preHandler: localControl,
      bodyLimit: 4096,
      schema: { params: object({ agentId: id, id }, ["agentId", "id"]) },
    },
    async (request) => service.reconcile(request.params.agentId, request.params.id),
  );
}

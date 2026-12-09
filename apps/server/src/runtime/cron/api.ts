import { cronLocalTimePattern, type CronPlanCreate, type CronPlanEdit } from "@cwb/runtime-core";
import { RuntimeServiceError } from "../service-errors.js";
import type { FastifyInstance } from "fastify";
import type { RuntimeService } from "../service.js";
const id = { type: "string", minLength: 1, maxLength: 100, pattern: "^[a-zA-Z0-9_-]+$" } as const;
const schedule = {
  expression: { type: "string", minLength: 1, maxLength: 200 },
  localAt: { type: "string", pattern: cronLocalTimePattern },
};
const text = { type: "string", minLength: 1, maxLength: 1_000_000 } as const;
const objectBody = (properties: object, required: string[]) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
/** Cron HTTP registration; shared authentication and strict raw input gate stay at the API boundary. */
export function registerCronApi(app: FastifyInstance, service: RuntimeService) {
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
          ? ["id", "name", "expression", "localAt", "action"]
          : path.endsWith("/edit")
            ? ["expectedRevision", "name", "expression", "localAt", "input"]
            : path.endsWith("/enabled")
              ? ["enabled"]
              : path.endsWith("/run")
                ? ["requestId"]
                : path.endsWith("/cancel-pending")
                  ? ["runId"]
                  : [];
      const value = strict(request.body, keys);
      if (path === "/cron/plans" || path.endsWith("/edit")) {
        const { expression, localAt } = value;
        if (!(
          (typeof expression === "string" && localAt === undefined) ||
          (typeof localAt === "string" && expression === undefined)
        ))
          throw new RuntimeServiceError("请选择周期表达式或一次性日期时间", 400);
      }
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
  app.post<{
    Params: { id: string };
    Body: CronPlanEdit;
  }>(
    "/cron/plans/:id/edit",
    {
      schema: {
        params: objectBody({ id }, ["id"]),
        body: objectBody(
          {
            expectedRevision: { type: "integer", minimum: 1 },
            name: { type: "string", minLength: 1, maxLength: 200 },
            ...schedule,
            input: text,
          },
          ["expectedRevision", "name", "input"],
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
    Body: CronPlanCreate;
  }>(
    "/cron/plans",
    {
      schema: {
        body: objectBody(
          {
            id,
            name: { type: "string", minLength: 1, maxLength: 200 },
            ...schedule,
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
          ["id", "name", "action"],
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
}

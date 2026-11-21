import type { FastifyInstance } from "fastify";
import type { RuntimeService } from "../service.js";
const id = { type: "string", minLength: 1, maxLength: 100, pattern: "^[a-zA-Z0-9_-]+$" } as const;
const text = { type: "string", minLength: 1, maxLength: 1_000_000 } as const;
const objectBody = (properties: object, required: string[]) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
/** Cron HTTP registration; shared authentication and strict raw input gate stay at the API boundary. */
export function registerCronApi(app: FastifyInstance, service: RuntimeService) {
  app.get<{ Params: { id: string; requestId: string } }>(
    "/cron/plans/:id/manual-requests/:requestId",
    { schema: { params: objectBody({ id, requestId: id }, ["id", "requestId"]) } },
    async (request) => service.cron.manualReceipt(request.params.id, request.params.requestId),
  );
  app.get("/cron/snapshot", async () => service.cron.snapshot());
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
}

import type { FastifyInstance } from "fastify";
import {
  isGroupPublication,
  type GroupPublication,
  type GroupPathReference,
  type GroupHistoryResponse,
  type GroupWorkerBindingInput,
  type GroupWorkerDeliveryInput,
} from "@cwb/runtime-core";
import { isAbsolute } from "node:path";
import { stat } from "node:fs/promises";
import type { NativeGroupSteering } from "./interactions.js";
import type { GroupWorkerService } from "./worker.js";
import { RuntimeServiceError } from "../service-errors.js";
const id = { type: "string", minLength: 1, maxLength: 100, pattern: "^[a-zA-Z0-9_-]+$" } as const;
const object = (properties: object, required: string[]) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
export function registerGroupWorkerApi(app: FastifyInstance, service: GroupWorkerService, instanceId: string) {
  app.addHook("preValidation", async (request) => {
    const path = request.url.split("?")[0];
    if (!path.startsWith("/group-workers/")) return;
    if (request.headers["x-cwb-runtime-instance"] !== instanceId)
      throw new RuntimeServiceError("群执行接口要求当前服务实例。", 409);
    if (request.method === "POST" && path.endsWith("/attachment-sources")) {
      if (
        !request.body ||
        typeof request.body !== "object" ||
        Array.isArray(request.body) ||
        Object.keys(request.body).some((field) => !["sourceConversationId", "scopeId", "path", "kind"].includes(field))
      )
        throw new RuntimeServiceError("附件来源请求包含不支持的字段。", 400);
      return;
    }
    if (
      request.method === "POST" &&
      (path.endsWith("/result") || path.endsWith("/path-search") || path.endsWith("/path-reference"))
    )
      return;
    if (request.method === "POST" && path.endsWith("/freeze-cron")) {
      const body = request.body as { departed?: unknown } | undefined;
      if (!body || typeof body.departed !== "boolean" || Object.keys(body).length !== 1)
        throw new RuntimeServiceError("群计划冻结请求格式无效。", 400);
      return;
    }
    if (request.method === "POST" && path.endsWith("/steering")) {
      if (
        request.body &&
        typeof request.body === "object" &&
        Object.keys(request.body).some(
          (key) => !["id", "conversationId", "executionId", "attempt", "nativeTurnId", "input"].includes(key),
        )
      )
        throw new RuntimeServiceError("群插话请求包含不支持的字段。", 400);
      return;
    }
    if (request.method === "POST" && path.endsWith("/ack")) {
      if (request.body !== undefined && !isGroupPublication(request.body))
        throw new RuntimeServiceError("群发布结果格式无效。", 400);
      return;
    }
    if (request.method === "POST" && request.body && typeof request.body === "object") {
      const keys =
        path === "/group-workers/bindings"
          ? ["id", "coordinatorId", "groupId", "memberId", "agentId", "conversationId", "cwd"]
          : ["id", "dataId", "coordinatorId", "groupId", "memberId", "executionId", "input", "toolContext"];
      if (Object.keys(request.body).some((key) => !keys.includes(key)))
        throw new RuntimeServiceError("群执行请求包含不支持的字段。", 400);
    }
  });
  app.post<{ Body: GroupWorkerBindingInput }>(
    "/group-workers/bindings",
    {
      schema: {
        body: object(
          {
            id,
            coordinatorId: id,
            groupId: id,
            memberId: id,
            agentId: id,
            conversationId: id,
            cwd: { type: "string", maxLength: 4096, minLength: 1 },
          },
          ["id", "coordinatorId", "groupId", "memberId", "agentId", "conversationId", "cwd"],
        ),
      },
    },
    async (request, reply) => {
      if (!isAbsolute(request.body.cwd) || !(await stat(request.body.cwd).catch(() => undefined))?.isDirectory())
        throw new RuntimeServiceError("群会话目录必须是执行设备已有的绝对目录。", 400);
      return reply.code(201).send(service.create(request.body));
    },
  );
  const params = object({ bindingId: id }, ["bindingId"]),
    querystring = object({ coordinatorId: id }, ["coordinatorId"]);
  app.get<{ Params: { bindingId: string }; Querystring: { coordinatorId: string } }>(
    "/group-workers/bindings/:bindingId",
    { schema: { params, querystring } },
    async (request) => ({
      ...service.binding(request.params.bindingId, request.query.coordinatorId),
      supportsGroupMentionAll: true,
      supportsGroupAttachments: true,
    }),
  );
  app.post<{
    Params: { bindingId: string };
    Querystring: { coordinatorId: string };
    Body: Pick<GroupPathReference, "sourceConversationId" | "scopeId" | "path" | "kind">;
  }>(
    "/group-workers/bindings/:bindingId/attachment-sources",
    {
      schema: {
        params,
        querystring,
        body: object(
          {
            sourceConversationId: id,
            scopeId: { type: "string", pattern: "^[a-f0-9]{64}$" },
            path: { type: "string", minLength: 1, maxLength: 4096 },
            kind: { type: "string", enum: ["file", "directory"] },
          },
          ["scopeId", "path", "kind"],
        ),
      },
    },
    async ({ params, query, body }) => service.openAttachmentSource(params.bindingId, query.coordinatorId, body),
  );
  app.route<{
    Params: { bindingId: string; transferId: string };
    Querystring: { coordinatorId: string };
  }>({
    method: ["GET", "DELETE"],
    url: "/group-workers/bindings/:bindingId/attachment-sources/:transferId",
    schema: { params: object({ bindingId: id, transferId: id }, ["bindingId", "transferId"]), querystring },
    handler: async ({ params, query, method }) =>
      service.attachmentSource(params.bindingId, query.coordinatorId, params.transferId, method === "DELETE"),
  });
  app.post<{
    Params: { bindingId: string; transferId: string };
    Querystring: { coordinatorId: string };
    Body: unknown;
  }>(
    "/group-workers/bindings/:bindingId/attachment-fetches/:transferId/result",
    { schema: { params: object({ bindingId: id, transferId: id }, ["bindingId", "transferId"]), querystring } },
    async ({ params, query, body }) =>
      service.receiveAttachment(params.bindingId, query.coordinatorId, params.transferId, body),
  );
  app.post<{ Params: { bindingId: string }; Querystring: { coordinatorId: string }; Body: { query: string } }>(
    "/group-workers/bindings/:bindingId/path-search",
    { schema: { params, querystring, body: object({ query: { type: "string", maxLength: 256 } }, ["query"]) } },
    async ({ params, query, body }) => service.searchPaths(params.bindingId, query.coordinatorId, body.query),
  );
  app.post<{
    Params: { bindingId: string };
    Querystring: { coordinatorId: string };
    Body: Omit<GroupPathReference, "memberId" | "conversationId">;
  }>(
    "/group-workers/bindings/:bindingId/path-reference",
    {
      schema: {
        params,
        querystring,
        body: object(
          {
            sourceConversationId: id,
            scopeId: { type: "string", pattern: "^[a-f0-9]{64}$" },
            path: { type: "string", minLength: 1, maxLength: 4096 },
            kind: { type: "string", enum: ["file", "directory"] },
          },
          ["scopeId", "path", "kind"],
        ),
      },
    },
    async ({ params, query, body }) => service.validatePath(params.bindingId, query.coordinatorId, body),
  );
  app.post<{ Params: { bindingId: string }; Body: GroupWorkerDeliveryInput }>(
    "/group-workers/bindings/:bindingId/deliveries",
    {
      bodyLimit: 2_200_000,
      schema: {
        params,
        body: object(
          {
            id,
            dataId: id,
            coordinatorId: id,
            groupId: id,
            memberId: id,
            executionId: id,
            input: { type: "string", minLength: 1, maxLength: 1_000_000 },
            toolContext: { type: "object", additionalProperties: true },
          },
          ["id", "dataId", "coordinatorId", "groupId", "memberId", "executionId", "input"],
        ),
      },
    },
    async (request, reply) => reply.code(202).send(service.deliver(request.params.bindingId, request.body)),
  );
  app.get<{ Params: { bindingId: string; deliveryId: string }; Querystring: { coordinatorId: string } }>(
    "/group-workers/bindings/:bindingId/deliveries/:deliveryId",
    { schema: { params: object({ bindingId: id, deliveryId: id }, ["bindingId", "deliveryId"]), querystring } },
    async (request) =>
      service.delivery(request.params.bindingId, request.params.deliveryId, request.query.coordinatorId),
  );
  app.post<{
    Params: { bindingId: string; deliveryId: string };
    Querystring: { coordinatorId: string };
    Body: NativeGroupSteering;
  }>(
    "/group-workers/bindings/:bindingId/deliveries/:deliveryId/steering",
    {
      schema: {
        params: object({ bindingId: id, deliveryId: id }, ["bindingId", "deliveryId"]),
        querystring,
        body: object(
          {
            id,
            conversationId: id,
            executionId: id,
            attempt: { type: "integer", minimum: 1 },
            nativeTurnId: { type: "string", minLength: 1, maxLength: 200 },
            input: { type: "string", minLength: 1, maxLength: 16_000 },
          },
          ["id", "conversationId", "executionId", "attempt", "nativeTurnId", "input"],
        ),
      },
    },
    async ({ params, query, body }) => service.steer(params.bindingId, query.coordinatorId, params.deliveryId, body),
  );
  app.get<{
    Params: { bindingId: string; deliveryId: string; steeringId: string };
    Querystring: { coordinatorId: string };
  }>(
    "/group-workers/bindings/:bindingId/deliveries/:deliveryId/steering/:steeringId",
    {
      schema: {
        params: object({ bindingId: id, deliveryId: id, steeringId: id }, ["bindingId", "deliveryId", "steeringId"]),
        querystring,
      },
    },
    async ({ params, query }) =>
      service.steering(params.bindingId, query.coordinatorId, params.deliveryId, params.steeringId),
  );
  app.get<{ Params: { bindingId: string }; Querystring: { coordinatorId: string } }>(
    "/group-workers/bindings/:bindingId/outbox",
    { schema: { params, querystring } },
    async (request) => service.outbox(request.params.bindingId, request.query.coordinatorId),
  );
  app.post<{ Params: { bindingId: string }; Querystring: { coordinatorId: string }; Body: { departed: boolean } }>(
    "/group-workers/bindings/:bindingId/freeze-cron",
    { schema: { params, querystring, body: object({ departed: { type: "boolean" } }, ["departed"]) } },
    async (request) => service.freezeCron(request.params.bindingId, request.query.coordinatorId, request.body.departed),
  );
  app.post<{
    Params: { bindingId: string; historyId: string };
    Querystring: { coordinatorId: string };
    Body: GroupHistoryResponse;
  }>(
    "/group-workers/bindings/:bindingId/history/:historyId/result",
    {
      bodyLimit: 400_000,
      schema: {
        params: object({ bindingId: id, historyId: id }, ["bindingId", "historyId"]),
        querystring,
        body: {
          oneOf: [
            object({ unavailable: { const: true } }, ["unavailable"]),
            object(
              {
                page: object(
                  {
                    messages: {
                      type: "array",
                      maxItems: 8,
                      items: object(
                        {
                          id,
                          sequence: { type: "integer", minimum: 1 },
                          authorName: { type: "string", maxLength: 200 },
                          createdAt: { type: "string", maxLength: 100 },
                          text: { type: "string", maxLength: 4097 },
                          offset: { type: "integer", minimum: 0 },
                          partial: { type: "boolean" },
                          quoted: { type: "boolean" },
                          attachments: {
                            type: "array",
                            maxItems: 36,
                            items: object(
                              {
                                kind: { type: "string", enum: ["image", "file", "directory", "knowledge"] },
                                description: { type: "string", maxLength: 100 },
                                path: { type: "string", maxLength: 256 },
                                title: { type: "string", maxLength: 200 },
                                summary: { type: "string", maxLength: 240 },
                              },
                              ["kind"],
                            ),
                          },
                          quote: object(
                            {
                              messageId: id,
                              sequence: { type: "integer", minimum: 1 },
                              authorName: { type: "string", maxLength: 200 },
                              text: { type: "string", maxLength: 2000 },
                              truncated: { type: "boolean" },
                            },
                            ["messageId", "sequence", "authorName", "text"],
                          ),
                        },
                        ["id", "sequence", "authorName", "createdAt", "text", "offset"],
                      ),
                    },
                    next: object(
                      {
                        sequence: { type: "integer", minimum: 1 },
                        offset: { type: "integer", minimum: 0 },
                      },
                      ["sequence", "offset"],
                    ),
                  },
                  ["messages"],
                ),
              },
              ["page"],
            ),
          ],
        },
      },
    },
    async (request) =>
      service.resolveHistory(
        request.params.bindingId,
        request.query.coordinatorId,
        request.params.historyId,
        request.body,
      ),
  );
  app.post<{
    Params: { bindingId: string; outboxId: string };
    Querystring: { coordinatorId: string };
    Body: GroupPublication | undefined;
  }>(
    "/group-workers/bindings/:bindingId/outbox/:outboxId/ack",
    { schema: { params: object({ bindingId: id, outboxId: id }, ["bindingId", "outboxId"]), querystring } },
    async (request) =>
      service.acknowledge(request.params.bindingId, request.query.coordinatorId, request.params.outboxId, request.body),
  );
}

import {
  conversationMessageFields,
  validFirstConversationImages,
  validFirstConversationPathReferences,
  type FirstConversationPathSearch,
  validConversationImages,
  validKnowledgeReferences,
  type ConversationMessageInput,
} from "@cwb/runtime-core";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  isMarkConversationRead,
  validExecutionPreferences,
  validSaveExecutionPreferences,
  type SaveExecutionPreferences,
} from "@cwb/runtime-core";
import type { RuntimeService } from "./service.js";
import { searchFirstConversationPaths } from "./conversation-start-paths.js";
const id = { type: "string", minLength: 1, maxLength: 100, pattern: "^[a-zA-Z0-9_-]+$" } as const;
const text = { type: "string", minLength: 1, maxLength: 1_000_000 } as const;
const objectBody = (properties: object, required: string[]) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
export function registerConversationOptionsApi(app: FastifyInstance, service: RuntimeService) {
  app.get<{ Querystring: FirstConversationPathSearch }>("/conversation-start-paths", async (request, reply) => {
    if (
      request.headers["transfer-encoding"] ||
      (request.headers["content-length"] && request.headers["content-length"] !== "0")
    )
      return reply.code(400).send({ message: "Invalid first-message path search" });
    return searchFirstConversationPaths(service.instanceId, request.query);
  });
  app.post("/conversation-read", async (request, reply) => {
    if (Object.keys(request.query as object).length || !isMarkConversationRead(request.body))
      return reply.code(400).send({ message: "Invalid conversation reading position" });
    service.markConversationRead(request.body);
    return reply.send({ accepted: true });
  });
  app.post<{ Body: import("@cwb/runtime-core").ConversationStartInput }>(
    "/conversation-starts",
    {
      preValidation: async (request, reply) => {
        if (
          Object.keys(request.query as object).length ||
          !request.body ||
          typeof request.body !== "object" ||
          Array.isArray(request.body) ||
          (request.body.initialExecutionPreferences !== undefined &&
            !validExecutionPreferences(request.body.initialExecutionPreferences)) ||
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
                "images",
                "initialExecutionPreferences",
                "pathReferences",
              ].includes(key),
          ) ||
          (request.body.images !== undefined && !validFirstConversationImages(request.body.images)) ||
          (request.body.pathReferences !== undefined &&
            !validFirstConversationPathReferences(request.body.pathReferences))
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
            input: { ...text, minLength: 0 },
            images: { type: "array" },
            pathReferences: { type: "object" },
            initialExecutionPreferences: {
              type: "object",
              additionalProperties: false,
              required: ["model", "reasoningEffort"],
              properties: {
                model: { type: ["string", "null"] },
                reasoningEffort: { type: ["string", "null"] },
              },
            },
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

  app.get<{ Params: { id: string } }>(
    "/conversations/:id/execution-preferences",
    {
      preValidation: async (request, reply) => {
        if (
          Object.keys(request.query as object).length ||
          request.headers["transfer-encoding"] ||
          (request.headers["content-length"] && request.headers["content-length"] !== "0")
        )
          return reply.code(400).send({ message: "Settings read accepts no input" });
      },
    },
    async (request) => service.executionPreferences.read(request.params.id),
  );
  app.get<{ Params: { id: string } }>(
    "/conversation-execution-preferences/:id",
    {
      preValidation: async (request, reply) => {
        if (
          Object.keys(request.query as object).length ||
          request.headers["transfer-encoding"] ||
          (request.headers["content-length"] && request.headers["content-length"] !== "0")
        )
          return reply.code(400).send({ message: "Settings receipt accepts no input" });
      },
    },
    async (request) => service.executionPreferences.receipt(request.params.id),
  );
  app.post<{ Body: Omit<ConversationMessageInput, "id"> & { id?: string } }>(
    "/executions",
    {
      preValidation: async (request, reply) => {
        if (
          Object.keys(request.query as object).length ||
          !request.body ||
          typeof request.body !== "object" ||
          Array.isArray(request.body) ||
          Object.keys(request.body).some((key) => !conversationMessageFields.includes(key)) ||
          (request.body.images !== undefined && !validConversationImages(request.body.images)) ||
          (request.body.knowledgeReferences !== undefined &&
            !validKnowledgeReferences(request.body.knowledgeReferences))
        )
          return reply
            .code(400)
            .send({ message: "Message accepts only identity, text, and scoped image or knowledge references" });
      },
      schema: {
        body: objectBody(
          {
            id,
            conversationId: id,
            input: { ...text, minLength: 0 },
            images: { type: "array" },
            knowledgeReferences: { type: "array" },
          },
          ["conversationId", "input"],
        ),
      },
    },
    async (request, reply) => {
      return reply.code(202).send(service.submit({ ...request.body, id: request.body.id ?? randomUUID() }));
    },
  );
  app.post<{ Body: SaveExecutionPreferences }>(
    "/conversation-execution-preferences",
    {
      preValidation: async (request, reply) => {
        if (Object.keys(request.query as object).length || !validSaveExecutionPreferences(request.body))
          return reply.code(400).send({ message: "Invalid complete conversation settings" });
      },
    },
    async (request) => service.executionPreferences.save(request.body),
  );
}

import type { FastifyInstance } from "fastify";
import { knowledgePinFilterKeys, knowledgePathLimit, type KnowledgeListInput } from "@cwb/runtime-core";
import { KnowledgePathOccupied } from "../knowledge-files.js";
import type { RuntimeService } from "../service.js";

const objectBody = (properties: Record<string, unknown>, required: string[]) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});

export function registerKnowledgeApi(app: FastifyInstance, service: RuntimeService) {
  app.post("/knowledge/history", async (request, reply) => {
    try {
      return service.knowledge.historyCommand(request.body);
    } catch (error) {
      if (error instanceof KnowledgePathOccupied)
        return reply.code(409).send({ code: "KNOWLEDGE_PATH_OCCUPIED", message: error.message });
      throw error;
    }
  });
  app.get<{ Querystring: KnowledgeListInput }>(
    "/knowledge/documents",
    {
      schema: {
        querystring: objectBody(
          {
            query: { type: "string", maxLength: 200 },
            folder: { type: "string", maxLength: knowledgePathLimit },
            scope: { type: "string", enum: ["global", "project", "agent"] },
            pinProjects: { type: "string" },
            pinAgents: { type: "string" },
            pinGlobal: { type: "string", const: "yes" },
            scopeId: { type: "string", pattern: "^[A-Za-z0-9_-]{1,100}$" },
            conversationId: { type: "string", maxLength: 100 },
            offset: { type: "integer", minimum: 0 },
            limit: { type: "integer", minimum: 1, maximum: 100 },
          },
          [],
        ),
      },
    },
    async (request) =>
      service.knowledge.list(
        request.query.query ?? "",
        request.query.offset ?? 0,
        request.query.limit ?? 50,
        request.query.folder,
        request.query.conversationId,
        request.query.scope,
        request.query.scopeId,
        Object.fromEntries(
          knowledgePinFilterKeys.flatMap((key) =>
            request.query[key] !== undefined ? [[key, request.query[key]]] : [],
          ),
        ),
      ),
  );
  app.post("/knowledge/pins", async (request) => service.knowledge.pin(request.body));
  const knowledgeDocumentQuery = objectBody({ documentId: { type: "string", maxLength: knowledgePathLimit } }, [
    "documentId",
  ]);
  const knowledgeSaveBody = objectBody(
    {
      expectedHash: { type: "string", pattern: "^[a-f0-9]{64}$" },
      text: { type: "string", maxLength: 1_000_000 },
    },
    ["expectedHash", "text"],
  );
  app.get<{ Querystring: { documentId: string } }>(
    "/knowledge/document",
    { schema: { querystring: knowledgeDocumentQuery } },
    async (request) => service.knowledge.read(request.query.documentId),
  );
  app.post<{ Querystring: { documentId: string }; Body: { expectedHash: string; text: string } }>(
    "/knowledge/document",
    { schema: { querystring: knowledgeDocumentQuery, body: knowledgeSaveBody } },
    async (request) => service.knowledge.save(request.query.documentId, request.body.expectedHash, request.body.text),
  );
  app.get<{ Params: { id: string } }>(
    "/knowledge/documents/:id",
    { schema: { params: objectBody({ id: { type: "string", maxLength: knowledgePathLimit } }, ["id"]) } },
    async (request) => service.knowledge.read(request.params.id),
  );
  app.post<{ Body: { id: string; text: string } }>(
    "/knowledge/documents",
    {
      schema: {
        body: objectBody(
          { id: { type: "string", maxLength: knowledgePathLimit }, text: { type: "string", maxLength: 1_000_000 } },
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
        params: objectBody({ id: { type: "string", maxLength: knowledgePathLimit } }, ["id"]),
        body: knowledgeSaveBody,
      },
    },
    async (request) => service.knowledge.save(request.params.id, request.body.expectedHash, request.body.text),
  );
}

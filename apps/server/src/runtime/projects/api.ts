import type { FastifyInstance } from "fastify";
import type { CreateProjectInput, UpdateProjectInput } from "@cwb/runtime-core";
import type { ProjectService } from "./service.js";
import { RuntimeServiceError } from "../service-errors.js";
const id = { type: "string", pattern: "^[A-Za-z0-9_-]{1,100}$" };
const name = { type: "string", minLength: 1, maxLength: 100 };
const cwd = { type: "string", minLength: 1, maxLength: 4096 };
const object = (properties: object, required: string[]) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
const rejectExtraFields = (allowed: string[]) => async (request: { body: unknown }) => {
  if (
    request.body &&
    typeof request.body === "object" &&
    Object.keys(request.body).some((key) => !allowed.includes(key))
  )
    throw new RuntimeServiceError("项目请求包含不支持的字段。", 400);
};
export function registerProjectApi(app: FastifyInstance, service: ProjectService): void {
  app.get("/projects", async () => service.list());
  app.get<{ Params: { requestId: string } }>(
    "/projects/operations/:requestId",
    {
      schema: { params: object({ requestId: id }, ["requestId"]) },
    },
    async (request) => service.receipt(request.params.requestId),
  );
  app.get<{ Params: { id: string } }>(
    "/projects/:id",
    {
      schema: { params: object({ id }, ["id"]) },
    },
    async (request) => service.read(request.params.id),
  );
  app.post<{ Body: CreateProjectInput }>(
    "/projects",
    {
      preValidation: rejectExtraFields(["requestId", "id", "name", "cwd", "group", "defaultAgentId"]),
      schema: {
        body: object({ requestId: id, id, name, cwd, group: name, defaultAgentId: id }, [
          "requestId",
          "id",
          "name",
          "cwd",
        ]),
      },
    },
    async (request, reply) => reply.code(201).send(await service.create(request.body)),
  );
  app.post<{ Params: { id: string }; Body: UpdateProjectInput }>(
    "/projects/:id",
    {
      preValidation: rejectExtraFields([
        "requestId",
        "expectedRevision",
        "name",
        "cwd",
        "group",
        "archived",
        "defaultAgentId",
      ]),
      schema: {
        params: object({ id }, ["id"]),
        body: object(
          {
            requestId: id,
            expectedRevision: { type: "integer", minimum: 1 },
            name,
            cwd,
            defaultAgentId: { anyOf: [id, { type: "null" }] },
            group: { anyOf: [name, { type: "null" }] },
            archived: { type: "boolean" },
          },
          ["requestId", "expectedRevision"],
        ),
      },
    },
    async (request) => service.update(request.params.id, request.body),
  );
}

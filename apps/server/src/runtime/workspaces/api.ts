import type { WorkspaceGitScope } from "@cwb/runtime-core";
import type { FastifyInstance } from "fastify";
import { RuntimeServiceError } from "../service-errors.js";
import type { WorkspaceService } from "./service.js";
const object = (properties: object, required: string[]) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
const scopeId = { type: "string", pattern: "^[a-f0-9]{64}$" },
  path = { type: "string", maxLength: 4096 },
  gitScope = { type: "string", enum: ["repository", "conversation"] },
  commit = { type: "string", pattern: "^(?:[a-f0-9]{40}|[a-f0-9]{64})$" };
const rejectUnknownQuery = (allowed: string[]) => async (request: { query: unknown }) => {
  if (
    request.query &&
    typeof request.query === "object" &&
    Object.keys(request.query).some((key) => !allowed.includes(key))
  )
    throw new RuntimeServiceError("工作区查询包含不支持的字段。", 400);
};
export function registerWorkspaceApi(app: FastifyInstance, service: WorkspaceService) {
  const params = object({ conversationId: { type: "string", pattern: "^[A-Za-z0-9_-]{1,100}$" } }, ["conversationId"]);
  app.get<{ Params: { conversationId: string } }>(
    "/workspaces/:conversationId",
    { preValidation: rejectUnknownQuery([]), schema: { params } },
    (request) => service.scope(request.params.conversationId),
  );
  type Query = {
    scopeId: string;
    gitScope?: WorkspaceGitScope;
    query?: string;
    after?: number;
    limit?: number;
    path?: string;
    cursor?: string;
    offset?: number;
    commit?: string;
    kind?: "working" | "staged" | "commit";
  };
  const route = (suffix: string, fields: object, required: string[], handler: (id: string, query: Query) => unknown) =>
    app.get<{ Params: { conversationId: string }; Querystring: Query }>(
      `/workspaces/:conversationId${suffix}`,
      {
        preValidation: rejectUnknownQuery(["scopeId", ...Object.keys(fields)]),
        schema: { params, querystring: object({ scopeId, ...fields }, ["scopeId", ...required]) },
      },
      (request) => handler(request.params.conversationId, request.query),
    );
  route(
    "/events",
    {
      after: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      limit: { type: "integer", minimum: 1, maximum: 500 },
    },
    ["after"],
    (id, q) => service.events(id, q.scopeId, q.after!, q.limit),
  );
  route("/tree", { path, cursor: { type: "string", maxLength: 16000 } }, [], (id, q) =>
    service.tree(id, q.scopeId, q.path, q.cursor),
  );
  route("/paths", { query: { type: "string", maxLength: 256 } }, ["query"], (id, q) =>
    service.searchPaths(id, q.scopeId, q.query!),
  );
  route("/file", { path }, ["path"], (id, q) => service.file(id, q.scopeId, q.path!));
  route("/git", { gitScope }, [], (id, q) => service.status(id, q.scopeId, q.gitScope));
  route("/git/history", { gitScope, offset: { type: "integer", minimum: 0, maximum: 10000 } }, [], (id, q) =>
    service.history(id, q.scopeId, q.offset, q.gitScope),
  );
  route("/git/commit", { commit, gitScope }, ["commit"], (id, q) =>
    service.commit(id, q.scopeId, q.commit!, q.gitScope),
  );
  route(
    "/git/diff",
    { path, commit, gitScope, kind: { type: "string", enum: ["working", "staged", "commit"] } },
    ["path", "kind"],
    (id, q) => service.diff(id, q.scopeId, q.path!, q.kind!, q.commit, q.gitScope),
  );
}

import type { FastifyInstance, FastifyRequest } from "fastify";
import { listRuntimeDirectories } from "../directories.js";
import type { ServerInstalls } from "./install-service.js";
import { RemoteError, record } from "./types.js";
function query(request: FastifyRequest, allowed: readonly string[] = []) {
  if (!record(request.query) || Object.keys(request.query).some((key) => !allowed.includes(key)))
    throw new RemoteError("安装请求包含不支持的查询字段。", 400);
}
function noBody(request: FastifyRequest) {
  if (
    request.body !== undefined ||
    request.headers["transfer-encoding"] !== undefined ||
    (request.headers["content-length"] !== undefined && request.headers["content-length"] !== "0")
  )
    throw new RemoteError("安装查询不能包含正文。", 400);
}
export function registerServerInstallApi(app: FastifyInstance, installations: ServerInstalls, instanceId: string) {
  app.get<{ Querystring: { path?: string; cursor?: string } }>("/server-package-sources", async (request) => {
    query(request, ["path", "cursor"]);
    noBody(request);
    if (request.query.cursor !== undefined && typeof request.query.cursor !== "string")
      throw new RemoteError("分页字段无效。", 400);
    return { instanceId, ...(await listRuntimeDirectories(request.query.path, request.query.cursor)) };
  });
  app.post<{ Body: unknown }>("/server-package-sources/select", async (request) => {
    query(request);
    const value = request.body;
    if (!record(value) || Object.keys(value).join(",") !== "path" || typeof value.path !== "string")
      throw new RemoteError("包来源选择无效。", 400);
    return { instanceId, ...(await installations.selectSource(value.path)) };
  });
  for (const action of ["preview", "confirm"] as const)
    app.post<{ Body: unknown }>(`/server-installs/${action}`, async (request) => {
      query(request);
      return installations[action](request.body);
    });
  app.get<{ Querystring: { after?: string } }>("/server-installs", async (request) => {
    query(request, ["after"]);
    noBody(request);
    return installations.receipts(request.query.after);
  });
  app.get<{ Params: { requestId: string } }>("/server-installs/:requestId", async (request) => {
    query(request);
    noBody(request);
    return { receipt: installations.receipt(request.params.requestId) };
  });
  app.post<{ Params: { requestId: string }; Body: unknown }>("/server-installs/:requestId/inspect", async (request) => {
    query(request);
    const value = request.body === undefined ? {} : request.body;
    if (!record(value) || Object.keys(value).some((key) => key !== "password"))
      throw new RemoteError("安装核对包含不支持字段。", 400);
    return installations.inspect({ requestId: request.params.requestId, ...value });
  });
}

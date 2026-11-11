import type { FastifyInstance } from "fastify";
import { RemoteHostService } from "./service.js";
import { RemoteError, record, uuid, type OperationInput } from "./types.js";
function body(value: unknown, keys: readonly string[]) {
  const input = value === undefined ? {} : value;
  if (!record(input) || Object.keys(input).some((key) => !keys.includes(key)))
    throw new RemoteError("远端请求包含不支持的字段。", 400);
  return input;
}
function password(value: unknown): string | undefined {
  if (value === undefined) return;
  if (typeof value !== "string" || !value || value.length > 16_384 || value.includes("\0"))
    throw new RemoteError("SSH 密码格式无效。", 400);
  return value;
}
export function registerRemoteApi(app: FastifyInstance, remotes: RemoteHostService) {
  const params = {
    type: "object",
    additionalProperties: false,
    required: ["id"],
    properties: {
      id: { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" },
    },
  };
  app.get("/remote-hosts", async () => remotes.list());
  app.post<{ Body: unknown }>("/remote-hosts/preview", async (request) => remotes.preview(request.body));
  app.post<{ Body: unknown }>("/remote-hosts/confirm", async (request) => {
    const input = body(request.body, ["previewId", "fingerprint"]);
    if (!uuid(input.previewId) || typeof input.fingerprint !== "string")
      throw new RemoteError("请提供预览 ID 与已确认指纹。", 400);
    return remotes.confirm(input.previewId, input.fingerprint);
  });
  app.get<{ Params: { id: string } }>("/remote-hosts/:id/state", { schema: { params } }, async (request) =>
    remotes.state(request.params.id),
  );
  app.get<{ Params: { id: string } }>("/remote-hosts/:id/operations", { schema: { params } }, async (request) =>
    remotes.operations(request.params.id),
  );
  app.get<{ Params: { id: string } }>("/remote-hosts/:id/snapshot", { schema: { params } }, async (request) =>
    remotes.snapshot(request.params.id),
  );
  app.post<{ Params: { id: string }; Body: unknown }>(
    "/remote-hosts/:id/connect",
    { schema: { params } },
    async (request) => {
      const input = body(request.body, ["password"]);
      return remotes.connect(request.params.id, password(input.password));
    },
  );
  app.post<{ Params: { id: string }; Body: unknown }>(
    "/remote-hosts/:id/disconnect",
    { schema: { params } },
    async (request) => {
      body(request.body, []);
      return remotes.disconnect(request.params.id);
    },
  );
  for (const type of ["start", "stop"] as const)
    app.post<{ Params: { id: string }; Body: unknown }>(
      `/remote-hosts/:id/${type}`,
      { schema: { params } },
      async (request) => {
        const input = body(request.body, [
          "operationId",
          "expectedRevision",
          "password",
          ...(type === "stop" ? ["instanceId"] : []),
        ]);
        if (
          !uuid(input.operationId) ||
          !Number.isSafeInteger(input.expectedRevision) ||
          (input.expectedRevision as number) < 1 ||
          (type === "stop" && !uuid(input.instanceId))
        )
          throw new RemoteError("远端生命周期意图、版本或目标实例无效。", 400);
        return remotes.lifecycle(request.params.id, type, {
          operationId: input.operationId,
          expectedRevision: input.expectedRevision as number,
          ...(type === "stop" ? { instanceId: input.instanceId as string } : {}),
          ...(input.password !== undefined ? { password: password(input.password) } : {}),
        } satisfies OperationInput);
      },
    );
}

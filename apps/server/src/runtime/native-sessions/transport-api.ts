import type { FastifyInstance } from "fastify";
import { isNativeSessionRequest, nativeWireRecord, nativeSessionProtocol } from "@cwb/runtime-core";
import { RuntimeServiceError } from "../service-errors.js";
import { uuid } from "../remotes/types.js";
import type { RuntimeService } from "../service.js";

const invalid = () => new RuntimeServiceError("原生会话协议请求无效。", 400);

export function registerNativeSessionTransport(app: FastifyInstance, runtime: RuntimeService) {
  app.get("/native-sessions/capabilities", async (request) => {
    if (
      request.body !== undefined ||
      Object.keys(request.query as object).length ||
      request.headers["transfer-encoding"] ||
      (request.headers["content-length"] && request.headers["content-length"] !== "0")
    )
      throw invalid();
    return runtime.nativeTransport.identity();
  });
  app.post("/native-sessions", async (request) => {
    if (!isNativeSessionRequest(request.body) || Object.keys(request.query as object).length) throw invalid();
    return runtime.nativeTransport.execute(request.body);
  });
  app.get<{ Params: { id: string } }>("/remote-hosts/:id/runtime/native-sessions/capabilities", async (request) => {
    const query = request.query;
    if (
      !uuid(request.params.id) ||
      !nativeWireRecord(query) ||
      Object.keys(query).some((key) => key !== "instanceId") ||
      (query.instanceId !== undefined && !uuid(query.instanceId)) ||
      request.body !== undefined
    )
      throw invalid();
    return runtime.remotes.nativeSessionCapability(request.params.id, query.instanceId as string | undefined);
  });
  app.get<{ Params: { id: string } }>("/remote-hosts/:id/runtime/native-sessions/directory", async (request) => {
    const query = request.query;
    if (
      !uuid(request.params.id) ||
      !nativeWireRecord(query) ||
      Object.keys(query).some((key) => key !== "instanceId") ||
      (query.instanceId !== undefined && !uuid(query.instanceId))
    )
      throw invalid();
    runtime.remotes.state(request.params.id);
    const saved = runtime.store.nativeSessions.remoteNativeDirectoryIdentity(
      request.params.id,
      query.instanceId as string | undefined,
    );
    if (!saved) return { state: "offline", message: "没有可用的离线原生会话目录。" };
    const identity = { version: nativeSessionProtocol, ...saved };
    return {
      operation: "offlineAssociations",
      identity,
      value: {
        entries: runtime.store.nativeSessions.remoteNativeDirectory(
          request.params.id,
          saved.deviceId,
          saved.instanceId,
        ),
      },
    };
  });
  app.post<{ Params: { id: string } }>("/remote-hosts/:id/runtime/native-sessions", async (request) => {
    const body = request.body;
    if (
      !uuid(request.params.id) ||
      !nativeWireRecord(body) ||
      Object.keys(body).some((key) => key !== "connectionId" && key !== "request") ||
      !isNativeSessionRequest(body.request) ||
      (body.connectionId !== undefined && !uuid(body.connectionId)) ||
      Object.keys(request.query as object).length
    )
      throw invalid();
    const { request: operation, connectionId } = body;
    if (operation.operation === "offlineAssociations") {
      runtime.remotes.state(request.params.id); // An unknown host has no authorized local directory.
      const entries = runtime.store.nativeSessions
        .remoteNativeDirectory(request.params.id, operation.target.deviceId, operation.target.instanceId)
        .filter(
          (link) =>
            !operation.input.source ||
            (link.engine === operation.input.source.engine &&
              link.environmentId === operation.input.source.environmentId &&
              link.deviceId === operation.input.source.deviceId),
        );
      return { operation: "offlineAssociations", identity: operation.target, value: { entries } };
    }
    return runtime.remotes.nativeSessionOperation(request.params.id, connectionId as string | undefined, operation);
  });
}

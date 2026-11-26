import type { FastifyInstance } from "fastify";
import { agentSetupBodyLimit, validAgentSetupInput } from "@cwb/runtime-core";
import type { RuntimeService } from "./service.js";
import { RuntimeServiceError } from "./service-errors.js";

export function registerAgentSetupApi(app: FastifyInstance, service: RuntimeService) {
  app.post("/agent-setups", { bodyLimit: agentSetupBodyLimit }, async (request) => {
    if (Object.keys(request.query as object).length || !validAgentSetupInput(request.body))
      throw new RuntimeServiceError("Invalid Agent setup", 400);
    return service.setupAgent(request.body);
  });
  app.get<{ Params: { id: string } }>("/agent-setups/:id", async (request) => {
    if (
      !/^[A-Za-z0-9_-]{1,100}$/.test(request.params.id) ||
      Object.keys(request.query as object).length ||
      request.headers["transfer-encoding"] ||
      (request.headers["content-length"] && request.headers["content-length"] !== "0")
    )
      throw new RuntimeServiceError("Invalid Agent setup receipt read", 400);
    return service.agentSetupReceipt(request.params.id);
  });
}

import type { FastifyInstance } from "fastify";
import { validEngineDiagnosticCommand } from "@cwb/runtime-core";
import type { EngineDiagnosticService } from "./diagnostics.js";
import { EngineConfigurationError } from "./types.js";

export function registerEngineDiagnosticApi(app: FastifyInstance, diagnostics: EngineDiagnosticService) {
  app.get("/engine-diagnostics", async (request) => {
    if (Object.keys(request.query as object).length || request.body !== undefined)
      throw new EngineConfigurationError("诊断读取不接受参数。", 400);
    return diagnostics.read();
  });
  app.post("/engine-diagnostics", async (request) => {
    if (Object.keys(request.query as object).length || !validEngineDiagnosticCommand(request.body))
      throw new EngineConfigurationError("诊断参数无效，真实模型测试需要明确确认费用。", 400);
    return diagnostics.run(request.body);
  });
}

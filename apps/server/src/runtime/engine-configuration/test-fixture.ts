import { randomUUID } from "node:crypto";
import type { RuntimeService } from "../service.js";
/** Explicit configuration for controlled tests; production never auto-creates providers. */
export function configureFixtureAgent(service: RuntimeService, agentId: string, key?: string) {
  const profile = service.engineConfigurations.create({
    id: randomUUID(),
    name: "Fixture",
    model: "fixture-model",
    baseUrl: "http://127.0.0.1:4567/v1",
    reasoningEffort: "low",
    authentication: key ? { kind: "api-key", key } : { kind: "none" },
  });
  service.setAgentConfiguration(agentId, profile.id);
  return profile;
}

import type { EngineConfigurationEditScope, EngineConfigurationSummary } from "@cwb/runtime-core";
import type { RuntimeService } from "../service.js";
import type { EngineConfigurationService } from "./service.js";
import { EngineConfigurationError } from "./types.js";

export function engineConfigurationsWithBindings(service: RuntimeService) {
  const names = new Map(service.store.agents().map((agent) => [agent.id, agent.name]));
  const bindings = new Map<string, { id: string; name?: string }[]>();
  for (const { agentId, configurationId } of service.store.engineConfigurationBindings()) {
    const agents = bindings.get(configurationId) ?? [];
    agents.push({ id: agentId, name: names.get(agentId) });
    bindings.set(configurationId, agents);
  }
  return service.engineConfigurations.list().map((profile) => ({
    ...profile,
    boundAgents: bindings.get(profile.id) ?? [],
  }));
}

export function editEngineConfiguration(
  service: RuntimeService,
  id: string,
  {
    scope,
    ...patch
  }: Parameters<EngineConfigurationService["update"]>[1] & {
    scope?: EngineConfigurationEditScope;
  },
  engine: "codex" | "claude",
): EngineConfigurationSummary {
  return service.mutateEngineConfiguration(() => {
    if (scope?.kind === "copy") {
      const agent = service.store.agents().find((agent) => agent.id === scope.agentId);
      if (!agent || agent.engine !== engine) throw new EngineConfigurationError("Agent 不存在或引擎不匹配。", 409);
      if (scope.id === id || service.store.agentEngineConfiguration(scope.agentId).configurationId !== id)
        throw new EngineConfigurationError("此 Agent 的绑定已变化，请重新核对后复制。", 409);
      if (service.engineConfigurations.store.engine(scope.id))
        throw new EngineConfigurationError("副本 ID 已存在，请只读核对，避免重复绑定。", 409);
      // Keep a durable copy before switching the Agent. If switching fails, both IDs
      // can be inspected from the public list without replaying the original edit.
      const copied = service.engineConfigurations.copy(id, scope.id, patch, engine);
      if (!service.store.replaceAgentEngineConfiguration(agent.id, id, copied.id))
        throw new EngineConfigurationError("副本已保存，Agent 的绑定已变化，请核对原副本与当前绑定。", 503);
      return { ...copied, boundAgents: [{ id: agent.id, name: agent.name }] };
    }
    if (scope?.kind === "shared") {
      const bound = service.store.configurationAgentIds(id);
      const expected = new Set(scope.agentIds);
      if (bound.length !== expected.size || bound.some((agentId) => !expected.has(agentId)))
        throw new EngineConfigurationError("配置绑定范围已变化，请重新查看受影响的 Agent。", 409);
    }
    const updated = service.engineConfigurations.update(id, patch, engine);
    if (!scope) return updated;
    const agents = new Map(service.store.agents().map((agent) => [agent.id, agent.name]));
    return { ...updated, boundAgents: scope.agentIds.map((id) => ({ id, name: agents.get(id) })) };
  });
}

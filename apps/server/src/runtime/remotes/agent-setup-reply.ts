import { validAgentSetupInput, type AgentSetupReceipt, type WorkbenchPreferences } from "@cwb/runtime-core";
import { preferencesReply } from "./runtime-actions.js";
import { record, RemoteError } from "./types.js";

export function agentSetupReply(value: unknown, id: string): AgentSetupReceipt {
  const invalid = () => {
    throw new RemoteError("远端 Agent 创建回执无效。", 502);
  };
  if (!record(value)) return invalid();
  if (value.state === "not_found") return { state: "not_found" };
  const { intent, agent, configurationId, preferences } = value;
  if (
    value.state !== "accepted" ||
    !validAgentSetupInput(intent) ||
    intent.id !== id ||
    !record(agent) ||
    agent.id !== intent.agentId ||
    agent.engine !== intent.engine ||
    agent.name !== intent.name.trim() ||
    agent.avatar !== intent.avatar ||
    configurationId !== intent.configurationId ||
    (preferences !== undefined && !preferencesReply(preferences))
  )
    return invalid();
  const { initialPrompt, initialMemory, ...identity } = intent;
  return {
    state: "accepted",
    intent: identity,
    agent: {
      id: intent.agentId,
      engine: intent.engine,
      name: intent.name.trim(),
      ...(intent.avatar ? { avatar: intent.avatar } : {}),
    },
    configurationId: intent.configurationId,
    ...(preferences === undefined ? {} : { preferences: preferences as unknown as WorkbenchPreferences }),
  };
}

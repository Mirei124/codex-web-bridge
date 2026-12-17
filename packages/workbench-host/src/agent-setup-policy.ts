import { validAgentSetupInput } from "@cwb/runtime-core";
import { engineConfigurationId } from "./bridge-policy.js";
function record(value: unknown, keys: string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw Object.assign(Error("Agent 创建设置参数无效。"), { statusCode: 400 });
  return value as Record<string, unknown>;
}

export function agentSetupInput(value: unknown) {
  const { target, ...input } = record(value, [
    "id",
    "agentId",
    "engine",
    "name",
    "avatar",
    "configurationId",
    "setDefault",
    "expectedPreferencesRevision",
    "initialPrompt",
    "initialMemory",
    "resourceIds",
    "target",
  ]);
  if (!validAgentSetupInput(input)) throw Object.assign(Error("Agent 创建设置参数无效。"), { statusCode: 400 });
  return { ...input, ...(target === undefined ? {} : { target: checkedTarget(target) }) };
}
function checkedTarget(value: unknown) {
  const target = record(value, ["hostId", "instanceId"]);
  return { hostId: engineConfigurationId(target.hostId), instanceId: engineConfigurationId(target.instanceId) };
}
export function agentSetupReceiptInput(value: unknown) {
  if (typeof value === "string") return setupId(value);
  const input = record(value, ["id", "target"]);
  return { id: setupId(input.id), target: checkedTarget(input.target) };
}
function setupId(value: unknown) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(value))
    throw Object.assign(Error("Agent 创建请求身份无效。"), { statusCode: 400 });
  return value;
}

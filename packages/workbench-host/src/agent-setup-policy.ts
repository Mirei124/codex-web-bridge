import type { AgentSetupInput } from "@cwb/runtime-core";
export function agentSetupInput(value: unknown): AgentSetupInput {
  const fail = (): never => {
    throw Object.assign(Error("Agent 创建设置参数无效。"), { statusCode: 400 });
  };
  if (!value || typeof value !== "object" || Array.isArray(value)) fail();
  const v = value as Record<string, unknown>,
    id = (x: unknown) => typeof x === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(x);
  if (
    Object.keys(v).some(
      (key) =>
        !["id", "agentId", "engine", "name", "configurationId", "setDefault", "expectedPreferencesRevision"].includes(
          key,
        ),
    ) ||
    !id(v.id) ||
    !id(v.agentId) ||
    !["codex", "claude"].includes(v.engine as string) ||
    typeof v.name !== "string" ||
    !v.name.trim() ||
    v.name.trim().length > 100 ||
    /[\x00-\x1f\x7f]/.test(v.name) ||
    (v.configurationId !== null && !id(v.configurationId)) ||
    typeof v.setDefault !== "boolean" ||
    (v.setDefault
      ? !Number.isSafeInteger(v.expectedPreferencesRevision) || (v.expectedPreferencesRevision as number) < 0
      : v.expectedPreferencesRevision !== undefined)
  )
    fail();
  return v as unknown as AgentSetupInput;
}

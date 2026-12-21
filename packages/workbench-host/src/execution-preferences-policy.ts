import { validSaveExecutionPreferences } from "@cwb/runtime-core";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { engineConfigurationId, executionId } from "./bridge-policy.js";
const fail = (): never => {
  throw Object.assign(Error("会话设置请求包含无效或不支持字段。"), { statusCode: 400 });
};
export function executionPreferencesInput(value: unknown) {
  if (!validSaveExecutionPreferences(value)) return fail();
  return value;
}
export function remoteExecutionPreferencesInput<
  K extends
    | "remoteConversationExecutionPreferences"
    | "saveRemoteConversationExecutionPreferences"
    | "remoteExecutionPreferencesReceipt",
>(value: unknown, kind: K): Parameters<DesktopBridge[K]>[0] {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail();
  const v = value as Record<string, unknown>,
    extra =
      kind === "remoteConversationExecutionPreferences"
        ? ["conversationId"]
        : kind === "remoteExecutionPreferencesReceipt"
          ? ["requestId"]
          : ["requestId", "id", "conversationId", "agentId", "expectedRevision", "model", "reasoningEffort"];
  if (Object.keys(v).some((key) => !["hostId", "instanceId", ...extra].includes(key))) fail();
  engineConfigurationId(v.hostId);
  engineConfigurationId(v.instanceId);
  if (kind === "remoteConversationExecutionPreferences") executionId(v.conversationId);
  else {
    engineConfigurationId(v.requestId);
    if (kind === "saveRemoteConversationExecutionPreferences") {
      const { hostId: _, instanceId: __, requestId, ...input } = v;
      if (requestId !== input.id) fail();
      executionPreferencesInput(input);
    }
  }
  return v as unknown as Parameters<DesktopBridge[K]>[0];
}

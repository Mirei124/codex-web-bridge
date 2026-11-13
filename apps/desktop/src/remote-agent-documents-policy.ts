import type { RemoteDesktopBridge } from "@cwb/desktop-contracts";
import { agentDocumentInput, engineConfigurationId, executionId } from "./bridge-policy.js";
function object(value: unknown, keys: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((k) => !keys.includes(k)))
    throw Object.assign(Error("远端Agent文档请求包含不支持的字段。"), { statusCode: 400 });
  return value as Record<string, unknown>;
}
export function remoteAgentDocumentsInput(value: unknown): Parameters<RemoteDesktopBridge["remoteAgentDocuments"]>[0] {
  const v = object(value, ["hostId", "instanceId", "agentId"]);
  return {
    hostId: engineConfigurationId(v.hostId),
    instanceId: engineConfigurationId(v.instanceId),
    agentId: executionId(v.agentId),
  };
}
export function remoteAgentDocumentSaveInput(
  value: unknown,
): Parameters<RemoteDesktopBridge["saveRemoteAgentDocument"]>[0] {
  const v = object(value, ["hostId", "instanceId", "requestId", "agentId", "field", "expectedHash", "text"]);
  return {
    hostId: engineConfigurationId(v.hostId),
    instanceId: engineConfigurationId(v.instanceId),
    requestId: engineConfigurationId(v.requestId),
    ...agentDocumentInput({ agentId: v.agentId, field: v.field, expectedHash: v.expectedHash, text: v.text }),
  };
}

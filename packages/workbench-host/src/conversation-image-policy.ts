import { conversationImageBodyLimit, isImageUploadId, validFirstImageTarget } from "@cwb/runtime-core";
import { executionId } from "./bridge-policy.js";
import { workspaceInput } from "./workspace-policy.js";

const invalid = () => Object.assign(Error("图片请求格式无效。"), { statusCode: 400 });

function fields(value: unknown, allowed: string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    throw invalid();
  return value as Record<string, unknown>;
}

export function conversationImageUploadInput(value: unknown) {
  const input = fields(value, ["conversationId", "id", "data", "remote", "firstMessage"]);
  if (
    !isImageUploadId(input.id) ||
    typeof input.data !== "string" ||
    input.data.length > conversationImageBodyLimit ||
    (input.firstMessage !== undefined && !validFirstImageTarget(input.firstMessage))
  )
    throw invalid();
  return {
    ...workspaceInput("workspaceScope", { conversationId: input.conversationId, remote: input.remote }),
    id: input.id,
    data: input.data,
    ...(input.firstMessage ? { firstMessage: input.firstMessage } : {}),
  };
}

export function conversationImageHistoryInput(value: unknown) {
  const input = fields(value, ["conversationId", "executionId", "id", "remote"]);
  if (!isImageUploadId(input.id)) throw invalid();
  return {
    ...workspaceInput("workspaceScope", { conversationId: input.conversationId, remote: input.remote }),
    id: input.id,
    executionId: executionId(input.executionId),
  };
}

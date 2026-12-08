import { conversationImageByteLimit, type ConversationImageData } from "@cwb/runtime-core";
import { RemoteError, record } from "../remotes/types.js";
import { workspaceImageMime } from "../workspaces/files.js";

export function imageHistoryReply(value: unknown): ConversationImageData {
  if (
    !record(value) ||
    typeof value.data !== "string" ||
    value.data.length > Math.ceil(conversationImageByteLimit / 3) * 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value.data)
  )
    throw new RemoteError("远端图片回执无效。", 502);
  const bytes = Buffer.from(value.data, "base64"),
    mimeType = workspaceImageMime(bytes);
  if (
    !mimeType ||
    mimeType !== value.mimeType ||
    bytes.length > conversationImageByteLimit ||
    bytes.toString("base64") !== value.data
  )
    throw new RemoteError("远端图片回执无效。", 502);
  return { mimeType, data: value.data };
}

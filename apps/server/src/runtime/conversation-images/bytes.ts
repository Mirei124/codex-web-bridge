import { conversationImageByteLimit } from "@cwb/runtime-core";
import { RuntimeServiceError } from "../service-errors.js";
import { workspaceImageMime } from "../workspaces/files.js";

export function parseUploadedImage(data: unknown, limit = conversationImageByteLimit) {
  if (typeof data !== "string" || data.length > Math.ceil(limit / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data))
    throw new RuntimeServiceError("图片上传格式无效或超过大小限制。", 400);
  const bytes = Buffer.from(data, "base64");
  const mimeType = workspaceImageMime(bytes);
  if (!mimeType || bytes.toString("base64") !== data || bytes.length > limit)
    throw new RuntimeServiceError("图片无效或超过大小限制，仅支持 PNG、JPEG、GIF 和 WebP。", 415);
  return { bytes, mimeType };
}

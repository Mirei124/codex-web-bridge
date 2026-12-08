import type { FastifyInstance } from "fastify";
import { conversationImageBodyLimit, isImageUploadId, validFirstImageTarget } from "@cwb/runtime-core";
import { RuntimeServiceError } from "../service-errors.js";
import type { ConversationImages } from "./service.js";

export interface ConversationImageHistoryTarget {
  conversationId: string;
  executionId: string;
  id: string;
}

export function imageUpload(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new RuntimeServiceError("图片上传格式无效。", 400);
  const input = value as Record<string, unknown>;
  if (
    Object.keys(input).some((key) => !["id", "data", "firstMessage"].includes(key)) ||
    !isImageUploadId(input.id) ||
    typeof input.data !== "string" ||
    (input.firstMessage !== undefined && !validFirstImageTarget(input.firstMessage))
  )
    throw new RuntimeServiceError("图片上传格式无效。", 400);
  return { id: input.id, data: input.data, ...(input.firstMessage ? { firstMessage: input.firstMessage } : {}) };
}

export function registerConversationImageApi(app: FastifyInstance, images: ConversationImages) {
  app.post<{ Params: { conversationId: string } }>(
    "/conversation-images/:conversationId",
    { bodyLimit: conversationImageBodyLimit },
    (request) => {
      if (Object.keys(request.query as object).length) throw new RuntimeServiceError("图片上传不接受查询参数。", 400);
      return images.upload({ conversationId: request.params.conversationId, ...imageUpload(request.body) });
    },
  );
  app.get<{ Params: ConversationImageHistoryTarget }>(
    "/conversation-images/:conversationId/:executionId/:id",
    (request) => {
      if (Object.keys(request.query as object).length || !isImageUploadId(request.params.id))
        throw new RuntimeServiceError("图片读取格式无效。", 400);
      const { conversationId, executionId, id } = request.params;
      return images.history(conversationId, executionId, id);
    },
  );
}

import type { FastifyInstance } from "fastify";
import { conversationImageBodyLimit, isImageUploadId } from "@cwb/runtime-core";
import { RemoteError, record, uuid } from "../remotes/types.js";
import type { RemoteHostService } from "../remotes/service.js";
import { imageUpload, type ConversationImageHistoryTarget } from "./api.js";

const localId = (value: string) => /^[A-Za-z0-9_-]{1,100}$/.test(value);

export function registerRemoteConversationImages(app: FastifyInstance, remotes: RemoteHostService) {
  app.post<{ Params: { hostId: string; conversationId: string } }>(
    "/remote-hosts/:hostId/runtime/conversation-images/:conversationId",
    { bodyLimit: conversationImageBodyLimit },
    (request) => {
      const { hostId, conversationId } = request.params;
      if (
        !uuid(hostId) ||
        !localId(conversationId) ||
        Object.keys(request.query as object).length ||
        !record(request.body) ||
        !uuid(request.body.instanceId)
      )
        throw new RemoteError("远端图片来源无效。", 400);
      const { instanceId, ...body } = request.body;
      return remotes.conversationImages.upload(hostId, instanceId, { conversationId, ...imageUpload(body) });
    },
  );
  app.get<{ Params: ConversationImageHistoryTarget & { hostId: string } }>(
    "/remote-hosts/:hostId/runtime/conversation-images/:conversationId/:executionId/:id",
    (request) => {
      const { hostId, conversationId, executionId, id } = request.params;
      if (
        !uuid(hostId) ||
        !localId(conversationId) ||
        !localId(executionId) ||
        !isImageUploadId(id) ||
        !record(request.query) ||
        Object.keys(request.query).length !== 1 ||
        !uuid(request.query.instanceId)
      )
        throw new RemoteError("远端图片来源无效。", 400);
      return remotes.conversationImages.history(hostId, request.query.instanceId, { conversationId, executionId, id });
    },
  );
}

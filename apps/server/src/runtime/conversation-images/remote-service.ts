import type { ConversationImageUpload } from "@cwb/runtime-core";
import { RemoteError, record } from "../remotes/types.js";
import type { ConversationImageHistoryTarget } from "./api.js";
import { imageHistoryReply } from "./remote-reply.js";

export class RemoteConversationImages {
  constructor(
    private readonly read: <T>(
      hostId: string,
      instanceId: string,
      path: string,
      transform: (value: unknown) => T,
      method: "GET" | "POST",
      body?: unknown,
    ) => Promise<T>,
  ) {}
  upload(hostId: string, instanceId: string, upload: ConversationImageUpload) {
    const { conversationId, ...image } = upload;
    return this.read(
      hostId,
      instanceId,
      `/conversation-images/${encodeURIComponent(conversationId)}`,
      (value) => {
        if (!record(value) || value.id !== image.id) throw new RemoteError("远端图片上传回执与原上传不一致。", 502);
        return { id: image.id };
      },
      "POST",
      image,
    );
  }
  history(hostId: string, instanceId: string, input: ConversationImageHistoryTarget) {
    const path = [input.conversationId, input.executionId, input.id].map(encodeURIComponent).join("/");
    return this.read(hostId, instanceId, `/conversation-images/${path}`, imageHistoryReply, "GET", undefined);
  }
}

import {
  conversationImageByteLimit,
  isImageUploadId,
  validConversationImages,
  validFirstImageTarget,
  type ConversationImageUpload,
  type ConversationImageData,
  type ConversationMessageInput,
  type EngineStartRequest,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";
import { workspaceImageMime } from "../workspaces/files.js";
import type { WorkspaceService } from "../workspaces/service.js";

export class ConversationImages {
  constructor(
    private readonly store: RuntimeStorage,
    private readonly workspaces: WorkspaceService,
    private readonly assertWritable: () => void,
  ) {}

  upload(input: ConversationImageUpload) {
    this.assertWritable();
    if (
      !/^[A-Za-z0-9_-]{1,100}$/.test(input.conversationId) ||
      !isImageUploadId(input.id) ||
      typeof input.data !== "string" ||
      input.data.length > Math.ceil(conversationImageByteLimit / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(input.data)
    )
      throw new RuntimeServiceError("图片上传格式无效或超过 2 MiB。", 400);
    const bytes = Buffer.from(input.data, "base64");
    const mimeType = workspaceImageMime(bytes);
    if (!mimeType || bytes.toString("base64") !== input.data || bytes.length > conversationImageByteLimit)
      throw new RuntimeServiceError("仅支持 2 MiB 以内的 PNG、JPEG、GIF 和 WebP。", 415);
    if (input.firstMessage !== undefined) {
      if (!validFirstImageTarget(input.firstMessage)) throw new RuntimeServiceError("首消息图片身份无效。", 400);
      if (
        this.store.conversation(input.conversationId) ||
        this.store.conversationStart(input.firstMessage.requestId) ||
        this.store.execution(input.firstMessage.executionId)
      )
        throw new RuntimeServiceError("首消息身份已使用，请核对原结果。", 409);
      if (
        !this.store.conversationImages.stage(
          { ...input.firstMessage, conversationId: input.conversationId },
          input.id,
          mimeType,
          bytes,
        )
      )
        throw new RuntimeServiceError("上传身份已用于不同的图片。", 409);
      return { id: input.id };
    }
    if (
      !this.store.conversation(input.conversationId) ||
      this.store.groups.conversation(input.conversationId) ||
      this.store.groups.workerConversation(input.conversationId)
    )
      throw new RuntimeServiceError("普通会话不存在。", 404);
    if (!this.store.conversationImages.put(input.conversationId, input.id, mimeType, bytes))
      throw new RuntimeServiceError("上传身份已用于不同的图片。", 409);
    return { id: input.id };
  }

  history(conversationId: string, executionId: string, id: string): ConversationImageData {
    const execution = this.store.execution(executionId);
    if (
      execution?.conversationId !== conversationId ||
      !execution.images?.some((image) => image.kind === "upload" && image.id === id)
    )
      throw new RuntimeServiceError("该会话消息没有此图片。", 404);
    return this.uploaded(conversationId, id);
  }

  validate(input: ConversationMessageInput) {
    if (input.images !== undefined && !validConversationImages(input.images))
      throw new RuntimeServiceError("图片引用格式无效。", 400);
    if (!input.input.trim() && !input.images?.length) throw new RuntimeServiceError("请填写消息或添加图片。", 400);
    for (const image of input.images ?? [])
      if (image.kind === "upload" && !this.store.conversationImages.has(input.conversationId, image.id))
        throw new RuntimeServiceError("消息引用的上传图片不属于此会话，或尚未上传。", 400);
  }

  async prepare(request: EngineStartRequest): Promise<ConversationImageData[]> {
    const id = request.conversation.id;
    // Workspace references deliberately capture current bytes only when the attempt is about to start.
    const images: ConversationImageData[] = [];
    for (const image of request.execution.images ?? []) {
      if (image.kind === "upload") {
        images.push(this.uploaded(id, image.id));
      } else {
        const scope = await this.workspaces.scope(id);
        const value = await this.workspaces.file(id, scope.scopeId, image.path);
        if (value.kind !== "image") throw new RuntimeServiceError("工作区路径已不再是支持的图片。", 415);
        images.push({ mimeType: value.mimeType, data: value.data });
      }
    }
    return images;
  }

  private uploaded(conversationId: string, id: string): ConversationImageData {
    const image = this.store.conversationImages.read(conversationId, id);
    if (!image) throw new RuntimeServiceError("上传图片已不可用。", 404);
    return { mimeType: image.mimeType, data: image.bytes.toString("base64") };
  }
}

import {
  groupThumbnailByteLimit,
  groupThumbnailSide,
  isImageUploadId,
  type GroupImageTarget,
  type GroupImageUpload,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { parseUploadedImage } from "../conversation-images/bytes.js";
import { RuntimeServiceError } from "../service-errors.js";

export function stageGroupImage(store: RuntimeStorage, input: GroupImageUpload) {
  if (!isImageUploadId(input.imageId)) throw new RuntimeServiceError("图片身份无效。", 400);
  const original = parseUploadedImage(input.data);
  const thumbnail = parseUploadedImage(input.thumbnail, groupThumbnailByteLimit);
  const bytes = thumbnail.bytes;
  if (
    thumbnail.mimeType !== "image/png" ||
    bytes.length < 33 ||
    bytes.toString("ascii", 12, 16) !== "IHDR" ||
    ![bytes.readUInt32BE(16), bytes.readUInt32BE(20)].every((side) => side > 0 && side <= groupThumbnailSide)
  )
    throw new RuntimeServiceError("群图片缩略图格式无效。", 400);
  const published = store.groups.message(input.messageId);
  if (
    published &&
    (published.groupId !== input.groupId ||
      !published.attachments?.some((value) => value.kind === "image" && value.id === input.imageId))
  )
    throw new RuntimeServiceError("原消息已发布，请核对原请求。", 409);
  if (!store.groupImages.stage(input, { mimeType: original.mimeType, original: original.bytes, thumbnail: bytes }))
    throw new RuntimeServiceError("上传身份已用于不同图片。", 409);
  return { id: input.imageId };
}

export function readGroupThumbnail(store: RuntimeStorage, input: GroupImageTarget) {
  const published = store.groups.message(input.messageId);
  if (
    published?.groupId !== input.groupId ||
    !published.attachments?.some((value) => value.kind === "image" && value.id === input.imageId)
  )
    throw new RuntimeServiceError("该群消息没有此图片。", 404);
  const thumb = store.groupImages.thumbnail(input);
  if (!thumb) throw new RuntimeServiceError("图片缩略图不可用。", 404);
  return { mimeType: "image/png" as const, data: Buffer.from(thumb).toString("base64") };
}

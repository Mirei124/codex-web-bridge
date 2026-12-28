import { conversationImageBodyLimit, conversationImageCountLimit, isImageUploadId } from "./conversation-images.js";

export const groupThumbnailSide = 160;
export const groupThumbnailByteLimit = 128 * 1024;
export const groupImageRequestBodyLimit = conversationImageBodyLimit + Math.ceil(groupThumbnailByteLimit / 3) * 4;
export const groupAttachmentFetchLimit = 100 * 1024 * 1024;

export type GroupAttachmentPreview =
  | { readonly kind: "image"; readonly id: string }
  | { readonly kind: "file" | "directory"; readonly id: string; readonly path: string }
  | { readonly kind: "knowledge"; readonly id: string; readonly title: string; readonly summary: string };

export interface GroupImageTarget {
  readonly groupId: string;
  readonly messageId: string;
  readonly imageId: string;
}

export interface GroupImageUpload extends GroupImageTarget {
  readonly data: string;
  readonly thumbnail: string;
}

export function validGroupImageIds(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= conversationImageCountLimit &&
    value.every(isImageUploadId) &&
    new Set(value).size === value.length
  );
}

/** Private coordinator records; never projected through a public message or tool history. */
export type GroupAttachmentSource =
  | { readonly kind: "image"; readonly id: string; readonly imageId: string }
  | {
      readonly kind: "workspace";
      readonly id: string;
      readonly reference: import("./group-contracts.js").GroupPathReference;
      readonly sourceDevice: string;
    }
  | { readonly kind: "knowledge"; readonly id: string; readonly documentKey: string; readonly sourcePath: string };

export interface LocalGroupAttachmentPath {
  readonly id: string;
  readonly bindingId: string;
  readonly reference: Pick<
    import("./group-contracts.js").GroupPathReference,
    "scopeId" | "path" | "kind" | "sourceConversationId"
  >;
}

export function groupAttachmentSummary(attachments: readonly Pick<GroupAttachmentPreview, "kind">[] = []) {
  const count = (kind: GroupAttachmentPreview["kind"]) =>
    attachments.filter((attachment) => attachment.kind === kind).length;
  const images = count("image");
  const files = count("file");
  const directories = count("directory");
  const knowledge = count("knowledge");
  return [
    images && `${images} 张图片`,
    files && `${files} 个文件`,
    directories && `${directories} 个目录`,
    knowledge && `${knowledge} 篇知识文档`,
  ]
    .filter(Boolean)
    .join("、");
}

export function groupAttachmentReferences(sources: readonly GroupAttachmentSource[]) {
  return sources.map((source, index) => ({
    id: source.id,
    kind: source.kind === "workspace" ? source.reference.kind : source.kind,
    preview: index + 1,
    sourceDevice: source.kind === "workspace" ? source.sourceDevice : "主 Server",
    ...(source.kind === "workspace" ? { path: source.reference.path } : {}),
    ...(source.kind === "knowledge" ? { path: source.sourcePath } : {}),
  }));
}

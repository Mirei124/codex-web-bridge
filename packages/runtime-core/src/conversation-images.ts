export const conversationImageByteLimit = 2_097_152;
export const conversationImageBodyLimit = 2_800_000;
export const conversationImageCountLimit = 8;
export type ConversationImageMime = "image/png" | "image/jpeg" | "image/gif" | "image/webp";
export type ConversationImage =
  { readonly kind: "upload"; readonly id: string } | { readonly kind: "workspace"; readonly path: string };

export interface ConversationImageData {
  readonly mimeType: ConversationImageMime;
  readonly data: string;
}

export interface ConversationImageUpload {
  readonly conversationId: string;
  readonly id: string;
  readonly data: string;
  readonly firstMessage?: FirstImageTarget;
}

export const conversationMessageFields = ["id", "conversationId", "input", "images", "knowledgeReferences"];

export interface ConversationMessageInput {
  readonly id: string;
  readonly conversationId: string;
  readonly input: string;
  readonly knowledgeReferences?: readonly string[];
  readonly images?: readonly ConversationImage[];
}

export const isImageUploadId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
export function validConversationImages(value: unknown): value is ConversationImage[] {
  if (
    !Array.isArray(value) ||
    value.length > conversationImageCountLimit ||
    !value.every(
      (entry) =>
        object(entry) &&
        Object.keys(entry).length === 2 &&
        (entry.kind === "upload"
          ? isImageUploadId(entry.id)
          : entry.kind === "workspace" &&
            typeof entry.path === "string" &&
            entry.path.length <= 4096 &&
            !entry.path.includes("\0") &&
            !/^[A-Za-z]:/.test(entry.path) &&
            entry.path.split("/").every((part) => part && part !== "." && part !== "..")),
    )
  )
    return false;
  const identities = value.map((image: ConversationImage) =>
    image.kind === "upload" ? `id:${image.id}` : `path:${image.path}`,
  );
  return new Set(identities).size === value.length;
}

export const unsupportedConversationImagesMessage =
  "所选模型的原生目录明确不支持图片。请切换模型，或移除图片后再发送。";

export function sameConversationImages(
  left: readonly ConversationImage[] = [],
  right: readonly ConversationImage[] = [],
) {
  return (
    validConversationImages(left) &&
    validConversationImages(right) &&
    left.length === right.length &&
    left.every((image, index) => {
      const other = right[index];
      return image.kind === "upload"
        ? other?.kind === "upload" && other.id === image.id
        : other?.kind === "workspace" && other.path === image.path;
    })
  );
}

export interface FirstImageTarget {
  readonly requestId: string;
  readonly executionId: string;
}

export function validFirstImageTarget(value: unknown): value is FirstImageTarget {
  return (
    object(value) &&
    Object.keys(value).length === 2 &&
    [value.requestId, value.executionId].every(
      (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value),
    )
  );
}

export function validFirstConversationImages(
  value: unknown,
): value is Array<Extract<ConversationImage, { kind: "upload" }>> {
  return validConversationImages(value) && value.every((image) => image.kind === "upload");
}

import type { ConversationImage, ConversationImageUpload } from "@cwb/runtime-core";
import type { PathReference } from "../path-references/paths";

export type DraftImage =
  | { kind: "upload"; id: string; file?: File; uploaded: boolean; error?: string; historyExecutionId?: string }
  | { kind: "workspace"; path: string; reference?: PathReference; preview?: string };

export const draftImageKey = (image: DraftImage) => (image.kind === "upload" ? image.id : image.path);
export const imageDescriptor = (image: DraftImage): ConversationImage =>
  image.kind === "upload" ? { kind: "upload", id: image.id } : { kind: "workspace", path: image.path };

export function imageFileData(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error("无法读取客户端图片。"));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string" || !result.includes(",")) reject(Error("无法读取客户端图片。"));
      else resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

export type UploadDraftImage = (input: ConversationImageUpload) => Promise<{ id: string }>;

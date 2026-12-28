import { useCallback } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { groupThumbnailSide, type GroupMessage } from "@cwb/runtime-core";
import {
  Attachment,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentTitle,
} from "../components/ui/attachment";
import { imageFileData } from "./conversation-images/draft";
import { UploadedImage } from "./conversation-images/view";

export async function groupImageUploadData(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, groupThumbnailSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法为群聊生成图片预览。");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const [, thumbnail] = canvas.toDataURL("image/png").split(",");
    if (!thumbnail) throw new Error("无法为群聊生成图片预览。");
    return { data: await imageFileData(file), thumbnail };
  } finally {
    bitmap.close();
  }
}

export function GroupMessageAttachments({
  bridge,
  message,
  active,
}: {
  bridge: Pick<DesktopBridge, "groupImageThumbnail">;
  message: GroupMessage;
  active: boolean;
}) {
  const { groupId } = message;
  const read = useCallback(
    (messageId: string, imageId: string) => bridge.groupImageThumbnail({ groupId, messageId, imageId }),
    [bridge, groupId],
  );
  if (!message.attachments?.length) return null;
  return (
    <AttachmentGroup asChild className="flex-wrap">
      <ul aria-label="群消息附件">
        {message.attachments.map((attachment, index) => (
          <Attachment asChild key={attachment.id}>
            <li>
              {attachment.kind === "image" ? (
                <UploadedImage
                  executionId={message.id}
                  id={attachment.id}
                  label={`群图片 ${index + 1}`}
                  read={active ? read : undefined}
                />
              ) : (
                <AttachmentContent>
                  <AttachmentTitle>
                    {attachment.kind === "knowledge" ? attachment.title : attachment.path}
                  </AttachmentTitle>
                  {attachment.kind === "knowledge" && (
                    <AttachmentDescription>{attachment.summary}</AttachmentDescription>
                  )}
                </AttachmentContent>
              )}
            </li>
          </Attachment>
        ))}
      </ul>
    </AttachmentGroup>
  );
}

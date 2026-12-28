import { Paperclip, ArrowLeft, ArrowRight, X, ImageIcon } from "lucide-react";
import {
  Attachment,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentContent,
  AttachmentTitle,
  AttachmentDescription,
  AttachmentActions,
} from "../../components/ui/attachment";
import { IconButton } from "../../components/ui/icon-button";
import { useEffect, useRef, useState } from "react";
import { conversationImageByteLimit, type ConversationImageData, type StoredExecution } from "@cwb/runtime-core";
import { Input } from "../../components/ui/input";
import { Button } from "../../components/ui/button";
import { randomId } from "../../random-id";
import { draftImageKey, imageFileData, type DraftImage } from "./draft";

export type ReadConversationImage = (executionId: string, id: string) => Promise<ConversationImageData>;
export interface ComposerImageControls {
  values: readonly DraftImage[];
  add(images: readonly DraftImage[]): boolean;
  remove(index: number, asPath?: boolean): void;
  move(index: number, direction: -1 | 1): void;
  read?: ReadConversationImage;
  recover?(execution: StoredExecution): Promise<void>;
}

export function ComposerImageButton({ add, disabled }: { add(files: Iterable<File>): void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        multiple
        hidden
        disabled={disabled}
        onChange={(event) => {
          if (event.currentTarget.files) add(event.currentTarget.files);
          event.currentTarget.value = "";
        }}
      />
      <IconButton
        size="icon-sm"
        tooltip
        icon={<Paperclip />}
        label="添加图片"
        disabled={disabled}
        onClick={() => input.current?.click()}
      />
    </>
  );
}

export function acceptClientImages(files: Iterable<File>, add: ComposerImageControls["add"]): string | undefined {
  const images: DraftImage[] = [];
  let rejected = false;
  for (const file of files) {
    if (
      !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.type) ||
      !file.size ||
      file.size > conversationImageByteLimit
    ) {
      rejected = true;
      continue;
    }
    images.push({ kind: "upload", id: randomId(), file, uploaded: false });
  }
  if (images.length && !add(images)) return "一条消息最多可添加 8 张图片。";
  if (rejected) return "仅支持 2 MiB 以内的 PNG、JPEG、GIF 和 WebP 图片。";
}

function ClientImage({ file, label }: { file: File; label: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let current = true;
    void imageFileData(file).then(
      (data) => {
        if (current) setUrl(`data:${file.type};base64,${data}`);
      },
      () => {
        if (current) setUrl(undefined);
      },
    );
    return () => {
      current = false;
    };
  }, [file]);
  return url ? <img src={url} alt={label} /> : null;
}

export function UploadedImage({
  executionId,
  id,
  label,
  read,
  draft = false,
}: {
  executionId: string;
  id: string;
  label: string;
  read?: ReadConversationImage;
  draft?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [nearby, setNearby] = useState(false);
  useEffect(() => {
    const element = container.current;
    if (!element || nearby) return;
    if (typeof IntersectionObserver === "undefined") {
      setNearby(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setNearby(true);
      },
      { rootMargin: "120px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [nearby]);
  const [image, setImage] = useState<ConversationImageData>();
  const [failure, setFailure] = useState(false);
  useEffect(() => {
    if (!read || !nearby || image) return;
    let current = true;
    void read(executionId, id).then(
      (value) => {
        if (current) {
          setFailure(false);
          setImage(value);
        }
      },
      () => {
        if (current) setFailure(true);
      },
    );
    return () => {
      current = false;
    };
  }, [executionId, id, read, nearby, image]);
  if (!draft) {
    return (
      <div ref={container} className="flex min-w-0 items-center gap-2">
        <AttachmentMedia>
          {image ? (
            <img loading="lazy" src={`data:${image.mimeType};base64,${image.data}`} alt={label} />
          ) : (
            <ImageIcon aria-hidden />
          )}
        </AttachmentMedia>
        <AttachmentContent>
          <AttachmentTitle>{label}</AttachmentTitle>
          {!image && (failure || !read) ? (
            <AttachmentDescription role="status">暂时无法读取{label}</AttachmentDescription>
          ) : (
            !image && <AttachmentDescription role="status">正在读取图片…</AttachmentDescription>
          )}
        </AttachmentContent>
      </div>
    );
  }
  return (
    <div ref={container} className="size-full">
      {image ? (
        <img loading="lazy" src={`data:${image.mimeType};base64,${image.data}`} alt={label} />
      ) : failure ? (
        <span role="status">暂时无法读取{label}</span>
      ) : (
        <span>{label}</span>
      )}
    </div>
  );
}

export function ComposerImages({
  controls,
  disabled = false,
}: {
  controls: Omit<ComposerImageControls, "add"> & Partial<Pick<ComposerImageControls, "add">>;
  disabled?: boolean;
}) {
  if (!controls.values.length) return null;
  return (
    <AttachmentGroup asChild>
      <ol aria-label="待发送图片">
        {controls.values.map((image, index) => {
          const label = `图片 ${index + 1}`;
          const error = image.kind === "upload" ? image.error : undefined;
          return (
            <Attachment asChild state={error ? "error" : "done"} key={`${image.kind}:${draftImageKey(image)}`}>
              <li>
                <AttachmentMedia>
                  {image.kind === "upload" && image.file && <ClientImage file={image.file} label={label} />}
                  {image.kind === "upload" && !image.file && image.historyExecutionId && (
                    <UploadedImage
                      executionId={image.historyExecutionId}
                      id={image.id}
                      label={label}
                      read={controls.read}
                      draft
                    />
                  )}
                  {image.kind === "workspace" &&
                    (image.preview ? <img src={image.preview} alt={label} /> : <ImageIcon aria-hidden />)}
                </AttachmentMedia>
                <AttachmentContent>
                  <AttachmentTitle>{image.kind === "upload" ? image.file?.name || label : image.path}</AttachmentTitle>
                  {error && <AttachmentDescription role="status">{error}</AttachmentDescription>}
                </AttachmentContent>
                <AttachmentActions>
                  <IconButton
                    size="icon-sm"
                    tooltip
                    label={`前移${label}`}
                    icon={<ArrowLeft aria-hidden />}
                    disabled={disabled || index === 0}
                    onClick={() => controls.move(index, -1)}
                  />
                  <IconButton
                    size="icon-sm"
                    tooltip
                    label={`后移${label}`}
                    icon={<ArrowRight aria-hidden />}
                    disabled={disabled || index === controls.values.length - 1}
                    onClick={() => controls.move(index, 1)}
                  />
                  <IconButton
                    size="icon-sm"
                    tooltip
                    label={`移除${label}`}
                    icon={<X aria-hidden />}
                    disabled={disabled}
                    onClick={() => controls.remove(index)}
                  />
                  {image.kind === "workspace" && image.reference && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={disabled}
                      onClick={() => controls.remove(index, true)}
                    >
                      改发路径
                    </Button>
                  )}
                </AttachmentActions>
              </li>
            </Attachment>
          );
        })}
      </ol>
    </AttachmentGroup>
  );
}

export function HistoricalImages({ execution, read }: { execution: StoredExecution; read?: ReadConversationImage }) {
  if (!execution.images?.length) return null;
  return (
    <AttachmentGroup asChild className="flex-wrap justify-end">
      <ol aria-label="消息图片">
        {execution.images.map((image, index) => (
          <Attachment asChild key={image.kind === "upload" ? `upload:${image.id}` : `workspace:${image.path}`}>
            <li>
              {image.kind === "upload" ? (
                <UploadedImage executionId={execution.id} id={image.id} label={`历史图片 ${index + 1}`} read={read} />
              ) : (
                <AttachmentContent>
                  <AttachmentTitle>工作区图片 · {image.path}</AttachmentTitle>
                </AttachmentContent>
              )}
            </li>
          </Attachment>
        ))}
      </ol>
    </AttachmentGroup>
  );
}

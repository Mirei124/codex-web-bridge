import { useCallback, useId, useMemo, useRef, useState, type RefObject } from "react";
import {
  conversationImageCountLimit,
  nativeImageChunkBytes,
  type NativePathReferences,
  type NativeSessionInputs,
} from "@cwb/runtime-core";
import {
  ComposerEditor,
  composerDocument,
  composerProjection,
  type ComposerEditorHandle,
  type ComposerSuggestion,
} from "../../components/composer-editor";
import type { JSONContent } from "@tiptap/core";
import { ComposerMentionFloating } from "../../components/composer-floating";
import { FormError } from "../../components/ui/status";
import type { NativeSessionsClient } from "../../native-sessions-client";
import { imageFileData, type DraftImage } from "../conversation-images/draft";
import { acceptClientImages, ComposerImageButton, ComposerImages } from "../conversation-images/view";
import { PathMentionResults, usePathMention } from "../path-references/mention";
import type { PathReference } from "../path-references/paths";
import { nativeOutput } from "./protocol";

export type NativeDraftAttachments = {
  images: readonly DraftImage[];
  paths?: NativePathReferences;
  input?: string;
  document?: JSONContent;
  draftKey?: string;
};
const empty: NativeDraftAttachments = { images: [] };
type ComposerDraft = { images: readonly DraftImage[]; document?: JSONContent; text?: string };
const drafts = new WeakMap<NativeSessionsClient, Map<string, ComposerDraft>>();
function inputFrom(document: JSONContent) {
  let text = "";
  let paths: NativePathReferences | undefined;
  for (const [index, paragraph] of (document.content ?? []).entries()) {
    if (index) text += "\n";
    for (const node of paragraph.content ?? []) {
      if (node.type === "composerToken" && node.attrs?.kind === "path") {
        const { scopeId, kind } = JSON.parse(node.attrs.id) as { scopeId: string; kind: PathReference["kind"] };
        const path = node.attrs.label as string;
        paths ??= { scopeId, entries: [] };
        paths.entries.push({ path, kind, start: text.length, end: text.length + path.length });
        text += path;
      } else if (node.type === "hardBreak") text += "\n";
      else text += node.text ?? "";
    }
  }
  return { text, paths };
}
type Search = NativeSessionInputs["searchPaths"];
type Directory =
  Omit<Extract<Search, { directoryId: string }>, "query"> | Omit<Extract<Search, { associationId: string }>, "query">;
type PathCandidate = PathReference & { scopeId: string };

export class NativePictureUploadError extends Error {
  readonly statusCode = 415;
  constructor(readonly imageId: string) {
    super("图片已损坏或格式无效，请移除后重新选择。");
  }
}

export function NativePictureUploadProblem({
  error,
  images,
}: {
  error?: NativePictureUploadError;
  images: readonly DraftImage[];
}) {
  if (!error) return null;
  const index = images.findIndex((image) => image.kind === "upload" && image.id === error.imageId);
  return index === -1 ? null : (
    <FormError>
      第 {index + 1} 张{error.message}
    </FormError>
  );
}

export async function uploadNativePictures(
  client: NativeSessionsClient,
  directory: Directory,
  requestId: string,
  images: readonly DraftImage[],
  current: () => boolean,
) {
  const imageIds: string[] = [];
  const identity = client.identity();
  for (const image of images) {
    if (image.kind !== "upload" || !image.file) throw Error("请重新选择无法读取的图片。");
    const data = await imageFileData(image.file);
    const urlDataPerChunk = (nativeImageChunkBytes / 3) * 4;
    for (let position = 0; position < data.length; position += urlDataPerChunk) {
      if (
        !current() ||
        client.identity()?.instanceId !== identity?.instanceId ||
        client.identity()?.deviceId !== identity?.deviceId
      )
        throw Error("原生会话或目录已切换，请确认附件后重试。");
      await nativeOutput(
        client,
        {
          ...directory,
          requestId,
          imageId: image.id,
          offset: (position / urlDataPerChunk) * nativeImageChunkBytes,
          total: image.file.size,
          data: data.slice(position, position + urlDataPerChunk),
        },
        "uploadImage",
      ).catch((error: unknown) => {
        if (error && typeof error === "object" && "statusCode" in error && error.statusCode === 415)
          throw new NativePictureUploadError(image.id);
        throw error;
      });
    }
    imageIds.push(image.id);
  }
  return imageIds.length ? imageIds : undefined;
}

export function useNativeAttachments({
  client,
  draftKey,
  enabled,
  locked,
  editor,
  directory,
  text,
  onText,
}: {
  client: NativeSessionsClient;
  draftKey: string;
  enabled: boolean;
  locked: boolean;
  editor: RefObject<ComposerEditorHandle | null>;
  directory(): Promise<Directory>;
  text: string;
  onText(text: string): void;
}) {
  let saved = drafts.get(client);
  if (!saved) drafts.set(client, (saved = new Map()));
  const [, render] = useState(0);
  const [error, setError] = useState("");
  const id = useId();
  const stored = saved.get(draftKey);
  const attachedDocument = stored?.text === text ? stored?.document : undefined;
  const initialDocument = useMemo(() => composerDocument(text), [text]);
  const projected = attachedDocument && inputFrom(attachedDocument);
  const value: NativeDraftAttachments = {
    images: stored?.images ?? empty.images,
    paths: projected?.paths,
    input: projected?.text,
    document: attachedDocument,
    draftKey,
  };
  const latest = useRef({ directory, draftKey, enabled });
  latest.current = { directory, draftKey, enabled };
  const search = useCallback(
    async (query: string, current: () => boolean) => {
      const address = await latest.current.directory();
      if (!current() || latest.current.draftKey !== draftKey) return { entries: [] };
      const { entries, partial, scopeId } = await nativeOutput(client, { ...address, query }, "searchPaths");
      return { entries: entries.map((entry) => ({ ...entry, scopeId })), partial };
    },
    [client, draftKey],
  );
  const picker = usePathMention<PathCandidate>(enabled && !locked ? search : undefined);

  function change(next: ComposerDraft, key = draftKey) {
    if (!next.images.length && !next.document) saved!.delete(key);
    else saved!.set(key, next);
    render((revision) => revision + 1);
  }

  function add(files: Iterable<File>) {
    if (!enabled || locked) return;
    setError(
      acceptClientImages(files, (incoming) => {
        const remaining = conversationImageCountLimit - value.images.length;
        if (remaining) change({ ...stored, images: [...value.images, ...incoming.slice(0, remaining)] });
        return incoming.length <= remaining;
      }) ?? "",
    );
  }

  function cancel(restore: boolean) {
    picker.close();
    editor.current?.closeSuggestion();
    if (restore) editor.current?.focus();
  }

  function select({ path, kind, scopeId }: PathCandidate, match: ComposerSuggestion) {
    if (latest.current.draftKey !== draftKey || !enabled || locked) return;
    if (value.paths && value.paths.scopeId !== scopeId) {
      setError("原工作目录已变化，请先移除旧路径引用。");
      return;
    }
    if ((value.paths?.entries.length ?? 0) >= 40) {
      setError("一条消息最多可添加 40 项路径。");
      return;
    }
    editor.current?.insertToken({ kind: "path", id: JSON.stringify({ scopeId, kind }), label: path }, match);
    cancel(true);
    setError("");
  }

  function prioritize(event: KeyboardEvent) {
    if (!picker.match) return false;
    if (event.key === "Escape") {
      cancel(true);
      return true;
    }
    if (event.key === "ArrowDown" || (event.key === "Enter" && !event.shiftKey)) {
      picker.focusFirst();
      return true;
    }
    return false;
  }

  const anchor = editor.current?.element();
  return {
    value,
    present: !!(value.images.length || value.paths?.entries.length),
    editorInput: {
      allowResize: true,
      resetUndoOnExternalClear: true,
      maxLength: 1_000_000,
      pathSuggestions: true,
      document: attachedDocument ?? initialDocument,
      disabled: locked,
      handle: editor,
      onSuggestion: picker.update,
      onDocument(document: JSONContent) {
        const plain = composerProjection(document).text;
        change({ images: value.images, document, text: plain });
        onText(plain);
      },
      onSubmit: () => editor.current?.element()?.closest("form")?.requestSubmit(),
    } satisfies Partial<React.ComponentProps<typeof ComposerEditor>>,
    prioritize,
    clear(snapshot: NativeDraftAttachments) {
      const current = saved!.get(snapshot.draftKey ?? draftKey);
      if (current) {
        const sent = new Set(snapshot.images.flatMap((image) => (image.kind === "upload" ? [image.id] : [])));
        change(
          {
            ...current,
            document: current.document === snapshot.document ? undefined : current.document,
            images: current.images.filter((image) => image.kind !== "upload" || !sent.has(image.id)),
          },
          snapshot.draftKey,
        );
      }
      setError("");
    },
    button: <ComposerImageButton add={add} disabled={!enabled || locked} />,
    attachments: (
      <>
        {error && <FormError>{error}</FormError>}
        <ComposerImages
          disabled={locked}
          controls={{
            values: value.images,
            remove(index) {
              change({ ...stored, images: value.images.filter((_, position) => position !== index) });
              setError("");
            },
            move(index, direction) {
              const ordered = [...value.images];
              [ordered[index], ordered[index + direction]] = [ordered[index + direction]!, ordered[index]!];
              change({ ...stored, images: ordered });
            },
          }}
        />
      </>
    ),
    overlay: anchor && picker.match && (
      <ComposerMentionFloating anchor={anchor} close={cancel}>
        <PathMentionResults id={id} picker={picker} select={select} cancel={() => cancel(true)} />
      </ComposerMentionFloating>
    ),
    handlers: {
      onDragOver(event: React.DragEvent) {
        if (enabled && event.dataTransfer.types.includes("Files")) event.preventDefault();
      },
      onDropCapture(event: React.DragEvent) {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        add(event.dataTransfer.files);
      },
      onPasteCapture(event: React.ClipboardEvent) {
        if (!event.clipboardData.files.length) return;
        if (!event.clipboardData.getData("text/plain")) event.preventDefault();
        add(event.clipboardData.files);
      },
    },
  };
}

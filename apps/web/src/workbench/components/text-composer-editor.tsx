import { useMemo, useRef, type ComponentProps, type RefObject } from "react";
import type { JSONContent } from "@tiptap/core";
import { ComposerEditor, composerDocument, composerProjection, type ComposerEditorHandle } from "./composer-editor";

type Props = Omit<ComponentProps<typeof ComposerEditor>, "document" | "onDocument" | "onSubmit" | "handle">;

export function TextComposerEditor({
  text,
  onText,
  editorRef,
  ...props
}: Props & {
  text: string;
  onText(text: string): void;
  editorRef?: RefObject<ComposerEditorHandle | null>;
}) {
  const local = useRef<JSONContent | undefined>(undefined);
  const localText = useRef<string | undefined>(undefined);
  const internal = useRef<ComposerEditorHandle>(null);
  const handle = editorRef ?? internal;
  const fromText = useMemo(() => composerDocument(text), [text]);
  return (
    <ComposerEditor
      {...props}
      allowResize
      resetUndoOnExternalClear
      maxLength={1_000_000}
      document={localText.current === text ? local.current : fromText}
      handle={handle}
      onDocument={(document) => {
        const value = composerProjection(document).text;
        local.current = document;
        localText.current = value;
        onText(value);
      }}
      onSubmit={() => handle.current?.element()?.closest("form")?.requestSubmit()}
    />
  );
}

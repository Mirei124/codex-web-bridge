import { act } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Selection } from "@tiptap/pm/state";
import { composerDocument, composerProjection } from "./components/composer-editor";

// ProseMirror scrolls its DOM selection after editing. jsdom has no range geometry.
if (!Range.prototype.getClientRects) {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() });
}

function editorFor(element: HTMLElement): Editor {
  const editor = (element as HTMLElement & { editor?: Editor }).editor;
  if (!editor) throw new Error("Expected the shared composer editor.");
  return editor;
}

export function replaceComposerText(element: HTMLElement, text: string) {
  act(() => {
    const editor = editorFor(element);
    editor.view.focus();
    editor
      .chain()
      .setContent(composerDocument(text))
      .command(({ tr }) => {
        closeHistory(tr).setSelection(Selection.atEnd(tr.doc));
        return true;
      })
      .run();
  });
}

export function composerText(element: HTMLElement) {
  return composerProjection(editorFor(element).getJSON()).text;
}

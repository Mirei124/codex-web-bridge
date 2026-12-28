import type { GroupMentionRange } from "@cwb/runtime-core";
import { Extension, Node, type Editor, type JSONContent } from "@tiptap/core";
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type NodeViewProps } from "@tiptap/react";
import Suggestion, { exitSuggestion, type SuggestionOptions, type SuggestionProps } from "@tiptap/suggestion";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, type Ref } from "react";
import { history, undo, redo } from "@tiptap/pm/history";
import { Plugin } from "@tiptap/pm/state";
import { Slice } from "@tiptap/pm/model";
import { X } from "lucide-react";
import { IconButton } from "./ui/icon-button";
import styles from "./composer-editor.module.css";

export interface ComposerToken {
  kind: "member" | "everyone" | "path";
  id: string;
  label: string;
}

export function composerToken(token: ComposerToken): JSONContent {
  return { type: "composerToken", attrs: { ...token } };
}

const Document = Node.create({ name: "doc", topNode: true, content: "paragraph+" });
const Paragraph = Node.create({
  name: "paragraph",
  group: "block",
  content: "inline*",
  parseHTML: () => [{ tag: "p" }],
  renderHTML: () => ["p", 0],
});
const Text = Node.create({ name: "text", group: "inline" });
const HardBreak = Node.create({
  name: "hardBreak",
  group: "inline",
  inline: true,
  selectable: false,
  parseHTML: () => [{ tag: "br" }],
  renderHTML: () => ["br"],
});

const EditingDisabled = createContext(false);
const historyPluginKey = history().spec.key;
const History = Extension.create({
  name: "composerHistory",
  addProseMirrorPlugins: () => [history()],
  addKeyboardShortcuts() {
    return {
      "Mod-z": () => undo(this.editor.state, this.editor.view.dispatch),
      "Mod-Shift-z": () => redo(this.editor.state, this.editor.view.dispatch),
      "Mod-y": () => redo(this.editor.state, this.editor.view.dispatch),
    };
  },
});

function TokenView({ node, deleteNode, editor }: NodeViewProps) {
  const { label, id, kind } = node.attrs as ComposerToken;
  const disabled = useContext(EditingDisabled);
  return (
    <NodeViewWrapper as="span" className={styles.mention} data-kind={kind} data-token-id={id} contentEditable={false}>
      <span className="min-w-0 truncate" title={label}>
        {kind !== "path" ? "@" : ""}
        {label}
      </span>
      <IconButton
        type="button"
        size="icon-sm"
        className="shrink-0"
        label={kind !== "path" ? `移除提及 ${label}` : `移除路径引用 ${label}`}
        icon={<X aria-hidden />}
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (!editor.isEditable) return;
          deleteNode();
          editor.commands.focus();
        }}
      />
    </NodeViewWrapper>
  );
}

const Token = Node.create({
  name: "composerToken",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { id: { default: "" }, label: { default: "" }, kind: { default: "member" } };
  },
  // No HTML parser: identity-bearing nodes may only come from the host's picker.
  renderHTML({ node }) {
    return ["span", {}, node.attrs.kind !== "path" ? `@${node.attrs.label}` : ""];
  },
  renderText({ node }) {
    return node.attrs.kind !== "path" ? `@${node.attrs.label}` : "";
  },
  addNodeView() {
    return ReactNodeViewRenderer(TokenView, { as: "span" });
  },
});

export function composerDocument(text = ""): JSONContent {
  return {
    type: "doc",
    content: text
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => ({
        type: "paragraph",
        ...(line ? { content: [{ type: "text", text: line }] } : {}),
      })),
  };
}

export function composerProjection(document: JSONContent) {
  const mentions = new Set<string>();
  const paths = new Set<string>();
  const mentionRanges: GroupMentionRange[] = [];
  let text = "";
  let mentionAll = false;
  (document.content ?? []).forEach(({ content }, index) => {
    if (index) text += "\n";
    for (const node of content ?? []) {
      if (node.type === "hardBreak") {
        text += "\n";
      } else if (node.type !== "composerToken") {
        text += node.text ?? "";
      } else {
        const token = node.attrs as ComposerToken;
        if (token.kind === "path") {
          paths.add(token.id);
        } else if (token.kind === "everyone") {
          mentionAll = true;
          text += "@" + token.label;
        } else {
          mentions.add(token.id);
          const start = text.length;
          text += "@" + token.label;
          mentionRanges.push({ memberId: token.id, start, end: text.length });
        }
      }
    }
  });
  return { text, mentions: [...mentions], paths, mentionRanges, mentionAll };
}

export function withoutComposerToken(document: JSONContent, kind: ComposerToken["kind"], id: string): JSONContent {
  return {
    ...document,
    content: document.content?.map((paragraph) => ({
      ...paragraph,
      content: paragraph.content?.filter(
        ({ type, attrs }) => type !== "composerToken" || attrs?.kind !== kind || attrs?.id !== id,
      ),
    })),
  };
}

const findPathSuggestion: NonNullable<SuggestionOptions["findSuggestionMatch"]> = ({ $position }) => {
  const before = $position.nodeBefore?.text ?? "";
  const match = /(?:^|\s)@([^@\n\r]{0,256})$/.exec(before);
  if (!match) return null;
  const query = match[1]!;
  const to = $position.pos;
  return { query, text: "@" + query, range: { from: to - query.length - 1, to } };
};

export type ComposerSuggestion = Pick<SuggestionProps, "query" | "range"> & { synthetic?: boolean };
export interface ComposerEditorHandle {
  focus(): void;
  selection(): ComposerSuggestion["range"];
  closeSuggestion(): void;
  insertToken(token: ComposerToken, replaceSuggestion?: ComposerSuggestion): void;
  removeSuggestion(suggestion: ComposerSuggestion): string | undefined;
  element(): HTMLElement | undefined;
}

export function ComposerEditor({
  label,
  placeholder,
  describedBy,
  autoFocus,
  allowResize,
  resetUndoOnExternalClear,
  maxLength,
  document,
  disabled,
  onDocument,
  onSubmit,
  onSuggestion,
  onSuggestionKey,
  pathSuggestions,
  controls,
  activeOption,
  handle,
}: {
  label: string;
  placeholder: string;
  describedBy?: string;
  autoFocus?: boolean;
  allowResize?: boolean;
  resetUndoOnExternalClear?: boolean;
  maxLength?: number;
  document?: JSONContent;
  disabled?: boolean;
  onDocument(document: JSONContent): void;
  onSubmit(): void;
  onSuggestion?(value?: ComposerSuggestion): void;
  onSuggestionKey?(event: KeyboardEvent): boolean;
  pathSuggestions?: boolean;
  controls?: string;
  activeOption?: string;
  handle?: Ref<ComposerEditorHandle>;
}) {
  const composing = useRef(false);
  const latest = useRef({ onDocument, onSubmit, onSuggestion, onSuggestionKey, document, disabled });
  latest.current = { onDocument, onSubmit, onSuggestion, onSuggestionKey, document, disabled };
  const viewedDocument = useRef<JSONContent | undefined>(document);
  const mentionExtension = Extension.create({
    name: "composerSuggestions",
    addProseMirrorPlugins() {
      return [
        Suggestion({
          editor: this.editor,
          char: "@",
          ...(pathSuggestions ? { findSuggestionMatch: findPathSuggestion } : {}),
          allowedPrefixes: null,
          shouldShow: ({ transaction }) =>
            !latest.current.disabled &&
            transaction.getMeta("uiEvent") !== "paste" &&
            transaction.getMeta("uiEvent") !== "drop",
          render: () => ({
            onStart: ({ query, range }) => latest.current.onSuggestion?.({ query, range }),
            onUpdate: ({ query, range }) => latest.current.onSuggestion?.({ query, range }),
            onExit: () => latest.current.onSuggestion?.(),
          }),
        }),
      ];
    },
  });
  const limit = Extension.create({
    name: "composerLength",
    addProseMirrorPlugins: () => [
      new Plugin({
        filterTransaction(transaction) {
          if (
            maxLength === undefined ||
            !transaction.docChanged ||
            transaction.getMeta("preventUpdate") ||
            transaction.doc.content.size <= maxLength
          )
            return true;
          return composerProjection(transaction.doc.toJSON()).text.length <= maxLength;
        },
      }),
    ],
  });
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      Document,
      Paragraph,
      Text,
      HardBreak,
      Token,
      History,
      limit,
      ...(onSuggestion ? [mentionExtension] : []),
    ],
    content: document ?? composerDocument(),
    editable: !disabled,
    enableInputRules: false,
    enablePasteRules: false,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-label": label,
        "aria-multiline": "true",
        "data-slot": "input-group-control",
        class: styles.editor!,
      },
      handleDOMEvents: {
        keydown: (view, event) =>
          event.key === "Enter" && (composing.current || view.composing || event.isComposing || event.keyCode === 229),
        compositionstart: () => {
          composing.current = true;
          return false;
        },
        compositionend: () => {
          composing.current = false;
          return false;
        },
      },
      handlePaste: (view, event) => {
        if (event.defaultPrevented) return true;
        event.preventDefault();
        const text = event.clipboardData?.getData("text/plain") ?? "";
        if (text && !latest.current.disabled) {
          const transaction = view.state.tr.setMeta("uiEvent", "paste");
          if (!/[\r\n]/.test(text)) view.dispatch(transaction.insertText(text).scrollIntoView());
          else {
            const document = view.state.schema.nodeFromJSON(composerDocument(text));
            view.dispatch(transaction.replaceSelection(new Slice(document.content, 1, 1)).scrollIntoView());
          }
        }
        return true;
      },
      // Never import identity-bearing editor HTML or a drag from another group.
      handleDrop: (_view, event) => {
        event.preventDefault();
        return true;
      },
      handleKeyDown: (view, event) => {
        if (composing.current || view.composing || event.isComposing || event.keyCode === 229) return false;
        if (latest.current.onSuggestionKey?.(event)) return true;
        if (event.key !== "Enter") return false;
        event.preventDefault();
        if (latest.current.disabled) return true;
        if (event.shiftKey)
          view.dispatch(
            view.state.tr.replaceSelectionWith(view.state.schema.nodes.hardBreak.create()).scrollIntoView(),
          );
        else if (!event.repeat && !event.altKey && !event.metaKey && !event.ctrlKey) latest.current.onSubmit();
        return true;
      },
    },
    onUpdate: ({ editor }) => {
      const content = editor.getJSON();
      viewedDocument.current = content;
      latest.current.onDocument(content);
    },
  });
  useLayoutEffect(() => {
    if (!editor || viewedDocument.current === document) return;
    viewedDocument.current = document;
    editor.commands.setContent(document ?? composerDocument(), { emitUpdate: false });
    if (resetUndoOnExternalClear && editor.isEmpty) {
      // Drop undo history for an acknowledged clear without remounting the focused editor.
      const state = editor.state;
      const plugins = state.plugins;
      editor.view.updateState(
        state
          .reconfigure({ plugins: plugins.filter((plugin) => plugin.spec.key !== historyPluginKey) })
          .reconfigure({ plugins }),
      );
    }
  }, [document, editor, resetUndoOnExternalClear]);
  useLayoutEffect(() => {
    if (editor && autoFocus && editor.view.dom.ownerDocument.activeElement === editor.view.dom.ownerDocument.body)
      editor.view.focus();
  }, [autoFocus, editor]);
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled, false);
    if (disabled) exitSuggestion(editor.view);
  }, [disabled, editor]);

  useLayoutEffect(() => {
    if (!editor || !handle) return;
    const api: ComposerEditorHandle = {
      focus() {
        editor.view.focus();
      },
      selection() {
        const { from, to } = editor.state.selection;
        return { from, to };
      },
      closeSuggestion() {
        exitSuggestion(editor.view);
      },
      insertToken(token, suggestion) {
        if (!editor.isEditable) return;
        const selection = suggestion?.range ?? editor.state.selection;
        if (
          suggestion &&
          !suggestion.synthetic &&
          editor.state.doc.textBetween(selection.from, selection.to) !== `@${suggestion.query}`
        )
          return;
        editor.commands.insertContentAt({ from: selection.from, to: selection.to }, [
          composerToken(token),
          { type: "text", text: " " },
        ]);
        exitSuggestion(editor.view);
        editor.view.focus();
      },
      removeSuggestion({ query, range }) {
        if (!editor.isEditable || editor.state.doc.textBetween(range.from, range.to) !== `@${query}`) return;
        editor.commands.deleteRange(range);
        exitSuggestion(editor.view);
        editor.view.focus();
        return composerProjection(editor.getJSON()).text;
      },
      element: () => editor.view.dom,
    };
    if (typeof handle === "function") {
      handle(api);
      return () => {
        handle(null);
      };
    }
    handle.current = api;
    return () => {
      if (handle.current === api) handle.current = null;
    };
  }, [editor, handle]);

  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    dom.setAttribute("aria-readonly", String(!!disabled));
    if (describedBy) dom.setAttribute("aria-describedby", describedBy);
    else dom.removeAttribute("aria-describedby");
    if (controls) dom.setAttribute("aria-controls", controls);
    else dom.removeAttribute("aria-controls");
    if (activeOption) dom.setAttribute("aria-activedescendant", activeOption);
    else dom.removeAttribute("aria-activedescendant");
    if (editor.isEmpty) dom.setAttribute("data-placeholder", placeholder);
    else dom.removeAttribute("data-placeholder");
  }, [activeOption, controls, describedBy, disabled, document, editor, placeholder]);

  return (
    <EditingDisabled.Provider value={!!disabled}>
      <EditorContent
        editor={editor}
        className={
          allowResize
            ? `${styles.resizable} min-h-[var(--multiline-min-height)] @max-input-group-compact:min-h-[var(--multiline-compact-height)]`
            : undefined
        }
      />
    </EditingDisabled.Provider>
  );
}
